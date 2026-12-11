/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef, useTransition, lazy, Suspense } from 'react';

let auditLogSequence = 0;

export function normalizeMedicineName(rawName: string): string {
  if (!rawName) return '';
  let str = rawName.toLowerCase();
  const dosageForms = ['tablet', 'tab', 'capsule', 'kapsul', 'caps', 'cap', 'syrup', 'sirup', 'suspension', 'susp', 'drop', 'drops', 'injeksi', 'injection', 'suppositoria', 'suppo', 'cream', 'salep', 'ointment'];
  dosageForms.forEach(form => {
    const regex = new RegExp(`\\b${form}\\b`, 'gi');
    str = str.replace(regex, '');
  });
  str = str.replace(/\b\d+(\.\d+)?\s*(mg|mcg|g|ml|iu|cc|%)\b/gi, '');
  const salts = ['hcl', 'hydrochloride', 'besylate', 'cilexetil', 'maleate', 'sodium', 'potassium', 'diacetate', 'sulfate'];
  salts.forEach(salt => {
    const regex = new RegExp(`\\b${salt}\\b`, 'gi');
    str = str.replace(regex, '');
  });
  str = str.replace(/[\d\(\)\[\]\/\+\-\,\.]+/g, ' ');
  return str.replace(/\s+/g, ' ').trim();
}

function ensureUniqueAuditLogIds(list: AuditLog[]): AuditLog[] {
  const seen = new Set<string>();
  return list.map((item, idx) => {
    const baseId = item.id || `LOG-${idx}`;
    if (!seen.has(baseId)) {
      seen.add(baseId);
      return item;
    }
    let candidate = `${baseId}-${idx}`;
    while (seen.has(candidate)) {
      candidate = `${baseId}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
    }
    seen.add(candidate);
    return { ...item, id: candidate };
  });
}
import {
  INITIAL_BRANCHES,
  INITIAL_ICD10_LIST,
  INITIAL_MEDICINES,
  INITIAL_PATIENTS,
  INITIAL_DOCTORS,
  INITIAL_STAFF,
  INITIAL_PATIENT_QUEUE,
  INITIAL_ONLINE_REGISTRATIONS,
  INITIAL_RME_RECORDS,
  INITIAL_E_PRESCRIPTIONS,
  INITIAL_PURCHASE_INVOICES,
  INITIAL_TRANSACTIONS,
  INITIAL_STOCK_MUTATIONS,
  INITIAL_TRANSFERS,
  INITIAL_AUDIT_LOGS,
  INITIAL_MITRA,
  INITIAL_SUPPLIERS,
  INITIAL_DUTY_SCHEDULES,
  mergeIcd10Catalog
} from './data/initialData';
import {
  mergeLiveQueues,
  mergeQueueTombstones,
  recordQueueTombstones,
  pruneExpiredQueueTombstones,
  QueueTombstoneMap
} from './utils/queueSyncHelper';
import {
  findLatestStokAwalMetaFromOpnameRecords,
  isStokAwalOpnameRecord,
  saveLocalMedicineInitialStockMeta
} from './utils/initialStockMeta';
import {
  clearAllTableDeltaCaches,
  deleteCachedTableIds,
  isBootDomainFresh,
  markBootDomainSynced
} from './utils/supabaseSyncCache';
import { clearAllSharedServerCaches } from './utils/sharedServerCache';
import {
  buildPendingOpnameMedicineMap,
  getMedicineMasterHppBesar,
  isOpnameRecordApproved,
  isTerminalOpnameRecord,
  mergeOpnameRecordsMonotonic,
  reconcilePendingItemAgainstLiveMedicine,
  resolveAuthoritativeOpnameRecord,
  shouldSkipLocalOpnameUpload
} from './utils/opnameVerificationHelper';
import { syncStoredMedicationLabelWithPrescription } from './utils/medicationLabelHelper';
import { resolveMedicineUnitFactor } from './utils/unitConversionHelper';
import { PWAInstallButton, PWA_LAUNCH_MODE_STORAGE_KEY } from './components/PWAInstallBanner';
import {
  detectDeviceClass,
  isPhoneDevice,
  stripStaleMobileUrlParamOnTabletOrDesktop
} from './utils/deviceModeHelper';
import { SingleTabGuard } from './components/SingleTabGuard';
import { AutoFitTablesController } from './components/AutoFitTablesController';
import { OperationalHoursLockView } from './components/OperationalHoursLockView';
import {
  evaluateOperationalHoursAccess,
  isWithinNonApjOperationalHours
} from './utils/operationalHoursGuard';
import { useStaffPresenceMonitor } from './utils/staffPresenceClient';
import {
  fetchPortalOrdersFromServer,
  savePortalOrderToServer,
  pushBulkPortalOrdersToServer,
  deletePortalOrderFromServer,
  pushPortalCatalogToServer,
  pushPortalMitraDirectoryToServer,
  fetchOnlineRegistrationsFromServer,
  saveOnlineRegistrationToServer,
  pushBulkOnlineRegistrationsToServer,
  fetchFacilityProfileFromServer,
  saveFacilityProfileToServer,
  fetchPortalPromosDiscountsFromServer,
  pushPortalSchedulesToServer,
  pushPortalPatientIndexToServer,
  connectPortalSyncWebSocket
} from './utils/portalServerBridge';
import { StaffActivityMonitorModal } from './components/StaffActivityMonitorModal';

import {
  Branch,
  Medicine,
  Patient,
  Doctor,
  Staff,
  DutySchedule,
  PatientQueue,
  OnlineRegistration,
  RMERecord,
  EPrescription,
  Transaction,
  PurchaseInvoice,
  PurchaseOrder,
  StockMutation,
  StockTransfer,
  AuditLog,
  FeeConfig,
  DEFAULT_FEE_CONFIG,
  Mitra,
  Supplier,
  CartItem,
  PurchaseReturnRecord,
  ProductDisposalRecord,
  LabTestRecord,
  StockOpnameRecord,
  StockOpnameItemRecord,
  StockOpnameBatchRecord,
  StockOpnameKind,
  MedicineBatch,
  ICD10Item,
  DEFAULT_ROLE_PERMISSIONS,
  CashierShiftSession,
  StaffRole,
  OWNER_ADMIN_ROLE,
  isOwnerAdminRole,
  normalizeStaffRole,
  isPrimaryOwnerStaffRecord,
  ensurePrimaryOwnerStaffRole,
  getStaffActiveRoles,
  resolveStaffEffectivePermissions,
  hasTabPermission,
  resolveFirstAccessibleTab,
  MitraOrder,
  MitraOrderStatus,
  MedicalMorbidityReportRecord,
  SalesDiscount,
  PromoAd,
  MarketingCampaign,
  DrugInteractionRecord,
  PortalActivityEvent,
  StaffAttendanceRecord,
  StaffFeeLedgerEntry,
  DPJProfile,
  DebtPaymentRecord,
  ReceivablePaymentRecord,
  CashFlowRecord,
  MedicineOwnershipType,
  ConsignorPartyType,
  ConsignmentReceipt,
  ConsignmentSaleLedgerEntry,
  ConsignmentSettlementRecord,
  ConsignmentReturnRecord,
  isConsignmentMedicine,
  AccountingEntry
} from './types';
import {
  CONSIGNMENT_STORAGE_KEYS,
  computeConsignmentSaleSplit,
  loadLocalConsignmentList,
  saveLocalConsignmentList,
  saveLocalMedicineConsignmentMeta,
  syncAllConsignmentWithSupabase,
  syncConsignmentLedgerEntriesToSupabase,
  syncConsignmentReceiptToSupabase,
  syncConsignmentReturnToSupabase,
  syncConsignmentSettlementToSupabase
} from './utils/consignmentService';
import type { ConsignmentSettlementPayload } from './components/ConsignmentView';
import type { RmeUpdateSyncResult } from './components/RMEHistoryView';
import {
  resolveSafePatientAge,
  resolveValidNik,
  isValidHumanAge,
  findMatchingPatient,
  isPlaceholderNik
} from './utils/patientHelper';
import { INITIAL_INTERAKSI_OBAT } from './data/drugInteractions';
import { RoleAccessProvider } from './utils/roleAccess';
import {
  runAutoDailyBackupIfNeeded,
  registerLiveBackupTablesProvider,
  StoredBackupFileMeta,
  formatBackupBytes,
  BACKUPS_FOLDER_NAME
} from './utils/autoBackupStorage';
import {
  resolvePrimaryBatchAndStock,
  allocateBatchesFEFO,
  deductBatchesFEFO,
  deductMedicineStockByBatch,
  addBatchStock,
  getMedicineHppBox,
  hasMedicinePricingChanged,
  reconcilePendingOrdersWithMedicines,
  mergeSingleMitraOrder,
  mergeMitraOrdersMonotonic,
  reconcileMitraOrdersWithTransactions
} from './utils/batchHelper';
import {
  getCancelledOrDeletedOpnameRefsSet,
  normalizeOpnameRefKey
} from './utils/opnameReportHelper';
import {
  computeDisposalItemSubtotal,
  markDisposalBaDeleted,
  unmarkDisposalBaDeleted
} from './utils/disposalLossHelper';

import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import {
  ACCOUNTING_ENTRIES_STORAGE_KEY,
  ACCOUNTING_ENTRIES_UPDATED_EVENT,
  PROCUREMENT_ACK_UPDATED_EVENT,
  PROCUREMENT_APPROVED_ACK_STORAGE_KEY,
  acknowledgeApprovedProcurementsForStaff,
  emitAccountingEntriesUpdated,
  getUnacknowledgedApprovedProcurements,
  hydrateAccountingEntriesFromIdb,
  loadLocalAccountingEntries,
  refreshAccountingEntriesFromStorageEvent,
  subscribeAccountingEntriesRealtime,
  syncAllAccountingEntriesWithSupabase,
  syncProcurementRequestsFromSupabase,
  doesProcurementRequesterMatch
} from './utils/accountingEntryService';
import {
  getSavedPharmacyProfile,
  getSavedAPJProfile,
  getSavedDPJProfile,
  applyRemoteFacilityProfiles,
  formatPharmacyAddress,
  syncFacilityProfileToServer
} from './utils/facilityProfileHelper';
const PharmacySettingsModal = lazy(() =>
  import('./components/PharmacySettingsModal').then((m) => ({ default: m.PharmacySettingsModal }))
);

import type { ConvertMitraOrderOptions } from './components/MitraOrdersView';

const DashboardView = lazy(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })));
const LiveMonitorView = lazy(() => import('./components/LiveMonitorView').then((m) => ({ default: m.LiveMonitorView })));
const PatientMasterView = lazy(() => import('./components/PatientMasterView').then((m) => ({ default: m.PatientMasterView })));
const CheckinView = lazy(() => import('./components/CheckinView').then((m) => ({ default: m.CheckinView })));
const OnlineRegistrationView = lazy(() => import('./components/OnlineRegistrationView').then((m) => ({ default: m.OnlineRegistrationView })));
const DoctorSOAPView = lazy(() => import('./components/DoctorSOAPView').then((m) => ({ default: m.DoctorSOAPView })));
const LabTestView = lazy(() => import('./components/LabTestView').then((m) => ({ default: m.LabTestView })));
const RMEHistoryView = lazy(() => import('./components/RMEHistoryView').then((m) => ({ default: m.RMEHistoryView })));
const RMEReportsView = lazy(() => import('./components/RMEReportsView').then((m) => ({ default: m.RMEReportsView })));
const POSCashierView = lazy(() => import('./components/POSCashierView').then((m) => ({ default: m.POSCashierView })));
const EPrescriptionQueueView = lazy(() => import('./components/EPrescriptionQueueView').then((m) => ({ default: m.EPrescriptionQueueView })));
const InventoryView = lazy(() => import('./components/InventoryView').then((m) => ({ default: m.InventoryView })));
const ProductManagementView = lazy(() => import('./components/ProductManagementView').then((m) => ({ default: m.ProductManagementView })));
const StockCardView = lazy(() => import('./components/StockCardView').then((m) => ({ default: m.StockCardView })));
const StockOpnameView = lazy(() => import('./components/StockOpnameView').then((m) => ({ default: m.StockOpnameView })));
const DefectaView = lazy(() => import('./components/DefectaView').then((m) => ({ default: m.DefectaView })));
const ConsignmentView = lazy(() => import('./components/ConsignmentView').then((m) => ({ default: m.ConsignmentView })));
const PurchaseInvoiceView = lazy(() => import('./components/PurchaseInvoiceView').then((m) => ({ default: m.PurchaseInvoiceView })));
const SalesHistoryView = lazy(() => import('./components/SalesHistoryView').then((m) => ({ default: m.SalesHistoryView })));
const BranchSyncView = lazy(() => import('./components/BranchSyncView').then((m) => ({ default: m.BranchSyncView })));
const FinancialReportsView = lazy(() => import('./components/FinancialReportsView').then((m) => ({ default: m.FinancialReportsView })));
const AccountingRecordingView = lazy(() => import('./components/AccountingRecordingView').then((m) => ({ default: m.AccountingRecordingView })));
const FeeSettingsView = lazy(() => import('./components/FeeSettingsView').then((m) => ({ default: m.FeeSettingsView })));
const SetupMitraView = lazy(() => import('./components/SetupMitraView').then((m) => ({ default: m.SetupMitraView })));
const SetupSupplierView = lazy(() => import('./components/SetupSupplierView').then((m) => ({ default: m.SetupSupplierView })));
const DiscountPromoView = lazy(() => import('./components/DiscountPromoView').then((m) => ({ default: m.DiscountPromoView })));
const SetupPaymentMethodsView = lazy(() => import('./components/SetupPaymentMethodsView').then((m) => ({ default: m.SetupPaymentMethodsView })));
const AuditTrailView = lazy(() => import('./components/AuditTrailView').then((m) => ({ default: m.AuditTrailView })));
const MobileFieldStaffView = lazy(() => import('./components/MobileFieldStaffView').then((m) => ({ default: m.MobileFieldStaffView })));
const AttendanceAccessGateView = lazy(() => import('./components/AttendanceAccessGateView').then((m) => ({ default: m.AttendanceAccessGateView })));
const PrintView = lazy(() => import('./components/PrintView').then((m) => ({ default: m.PrintView })));
const PurchaseReturnHistoryView = lazy(() => import('./components/PurchaseReturnHistoryView').then((m) => ({ default: m.PurchaseReturnHistoryView })));
const DebtReceivableView = lazy(() => import('./components/DebtReceivableView').then((m) => ({ default: m.DebtReceivableView })));
const DatabaseBackupView = lazy(() => import('./components/DatabaseBackupView').then((m) => ({ default: m.DatabaseBackupView })));
const PublicPatientRegistration = lazy(() => import('./components/PublicPatientRegistration').then((m) => ({ default: m.PublicPatientRegistration })));
const PublicMitraPortalView = lazy(() => import('./components/PublicMitraPortalView').then((m) => ({ default: m.PublicMitraPortalView })));
const UnifiedCustomerPortalView = lazy(() => import('./components/UnifiedCustomerPortalView').then((m) => ({ default: m.UnifiedCustomerPortalView })));
const PublicStaffRegistrationView = lazy(() => import('./components/PublicStaffRegistrationView').then((m) => ({ default: m.PublicStaffRegistrationView })));
const PortalQRGeneratorModal = lazy(() => import('./components/PortalQRGeneratorModal').then((m) => ({ default: m.PortalQRGeneratorModal })));
const MitraOrdersView = lazy(() => import('./components/MitraOrdersView').then((m) => ({ default: m.MitraOrdersView })));
const DutyScheduleView = lazy(() => import('./components/DutyScheduleView').then((m) => ({ default: m.DutyScheduleView })));
const SatuSehatView = lazy(() => import('./components/SatuSehatView').then((m) => ({ default: m.SatuSehatView })));
const MarketingStrategyView = lazy(() => import('./components/MarketingStrategyView').then((m) => ({ default: m.MarketingStrategyView })));
const TaxEstimationView = lazy(() => import('./components/TaxEstimationView').then((m) => ({ default: m.TaxEstimationView })));

const TabLoadingFallback: React.FC = () => (
  <div className="bg-white/80 rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs animate-pulse space-y-4">
    <div className="flex items-center gap-3">
      <div className="w-5 h-5 rounded-full border-2 border-sky-600 border-t-transparent animate-spin shrink-0" />
      <div className="h-4 w-48 bg-slate-200 rounded-md" />
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="h-20 bg-slate-100 rounded-xl" />
      <div className="h-20 bg-slate-100 rounded-xl" />
      <div className="h-20 bg-slate-100 rounded-xl" />
    </div>
    <div className="h-48 bg-slate-100 rounded-xl" />
  </div>
);
import {
  enqueuePatientSatuSehatBackground,
  enqueueClinicalSatuSehatBackground,
  enqueueDispenseSatuSehatBackground
} from './utils/satusehatService';
import {
  syncPatientToSupabase,
  updatePatientInSupabase,
  deletePatientFromSupabase,
  fetchPatientsFromSupabase,
  subscribePatientsRealtime,
  isSamePatientRecord,
  deduplicatePatients,
  mergePatientLists,
  fetchOnlineRegistrationsFromSupabase,
  syncOnlineRegistrationToSupabase,
  subscribeOnlineRegistrationsRealtime,
  fetchICD10FromSupabase,
  syncICD10ToSupabase,
  subscribeICD10Realtime,
  fetchStaffFromSupabase,
  syncStaffToSupabase,
  renameStaffIdInSupabase,
  registerNewStaffToSupabase,
  deleteStaffFromSupabase,
  subscribeStaffRealtime,
  fetchRmeFromSupabase,
  syncRmeToSupabase,
  seedRmeToSupabase,
  deleteRmeFromSupabase,
  deleteRmesFromSupabase,
  subscribeRmeRealtime,
  isDemoRmeId,
  fetchMorbidityReportsFromSupabase,
  syncMorbidityReportToSupabase,
  seedMorbidityReportsToSupabase,
  deleteMorbidityReportFromSupabase,
  subscribeMorbidityReportsRealtime,
  fetchSchedulesFromSupabase,
  syncScheduleToSupabase,
  seedSchedulesToSupabase,
  deleteScheduleFromSupabase,
  subscribeSchedulesRealtime,
  fetchMedicinesFromSupabase,
  syncMedicineToSupabase,
  updateMedicineInSupabase,
  fetchLiveMedicineStockSnapshotsFromSupabase,
  updateMedicineStockAndBatchesInSupabase,
  seedMedicinesToSupabase,
  deleteMedicineFromSupabase,
  clearMedicinesFromSupabase,
  subscribeMedicinesRealtime,
  fetchMitraFromSupabase,
  syncMitraToSupabase,
  seedMitraToSupabase,
  deleteMitraFromSupabase,
  subscribeMitraRealtime,
  fetchFacilityProfilesFromSupabase,
  syncFacilityProfilesToSupabase,
  subscribeFacilityProfileRealtime,
  fetchPrescriptionsFromSupabase,
  fetchExistingPrescriptionForRmeFromSupabase,
  syncPrescriptionToSupabase,
  seedPrescriptionsToSupabase,
  deletePrescriptionFromSupabase,
  deletePrescriptionsFromSupabase,
  subscribePrescriptionsRealtime,
  isDemoPrescriptionId,
  fetchTransactionsFromSupabase,
  syncTransactionToSupabase,
  seedTransactionsToSupabase,
  deleteTransactionsFromSupabase,
  subscribeTransactionsRealtime,
  fetchStockMutationsFromSupabase,
  syncStockMutationToSupabase,
  seedStockMutationsToSupabase,
  deleteStockMutationsFromSupabase,
  subscribeStockMutationsRealtime,
  fetchLabRecordsFromSupabase,
  syncLabRecordToSupabase,
  seedLabRecordsToSupabase,
  deleteLabRecordFromSupabase,
  deleteLabRecordsFromSupabase,
  subscribeLabRecordsRealtime,
  isDemoLabRecordId,
  fetchOpnameRecordsFromSupabase,
  syncOpnameRecordToSupabase,
  seedOpnameRecordsToSupabase,
  deleteOpnameRecordFromSupabase,
  deleteOpnameRecordsFromSupabase,
  subscribeOpnameRecordsRealtime,
  isDemoOpnameRecordId,
  fetchSuppliersFromSupabase,
  syncSupplierToSupabase,
  seedSuppliersToSupabase,
  deleteSupplierFromSupabase,
  subscribeSuppliersRealtime,
  isDemoSupplierId,
  fetchBranchesFromSupabase,
  syncBranchToSupabase,
  seedBranchesToSupabase,
  deleteBranchFromSupabase,
  subscribeBranchesRealtime,
  isDemoBranchId,
  fetchBranchTransfersFromSupabase,
  syncBranchTransferToSupabase,
  seedBranchTransfersToSupabase,
  deleteBranchTransferFromSupabase,
  subscribeBranchTransfersRealtime,
  isDemoTransferId,
  fetchCashierShiftsFromSupabase,
  syncCashierShiftToSupabase,
  seedCashierShiftsToSupabase,
  deleteCashierShiftFromSupabase,
  deleteCashierShiftsFromSupabase,
  clearCashierShiftsFromSupabase,
  subscribeCashierShiftsRealtime,
  isDemoCashierShiftId,
  fetchPurchaseInvoicesFromSupabase,
  syncPurchaseInvoiceToSupabase,
  seedPurchaseInvoicesToSupabase,
  deletePurchaseInvoiceFromSupabase,
  subscribePurchaseInvoicesRealtime,
  isDemoPurchaseInvoiceId,
  fetchPurchaseOrdersFromSupabase,
  syncPurchaseOrderToSupabase,
  seedPurchaseOrdersToSupabase,
  deletePurchaseOrdersFromSupabase,
  subscribePurchaseOrdersRealtime,
  isDemoPurchaseOrderId,
  fetchDisposalHistoryFromSupabase,
  syncDisposalRecordToSupabase,
  seedDisposalHistoryToSupabase,
  deleteDisposalHistoryFromSupabase,
  subscribeDisposalHistoryRealtime,
  isDemoDisposalRecordId,
  fetchPurchaseReturnsFromSupabase,
  syncPurchaseReturnToSupabase,
  seedPurchaseReturnsToSupabase,
  deletePurchaseReturnsFromSupabase,
  subscribePurchaseReturnsRealtime,
  isDemoPurchaseReturnId,
  fetchMarketingCampaignsFromSupabase,
  syncMarketingCampaignToSupabase,
  seedMarketingCampaignsToSupabase,
  deleteMarketingCampaignsFromSupabase,
  subscribeMarketingCampaignsRealtime,
  isDemoMarketingCampaignId,
  fetchDiscountsPromosFromSupabase,
  syncDiscountToSupabase,
  syncPromoToSupabase,
  deletePromoOrDiscountFromSupabase,
  seedDiscountsPromosToSupabase,
  subscribeDiscountsPromosRealtime,
  pushDiscountsPromosToServerBridge,
  fetchDiscountsPromosFromServerBridge,
  fetchFeeConfigFromSupabase,
  syncFeeConfigToSupabase,
  subscribeFeeConfigRealtime,
  fetchFeeLedgerFromSupabase,
  upsertFeeLedgerEntriesToSupabase,
  cancelFeeLedgerByTransactionInSupabase,
  deleteFeeLedgerByTransactionsInSupabase,
  deleteFeeLedgerByIdsInSupabase,
  subscribeFeeLedgerRealtime,
  getSupabaseClient,
  getSupabaseConfig,
  fetchDebtPaymentsFromSupabase,
  seedDebtPaymentsToSupabase,
  isDemoDebtPaymentId,
  fetchReceivablePaymentsFromSupabase,
  seedReceivablePaymentsToSupabase,
  isDemoReceivablePaymentId,
  fetchCashFlowsFromSupabase,
  seedCashFlowsToSupabase,
  isDemoCashFlowId,
  syncCashFlowToSupabase,
  checkOrRegisterPatientSupabase
} from './utils/supabaseClient';
import {
  buildFeeLedgerEntriesForTransaction,
  buildOvertimeMealLedgerEntries,
  isDemoFeeLedgerId,
  isOvertimeMealLedgerEntry,
  loadLocalFeeLedger,
  reconcileFeeLedgerWithTransactions,
  saveLocalFeeLedger,
  syncJasaCartItemWithAssignedStaff
} from './utils/serviceFeeHelper';
import { isJasaCartItem } from './utils/transactionPrintHelper';
import {
  applyDeltaAcrossBatchesFEFO,
  reverseOpnameItemOnMedicine
} from './utils/opnameReconciliation';
import { reconcileTransactionsWithMedicinesHppGuard } from './utils/hppConversionGuard';
import {
  reconcileSalesTransactionCorrection,
  reconcileConsignmentLedgerForCorrectedTransaction,
  buildCorrectedSalesItemsFromRmePrescription,
  syncPrescriptionItemsFromSalesCorrection,
  reconcileProcessedPurchaseInvoiceCorrection
} from './utils/apjCorrectionHelper';
import {
  getDeletedIdsSet,
  getPendingDeleteIds,
  getPendingSyncIdsSet,
  isClearAllPending,
  setClearAllPending,
  hasCompletedInitialCloudSync,
  markInitialCloudSyncCompleted,
  markIdsDeleted,
  recordRemoteDeletedId,
  confirmCloudDeletes,
  markIdsPendingSync,
  confirmCloudSync,
  getDeletedOpnameRefsSet,
  markOpnameRefsDeleted,
  getPendingDeleteFeeLedgerTrxIds,
  addPendingDeleteFeeLedgerTrxIds,
  confirmFeeLedgerTrxDeletes,
  clearNonPendingDeletedTombstones
} from './utils/deletionRegistry';
import {
  applyApprovedShiftLock,
  clearApprovedCashierShiftRecords,
  isCashierShiftFinalApproved,
  isCashierShiftPendingApproval,
  mergeCashierShiftPreservingApproval,
  recordApprovedCashierShift,
  removeApprovedCashierShiftRecord
} from './utils/cashierShiftApprovalHelper';
import {
  isLegacyOrOvertimeShiftName,
  resolveCashierShiftScheduleMeta
} from './utils/cashierShiftScheduleHelper';
import {
  buildLabFollowUpMutations,
  computeLabStockSyncStatus
} from './utils/labStockSyncHelper';
const PatientServiceChatWidget = lazy(() =>
  import('./components/PatientServiceChatWidget').then((m) => ({ default: m.PatientServiceChatWidget }))
);
import {
  isDemoMode,
  demoGetItem,
  demoSetItem,
  demoRemoveItem,
  getDemoBroadcastChannelName,
  getScopedStorageKey,
  activateDemoModeStorage,
  deactivateDemoModeStorage
} from './utils/demoSandbox';
import type { DemoSeedBundle } from './data/demoData';
import { playRestrictedSaleAlarmAudio, stopRestrictedSaleAlarmAudio, playCheckInOverdueAlarmAndVoice } from './utils/audio';
import {
  ATTENDANCE_UPDATED_EVENT,
  loadLocalAttendanceRecords,
  syncAllAttendanceWithSupabase,
  evaluateAttendanceAccessGate,
  findOverdueUncheckedSchedules,
  hasTriggeredCheckInOverdueAlert,
  markTriggeredCheckInOverdueAlert,
  getTodayIsoLocal,
  autoCheckOutExpiredAttendanceRecords,
  getWibDateTimeSnapshot,
  hasCompletedInitialAttendanceCloudSync,
  markInitialAttendanceCloudSyncCompleted,
  mergeIncomingAttendanceRecord
} from './utils/attendanceService';
import { getMergedPrintSearchParams } from './utils/printHelper';
import { buildRestrictedSaleAlarm, RestrictedSaleAlarm } from './utils/medicineRegulation';
import {
  loadPortalActivityLogs,
  PORTAL_ACTIVITY_CHANNEL_NAME,
  PORTAL_ACTIVITY_STORAGE_KEY
} from './utils/portalActivityLogger';
import { Lock, ShieldCheck, KeyRound, IdCard, User, AlertCircle, AlertTriangle, ArrowRight, ClipboardCheck, CheckCircle, Globe, Store, FlaskConical, RotateCcw, Copy, Check, LogOut, Sparkles, Siren, Volume2, VolumeX, Eye, FolderArchive, X, QrCode, LogIn, UserPlus, ExternalLink, Bell, Clock, Handshake, Smartphone, Monitor } from 'lucide-react';
import {
  RBAC_BROADCAST_CHANNEL_BASE,
  ROLE_PERMISSIONS_UPDATED_EVENT,
  generateNextStaffId,
  getSavedRolePermissions,
  getStaffRegistrationShareUrl,
  normalizeRolePermissionsMap,
  reconcileStaffPermissionsWithRoleChange,
  resolveRoleDefaultPermissions,
  saveRolePermissionsLocally,
  saveStaffListLocally,
  validateCustomStaffId
} from './utils/staffRegistrationHelper';
import { loadLocalPayrollConfig, saveLocalPayrollConfig } from './utils/payrollService';
import { buildPortalUrl } from './utils/portalUrlHelper';
import {
  cacheMitraLicenseFile,
  getCachedMitraLicenseFile,
  saveMitraToServerBridge,
  fetchMitraFromServerBridge,
  deleteMitraFromServerBridge
} from './utils/mitraLicenseFile';

const stripTitles = (name: string): string => {
  return name
    .replace(/\b(apt|dr|drg|ns|prof|hj|h)\b\.?\s*/gi, '')
    .replace(/,\s*(s\.?farm|m\.?farm|sp\.?pd|sp\.?a|sp\.?og|s\.?kep|a\.?md\.?far|a\.?md\.?kep|s\.?ked|m\.?kes|apt)\b.*/gi, '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeStr = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');

const parseIsoTimeMs = (iso?: string | null): number => {
  if (!iso) return 0;
  const ms = Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : 0;
};

const isNewerIsoTimestamp = (candidate?: string | null, baseline?: string | null): boolean => {
  const a = parseIsoTimeMs(candidate);
  const b = parseIsoTimeMs(baseline);
  if (a <= 0 || b <= 0) return false;
  return a > b;
};

const verifyStaffCredentials = (inputName: string, inputId: string, list: Staff[]): Staff | null => {
  const cleanId = inputId.trim().toLowerCase();
  const cleanName = inputName.trim();
  if (!cleanId || !cleanName) return null;

  // Find staff where ID matches
  const staffById = list.find((s) => s.id.toLowerCase() === cleanId);
  if (!staffById) return null;

  const normInput = normalizeStr(cleanName);
  const normFull = normalizeStr(staffById.name);
  const normStripped = normalizeStr(stripTitles(staffById.name));
  const normInputStripped = normalizeStr(stripTitles(cleanName));

  if (normInput === normFull || normInput === normStripped || normInputStripped === normStripped) {
    return staffById;
  }

  // Also match if stripped name contains input name or vice-versa (min 3 chars)
  if (normStripped.length >= 3 && normInputStripped.length >= 3) {
    if (normStripped.includes(normInputStripped) || normInputStripped.includes(normStripped)) {
      return staffById;
    }
  }

  // Match significant individual words (e.g. "Mardin", "Anis", "Ratna", "Rahma", "Lestari")
  const skipWords = new Set(['apt', 'dr', 'drg', 'ns', 'prof', 'sfarm', 'skep', 'amdfar', 'amdkep']);
  const inputWords = cleanName.toLowerCase().replace(/[^a-z0-9]/g, ' ').split(' ').filter(w => w.length >= 3 && !skipWords.has(w));
  const staffWords = staffById.name.toLowerCase().replace(/[^a-z0-9]/g, ' ').split(' ').filter(w => w.length >= 3 && !skipWords.has(w));
  
  if (inputWords.length > 0 && inputWords.some(w => staffWords.includes(w))) {
    return staffById;
  }

  return null;
};

const MEDICINES_PENDING_OPS_KEY = 'latisha_medicines_pending_ops';
const MEDICINES_CLOUD_SYNCED_KEY = 'latisha_medicines_cloud_synced';

interface PendingMedicineOps {
  upserts: string[];
  deletes: string[];
}

const readPendingMedicineOps = (): PendingMedicineOps => {
  if (typeof window === 'undefined' || isDemoMode()) {
    return { upserts: [], deletes: [] };
  }
  try {
    const raw = demoGetItem(MEDICINES_PENDING_OPS_KEY);
    if (!raw) return { upserts: [], deletes: [] };
    const parsed = JSON.parse(raw);
    return {
      upserts: Array.isArray(parsed?.upserts) ? parsed.upserts.filter(Boolean) : [],
      deletes: Array.isArray(parsed?.deletes) ? parsed.deletes.filter(Boolean) : []
    };
  } catch {
    return { upserts: [], deletes: [] };
  }
};

const writePendingMedicineOps = (ops: PendingMedicineOps) => {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    const clean: PendingMedicineOps = {
      upserts: Array.from(new Set(ops.upserts.filter(Boolean))),
      deletes: Array.from(new Set(ops.deletes.filter(Boolean)))
    };
    demoSetItem(MEDICINES_PENDING_OPS_KEY, JSON.stringify(clean));
  } catch {}
};

const enqueueMedicineUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingMedicineOps();
  ops.deletes = ops.deletes.filter((d) => d !== id);
  if (!ops.upserts.includes(id)) ops.upserts.push(id);
  writePendingMedicineOps(ops);
};

const dequeueMedicineUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingMedicineOps();
  const next = ops.upserts.filter((u) => u !== id);
  if (next.length !== ops.upserts.length) {
    writePendingMedicineOps({ ...ops, upserts: next });
  }
};

const enqueueMedicineDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingMedicineOps();
  ops.upserts = ops.upserts.filter((u) => u !== id);
  if (!ops.deletes.includes(id)) ops.deletes.push(id);
  writePendingMedicineOps(ops);
};

const dequeueMedicineDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingMedicineOps();
  const next = ops.deletes.filter((d) => d !== id);
  if (next.length !== ops.deletes.length) {
    writePendingMedicineOps({ ...ops, deletes: next });
  }
};

const clearPendingMedicineOps = () => {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    demoRemoveItem(MEDICINES_PENDING_OPS_KEY);
  } catch {}
};

const SCHEDULES_PENDING_OPS_KEY = 'latisha_schedules_pending_ops';
const SCHEDULES_CLOUD_SYNCED_KEY = 'latisha_schedules_cloud_synced';

interface PendingScheduleOps {
  upserts: string[];
  deletes: string[];
}

const readPendingScheduleOps = (): PendingScheduleOps => {
  if (typeof window === 'undefined' || isDemoMode()) {
    return { upserts: [], deletes: [] };
  }
  try {
    const raw = demoGetItem(SCHEDULES_PENDING_OPS_KEY);
    if (!raw) return { upserts: [], deletes: [] };
    const parsed = JSON.parse(raw);
    return {
      upserts: Array.isArray(parsed?.upserts) ? parsed.upserts.filter(Boolean) : [],
      deletes: Array.isArray(parsed?.deletes) ? parsed.deletes.filter(Boolean) : []
    };
  } catch {
    return { upserts: [], deletes: [] };
  }
};

const writePendingScheduleOps = (ops: PendingScheduleOps) => {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    const clean: PendingScheduleOps = {
      upserts: Array.from(new Set(ops.upserts.filter(Boolean))),
      deletes: Array.from(new Set(ops.deletes.filter(Boolean)))
    };
    demoSetItem(SCHEDULES_PENDING_OPS_KEY, JSON.stringify(clean));
  } catch {}
};

const enqueueScheduleUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingScheduleOps();
  ops.deletes = ops.deletes.filter((d) => d !== id);
  if (!ops.upserts.includes(id)) ops.upserts.push(id);
  writePendingScheduleOps(ops);
};

const dequeueScheduleUpsert = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingScheduleOps();
  const next = ops.upserts.filter((u) => u !== id);
  if (next.length !== ops.upserts.length) {
    writePendingScheduleOps({ ...ops, upserts: next });
  }
};

const enqueueScheduleDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingScheduleOps();
  ops.upserts = ops.upserts.filter((u) => u !== id);
  if (!ops.deletes.includes(id)) ops.deletes.push(id);
  writePendingScheduleOps(ops);
};

const dequeueScheduleDelete = (id: string) => {
  if (!id || isDemoMode()) return;
  const ops = readPendingScheduleOps();
  const next = ops.deletes.filter((d) => d !== id);
  if (next.length !== ops.deletes.length) {
    writePendingScheduleOps({ ...ops, deletes: next });
  }
};

const clearPendingScheduleOps = () => {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    demoRemoveItem(SCHEDULES_PENDING_OPS_KEY);
  } catch {}
};

export default function App() {
  const searchParams = getMergedPrintSearchParams();
  const printMode = searchParams.get('print');

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (printMode) {
      document.documentElement.setAttribute('data-print-view', 'true');
    } else {
      document.documentElement.removeAttribute('data-print-view');
    }
    return () => {
      document.documentElement.removeAttribute('data-print-view');
    };
  }, [printMode]);

  if (printMode) {
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-xs font-semibold">Menyiapkan dokumen cetak...</div>}>
        <PrintView mode={printMode} searchParams={searchParams} />
      </Suspense>
    );
  }

  return (
    <SingleTabGuard>
      <AutoFitTablesController />
      <LatishaMainApp />
    </SingleTabGuard>
  );
}

function LatishaMainApp() {

  const [isDemoActive, setIsDemoActive] = useState<boolean>(() => isDemoMode());

  useEffect(() => {
    if (!isDemoActive) return;
    if (demoGetItem('latisha_medicines')) return;
    let cancelled = false;
    import('./data/demoData')
      .then(({ seedDemoSandboxStorage }) => {
        if (cancelled) return;
        const bundle = seedDemoSandboxStorage(false);
        applyDemoSeedToReactStates(bundle, true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDemoActive]);

  const [demoResetVersion, setDemoResetVersion] = useState<number>(0);
  const [demoResetToast, setDemoResetToast] = useState<string>('');
  const [copiedDemoUrl, setCopiedDemoUrl] = useState<boolean>(false);

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    const saved = demoGetItem('latisha_is_logged_in');
    return saved === 'true';
  });
  const [activeStaffId, setActiveStaffId] = useState<string>(() => {
    return demoGetItem('latisha_active_staff_id') || 'STF-001';
  });
  const [userName, setUserName] = useState<string>(() => {
    const saved = demoGetItem('latisha_user_name');
    return saved || INITIAL_STAFF[0]?.name || 'apt. Mardin, S.Farm';
  });
  const [activeRole, setActiveRole] = useState<StaffRole>(() => {
    const savedName = demoGetItem('latisha_user_name') || INITIAL_STAFF[0]?.name || '';
    const savedId = demoGetItem('latisha_active_staff_id') || 'STF-001';
    if (isPrimaryOwnerStaffRecord({ id: savedId, name: savedName })) {
      return OWNER_ADMIN_ROLE;
    }
    const saved = demoGetItem('latisha_active_role');
    return saved ? normalizeStaffRole(saved, OWNER_ADMIN_ROLE) : OWNER_ADMIN_ROLE;
  });
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [pendingTabTarget, setPendingTabTarget] = useState<string | null>(null);
  const [isTabTransitionPending, startTabTransition] = useTransition();

  useEffect(() => {
    setPendingTabTarget(null);
  }, [activeTab]);

  const handleNavigateTab = useCallback((nextTab: string) => {
    setPendingTabTarget(nextTab);
    startTabTransition(() => {
      setActiveTab(nextTab);
    });
  }, []);
  const MOBILE_DESKTOP_OVERRIDE_SESSION_KEY = 'latisha_mobile_manual_desktop_override';
  const detectSmartphoneBrowser = useCallback((): boolean => {
    return isPhoneDevice();
  }, []);

  const [isMobileMode, setIsMobileMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    stripStaleMobileUrlParamOnTabletOrDesktop();
    return isPhoneDevice();
  });
  const [mobileInitialTab, setMobileInitialTab] = useState<'stokopname' | 'cekstok' | 'antrean' | 'absensi' | undefined>(undefined);
  const [accountingInitialBiayaSubView, setAccountingInitialBiayaSubView] = useState<'catatan' | 'pengajuan' | undefined>(undefined);
  const [accountingInitialBiayaSubViewTrigger, setAccountingInitialBiayaSubViewTrigger] = useState<number>(0);
  const [accountingInitialProcurementFilter, setAccountingInitialProcurementFilter] = useState<
    'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CORRECTION_PENDING' | undefined
  >(undefined);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [isDesktopSidebarCollapsed, setIsDesktopSidebarCollapsed] = useState<boolean>(() => {
    return demoGetItem('latisha_desktop_sidebar_collapsed') === 'true';
  });
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'apotek' | 'apj' | 'dpj' | 'pegawai'>('apotek');
  const [confirmRejectPendingStaffId, setConfirmRejectPendingStaffId] = useState<string | null>(null);
  const [staffValidationToast, setStaffValidationToast] = useState<string | null>(null);

  const [rolePermissions, setRolePermissions] = useState<Record<string, string[]>>(() =>
    getSavedRolePermissions()
  );

  // Core Data State (Loaded from LocalStorage if available, with AI dummy simulation purged)
  const [branches, setBranches] = useState<Branch[]>(() => {
    const saved = demoGetItem('latisha_branches');
    if (!saved) return INITIAL_BRANCHES;
    try {
      const parsed: Branch[] = JSON.parse(saved);
      if (isDemoMode()) {
        return parsed.length > 0 ? parsed : INITIAL_BRANCHES;
      }
      const cleaned = parsed.map((b, idx) => {
        if (idx === 0) {
          const isLegacyDummyName =
            b.name?.trim().toLowerCase() === 'apotek & klinik pratama latisha farma';
          const isLegacyDummyAddr = b.address
            ?.toLowerCase()
            .includes('jl. raya kesehatan no. 45');
          const isLegacyDummyPhone = b.phone?.trim() === '(021) 8899-7722';
          if (isLegacyDummyName || isLegacyDummyAddr || isLegacyDummyPhone) {
            return {
              ...b,
              name: isLegacyDummyName ? INITIAL_BRANCHES[0].name : b.name,
              address: isLegacyDummyAddr ? INITIAL_BRANCHES[0].address : b.address,
              phone: isLegacyDummyPhone ? INITIAL_BRANCHES[0].phone : b.phone
            };
          }
        }
        return b;
      });
      demoSetItem('latisha_branches', JSON.stringify(cleaned));
      return cleaned;
    } catch {
      return INITIAL_BRANCHES;
    }
  });

  const [currentBranch, setCurrentBranch] = useState<Branch>(
    branches[0] || INITIAL_BRANCHES[0]
  );

  const normalizeUniqueMedicines = (list: Medicine[]): { items: Medicine[]; changed: boolean; reassigned: Medicine[] } => {
    const seenById = new Map<string, Medicine>();
    const allExistingIds = new Set<string>(list.map((m) => m.id));
    let maxSeq = list.reduce((max, m) => {
      const match = /^OBT-(\d+)$/i.exec((m.id || '').trim());
      if (match) {
        const num = parseInt(match[1], 10);
        return num > max ? num : max;
      }
      return max;
    }, list.length);

    let changed = false;
    const reassigned: Medicine[] = [];
    const result: Medicine[] = [];

    for (const item of list) {
      const currentId = (item.id || '').trim();
      if (!currentId) {
        maxSeq++;
        let newId = `OBT-${String(maxSeq).padStart(3, '0')}`;
        while (allExistingIds.has(newId) || seenById.has(newId)) {
          maxSeq++;
          newId = `OBT-${String(maxSeq).padStart(3, '0')}`;
        }
        const fixedItem: Medicine = { ...item, id: newId };
        seenById.set(newId, fixedItem);
        allExistingIds.add(newId);
        result.push(fixedItem);
        reassigned.push(fixedItem);
        changed = true;
        continue;
      }

      if (!seenById.has(currentId)) {
        seenById.set(currentId, item);
        result.push(item);
      } else {
        const firstItem = seenById.get(currentId)!;
        const sameProduct =
          (firstItem.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase() &&
          (firstItem.batchNo || '').trim().toLowerCase() === (item.batchNo || '').trim().toLowerCase();

        if (sameProduct) {
          // Exact duplicate record with same ID, name, and batch -> skip duplicate
          changed = true;
        } else {
          // Different medicine that collided on the same ID (e.g., OBT-008 after deletion) -> assign a fresh unique ID
          maxSeq++;
          let newId = `OBT-${String(maxSeq).padStart(3, '0')}`;
          while (allExistingIds.has(newId) || seenById.has(newId)) {
            maxSeq++;
            newId = `OBT-${String(maxSeq).padStart(3, '0')}`;
          }
          const fixedItem: Medicine = {
            ...item,
            id: newId,
            barcode:
              item.barcode && item.barcode !== firstItem.barcode
                ? item.barcode
                : `899123456${String(maxSeq).padStart(3, '0')}`
          };
          seenById.set(newId, fixedItem);
          allExistingIds.add(newId);
          result.push(fixedItem);
          reassigned.push(fixedItem);
          changed = true;
        }
      }
    }

    return { items: result, changed, reassigned };
  };

  const [medicines, setMedicines] = useState<Medicine[]>(() => {
    const saved = demoGetItem('latisha_medicines');
    if (!saved) return [];
    try {
      const list: Medicine[] = JSON.parse(saved);
      const filtered = isDemoMode()
        ? list
        : list.filter((m) => !(m.batchNo?.startsWith('BTC-202') && /^OBT-0(0[1-9]|10)$/.test(m.id)));
      const normalized = normalizeUniqueMedicines(filtered);
      if (normalized.changed) {
        demoSetItem('latisha_medicines', JSON.stringify(normalized.items));
        if (!isDemoMode() && normalized.reassigned.length > 0) {
          normalized.reassigned.forEach((m) => {
            enqueueMedicineUpsert(m.id);
            syncMedicineToSupabase(m)
              .then((res) => {
                if (res.success) dequeueMedicineUpsert(m.id);
              })
              .catch(() => {});
          });
        }
      }
      return normalized.items;
    } catch (e) {
      return [];
    }
  });
  const [medicinesNeedsTableSetup, setMedicinesNeedsTableSetup] = useState(false);
  const medicinesRef = React.useRef<Medicine[]>(medicines);
  useEffect(() => {
    medicinesRef.current = medicines;
  }, [medicines]);
  const medicineChannelRef = React.useRef<ReturnType<typeof subscribeMedicinesRealtime>>(null);

  const syncMedicineWithTracking = async (
    med: Medicine
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true };
    }
    enqueueMedicineUpsert(med.id);
    const res = await syncMedicineToSupabase(med);
    if (res.success) {
      dequeueMedicineUpsert(med.id);
      setMedicinesNeedsTableSetup(false);
    } else if (res.needsTableSetup) {
      setMedicinesNeedsTableSetup(true);
    }
    return res;
  };

  const updateMedicineWithTracking = async (
    med: Medicine,
    options?: { preserveLiveStock?: boolean; preserveLiveBatches?: boolean }
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true };
    }
    enqueueMedicineUpsert(med.id);
    const res = await updateMedicineInSupabase(med, options);
    if (res.success) {
      dequeueMedicineUpsert(med.id);
      setMedicinesNeedsTableSetup(false);
    } else if (res.needsTableSetup) {
      setMedicinesNeedsTableSetup(true);
    }
    return res;
  };

  const deleteMedicineWithTracking = async (
    id: string
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true };
    }
    enqueueMedicineDelete(id);
    const res = await deleteMedicineFromSupabase(id);
    if (res.success) {
      dequeueMedicineDelete(id);
      setMedicinesNeedsTableSetup(false);
    } else if (res.needsTableSetup) {
      setMedicinesNeedsTableSetup(true);
    }
    return res;
  };

  const [patients, setPatients] = useState<Patient[]>(() => {
    const deletedSet = getDeletedIdsSet('patients');
    const saved = demoGetItem('latisha_patients');
    if (!saved) return [];
    try {
      const list: Patient[] = JSON.parse(saved);
      const validList = Array.isArray(list)
        ? list.filter((p) => {
            const pid = String(p?.id || '').trim();
            const dbId = String(p?.dbId || '').trim();
            return (pid || dbId) && !deletedSet.has(pid) && (!dbId || !deletedSet.has(dbId));
          })
        : [];
      if (isDemoMode()) return validList;
      // Remove AI dummy template patients (RM-001..RM-005 with template NIK 160100293029...), keep all real patients across all accounts
      const cleaned = validList.filter((p) => !(p.nik?.startsWith('160100293029') && /^RM-00[1-5]$/.test(p.id)));
      return deduplicatePatients(cleaned);
    } catch (e) {
      return [];
    }
  });

  const [doctors, setDoctors] = useState<Doctor[]>(() => {
    try {
      const savedDpj = demoGetItem('latisha_dpj_profile');
      if (savedDpj) {
        const parsed = JSON.parse(savedDpj);
        if (parsed.name) {
          const spec = parsed.specialization === 'Dokter Umum & Pemeriksaan Keluarga'
            ? 'Dokter Umum'
            : (parsed.specialization || INITIAL_DOCTORS[0].specialization);
          return INITIAL_DOCTORS.map((doc, idx) =>
            idx === 0
              ? {
                  ...doc,
                  name: parsed.name,
                  sip: parsed.sip || doc.sip,
                  specialization: spec,
                  schedule: parsed.schedule || doc.schedule
                }
              : doc
          );
        }
      }
    } catch {}
    return INITIAL_DOCTORS;
  });
  const [staffList, setStaffList] = useState<Staff[]>(() => {
    clearNonPendingDeletedTombstones('staff');
    const pendingDeleteSet = new Set(getPendingDeleteIds('staff'));
    const saved = demoGetItem('latisha_staff');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed
            .filter((st: Staff) => st?.id && !pendingDeleteSet.has(String(st.id).trim()))
            .map((st: Staff) => ensurePrimaryOwnerStaffRole(st).staff);
          if (valid.length > 0) return valid;
        }
      } catch {}
    }
    const defaultSeeds = isDemoMode() ? INITIAL_STAFF : [INITIAL_STAFF[0]];
    return defaultSeeds
      .filter((st) => st?.id && !pendingDeleteSet.has(st.id))
      .map((st) => ensurePrimaryOwnerStaffRole(st).staff);
  });
  const staffListRef = React.useRef<Staff[]>(staffList);
  useEffect(() => {
    staffListRef.current = staffList;
  }, [staffList]);
  const [isLoadingCloudStaff, setIsLoadingCloudStaff] = useState<boolean>(false);
  const [cloudStaffSyncError, setCloudStaffSyncError] = useState<string>('');
  const lastStaffCloudSyncAtRef = React.useRef<number>(0);

  const refreshStaffFromCloud = useCallback(
    async (options?: { silent?: boolean }): Promise<Staff[] | null> => {
      if (isDemoActive || isDemoMode()) return null;
      if (!options?.silent) {
        setIsLoadingCloudStaff(true);
      }
      try {
        const pendingDelStaff = getPendingDeleteIds('staff');
        if (pendingDelStaff.length > 0) {
          for (const delId of pendingDelStaff) {
            const delRes = await deleteStaffFromSupabase(delId).catch(() => ({ success: false }));
            if (delRes.success) {
              confirmCloudDeletes('staff', [delId]);
            }
          }
        }
        clearNonPendingDeletedTombstones('staff');

        const res = await fetchStaffFromSupabase();
        if (res.error && !res.data) {
          setCloudStaffSyncError(res.error);
          return null;
        }
        setCloudStaffSyncError('');
        lastStaffCloudSyncAtRef.current = Date.now();

        if (!res.data) return null;

        const remainingPendingDelSet = new Set(getPendingDeleteIds('staff'));
        const pendingSyncStaffSet = getPendingSyncIdsSet('staff');
        const remoteClean = res.data
          .filter((s) => s?.id && !remainingPendingDelSet.has(String(s.id).trim()))
          .map((s) => ensurePrimaryOwnerStaffRole(s).staff);

        // Replay genuinely unsynced local additions safely without overwriting other devices' IDs
        const mergedMap = new Map<string, Staff>();
        remoteClean.forEach((s) => mergedMap.set(s.id, s));

        const localPending = staffListRef.current.filter(
          (s) =>
            s?.id &&
            !remainingPendingDelSet.has(String(s.id).trim()) &&
            pendingSyncStaffSet.has(String(s.id).trim())
        );

        for (const pendingItem of localPending) {
          const safePending = ensurePrimaryOwnerStaffRole(pendingItem).staff;
          const existingSameName = Array.from(mergedMap.values()).find(
            (r) =>
              r.name.trim().toLowerCase().replace(/\s+/g, ' ') ===
              safePending.name.trim().toLowerCase().replace(/\s+/g, ' ')
          );
          if (existingSameName) {
            confirmCloudSync('staff', [safePending.id]);
            continue;
          }
          const collision = mergedMap.get(safePending.id);
          const targetItem = collision
            ? { ...safePending, id: generateNextStaffId(Array.from(mergedMap.values())) }
            : safePending;
          const pushRes = await syncStaffToSupabase(targetItem).catch(() => ({ success: false }));
          if (pushRes.success) {
            confirmCloudSync('staff', [safePending.id, targetItem.id]);
          }
          mergedMap.set(targetItem.id, targetItem);
        }

        const nextList = Array.from(mergedMap.values());
        if (nextList.length > 0) {
          markInitialCloudSyncCompleted('staff');
          markBootDomainSynced('staff');
          saveStaffListLocally(nextList, { broadcast: false });
          setStaffList(nextList);
          return nextList;
        }
        return null;
      } catch (err: any) {
        setCloudStaffSyncError(err?.message || 'Gagal menyinkronkan data pegawai dengan Supabase');
        return null;
      } finally {
        if (!options?.silent) {
          setIsLoadingCloudStaff(false);
        }
      }
    },
    [isDemoActive]
  );

  const [icd10List, setIcd10List] = useState<ICD10Item[]>(() => {
    const saved = demoGetItem('latisha_icd10_list');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return mergeIcd10Catalog(parsed);
        }
      } catch (e) {}
    }
    return INITIAL_ICD10_LIST;
  });

  const [loginNameInput, setLoginNameInput] = useState('');
  const [loginIdInput, setLoginIdInput] = useState('');
  const [loginErrorMessage, setLoginErrorMessage] = useState('');

  const [queue, setQueue] = useState<PatientQueue[]>(() => {
    const saved = demoGetItem('latisha_queue');
    if (!saved) return [];
    try {
      const list: PatientQueue[] = JSON.parse(saved);
      if (isDemoMode()) return list;
      return list.filter((q) => !(/^A-00[1-3]$/.test(q.nomor) && /^RM-00[1-3]$/.test(q.rmId)));
    } catch (e) {
      return [];
    }
  });

  const [onlineRegistrations, setOnlineRegistrations] = useState<OnlineRegistration[]>(() => {
    const saved = demoGetItem('latisha_online_registrations');
    if (!saved) return [];
    try {
      const list: OnlineRegistration[] = JSON.parse(saved);
      if (isDemoMode()) return list;
      return list.filter((r) => !['REG-2026-001', 'REG-2026-002'].includes(r.id));
    } catch (e) {
      return [];
    }
  });

  const [rmeRecords, setRmeRecords] = useState<RMERecord[]>(() => {
    const deletedSet = getDeletedIdsSet('rme_records');
    const saved = demoGetItem('latisha_rme_records');
    if (!saved) return [];
    try {
      const list: RMERecord[] = JSON.parse(saved);
      const validList = Array.isArray(list)
        ? list.filter((r) => r?.id && !deletedSet.has(String(r.id).trim()))
        : [];
      if (isDemoMode()) return validList;
      return validList.filter((r) => !isDemoRmeId(r.id));
    } catch (e) {
      return [];
    }
  });

  const [labRecords, setLabRecords] = useState<LabTestRecord[]>(() => {
    const deletedSet = getDeletedIdsSet('lab_records');
    const saved = demoGetItem('latisha_lab_records');
    if (!saved) return [];
    try {
      const list: LabTestRecord[] = JSON.parse(saved);
      const validList = Array.isArray(list)
        ? list.filter((r) => r?.id && !deletedSet.has(String(r.id).trim()))
        : [];
      if (isDemoMode()) return validList;
      return validList.filter((r) => !isDemoLabRecordId(r.id));
    } catch (e) {
      return [];
    }
  });
  const [labRecordsNeedsTableSetup, setLabRecordsNeedsTableSetup] = useState(false);

  const [prescriptions, setPrescriptions] = useState<EPrescription[]>(() => {
    const deletedSet = getDeletedIdsSet('prescriptions');
    const saved = demoGetItem('latisha_prescriptions');
    if (!saved) return [];
    try {
      const list: EPrescription[] = JSON.parse(saved);
      const validList = Array.isArray(list)
        ? list.filter((p) => p?.id && !deletedSet.has(String(p.id).trim()))
        : [];
      if (isDemoMode()) return validList;
      return validList.filter((p) => !isDemoPrescriptionId(p.id));
    } catch (e) {
      return [];
    }
  });

  const [activePrescriptionForPOS, setActivePrescriptionForPOS] = useState<EPrescription | null>(null);

  const [transactions, setTransactions] = useState<Transaction[]>(() => {
    const saved = demoGetItem('latisha_transactions');
    if (!saved) return [];
    try {
      const list: Transaction[] = JSON.parse(saved);
      const deletedSet = getDeletedIdsSet('transactions');
      if (isDemoMode()) return list.filter((t) => t?.id && !deletedSet.has(t.id));
      return list.filter(
        (t) =>
          t?.id &&
          !['TRX-1001', 'TRX-1002', 'FPJ-202610-1003', 'TRX-1004'].includes(t.id) &&
          !deletedSet.has(t.id)
      );
    } catch (e) {
      return [];
    }
  });
  const [transactionsNeedsTableSetup, setTransactionsNeedsTableSetup] = useState(false);

  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoice[]>(() => {
    const deletedSet = getDeletedIdsSet('purchase_invoices');
    const saved = demoGetItem('latisha_purchase_invoices');
    if (!saved) return [];
    try {
      const list: PurchaseInvoice[] = JSON.parse(saved);
      const valid = Array.isArray(list)
        ? list.filter((i) => i?.id && !deletedSet.has(String(i.id).trim()))
        : [];
      if (isDemoMode()) return valid;
      return valid.filter((i) => !['INV-PBF-2026-001', 'INV-PBF-2026-002', 'INV-PBF-2026-003'].includes(i.id));
    } catch (e) {
      return [];
    }
  });

  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>(() => {
    const saved = demoGetItem('latisha_purchase_orders');
    if (!saved) return [];
    try {
      const parsed = JSON.parse(saved);
      const list: PurchaseOrder[] = Array.isArray(parsed) ? parsed : [];
      const deletedSet = getDeletedIdsSet('purchase_orders');
      if (isDemoMode()) return list.filter((po) => po?.id && !deletedSet.has(po.id));
      return list.filter((po) => {
        if (!po?.id || isDemoPurchaseOrderId(po.id) || deletedSet.has(po.id)) return false;
        const isUntouchedLegacyDummy =
          po.id === 'PO-202611-001' &&
          !po.updatedAt &&
          po.items?.length === 2 &&
          po.items[0]?.id === 'POI-1' &&
          po.items[1]?.id === 'POI-2';
        return !isUntouchedLegacyDummy;
      });
    } catch (e) {
      return [];
    }
  });
  const [purchaseOrdersNeedsTableSetup, setPurchaseOrdersNeedsTableSetup] = useState(false);
  const purchaseOrderChannelRef = React.useRef<ReturnType<typeof subscribePurchaseOrdersRealtime>>(null);

  const [marketingCampaigns, setMarketingCampaigns] = useState<MarketingCampaign[]>(() => {
    const saved = demoGetItem('latisha_marketing_campaigns');
    if (!saved) return [];
    try {
      const parsed: MarketingCampaign[] = JSON.parse(saved);
      const deletedSet = getDeletedIdsSet('marketing_campaigns');
      if (isDemoMode()) return parsed.filter((c) => c?.id && !deletedSet.has(c.id));
      return parsed.filter(
        (c) => c?.id && !isDemoMarketingCampaignId(c.id) && !deletedSet.has(c.id)
      );
    } catch {
      return [];
    }
  });
  const [marketingNeedsTableSetup, setMarketingNeedsTableSetup] = useState(false);
  const marketingChannelRef = React.useRef<ReturnType<typeof subscribeMarketingCampaignsRealtime>>(null);

  const marketingInteractionRules = useMemo<DrugInteractionRecord[]>(() => {
    try {
      const saved = demoGetItem('latisha_interaksi_obat_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length >= INITIAL_INTERAKSI_OBAT.length) {
          return parsed;
        }
      }
    } catch {}
    return INITIAL_INTERAKSI_OBAT;
  }, []);

  const [stockMutations, setStockMutations] = useState<StockMutation[]>(() => {
    const saved = demoGetItem('latisha_stock_mutations');
    if (!saved) return [];
    try {
      const list: StockMutation[] = JSON.parse(saved);
      const deletedMutSet = getDeletedIdsSet('stock_mutations');
      if (isDemoMode()) return list;
      return list.filter(
        (m) => m?.id && !['MUT-01', 'MUT-02', 'MUT-03'].includes(m.id) && !deletedMutSet.has(m.id)
      );
    } catch (e) {
      return [];
    }
  });
  const [stockMutationsNeedsTableSetup, setStockMutationsNeedsTableSetup] = useState(false);
  const [stockMutationsNeedsBatchMigration, setStockMutationsNeedsBatchMigration] = useState(false);

  const mergeStockMutationWithBatchPreserve = (
    localMut: StockMutation | undefined,
    remoteMut: StockMutation
  ): StockMutation => {
    if (!localMut) return remoteMut;
    const remoteHasBatchDetails = Array.isArray(remoteMut.batchDetails) && remoteMut.batchDetails.length > 0;
    const localHasBatchDetails = Array.isArray(localMut.batchDetails) && localMut.batchDetails.length > 0;
    return {
      ...localMut,
      ...remoteMut,
      batchNo: remoteMut.batchNo || localMut.batchNo,
      expDate: remoteMut.expDate || localMut.expDate,
      batchDetails: remoteHasBatchDetails
        ? remoteMut.batchDetails
        : localHasBatchDetails
        ? localMut.batchDetails
        : remoteMut.batchDetails,
      hpp: remoteMut.hpp !== undefined ? remoteMut.hpp : localMut.hpp,
      nominalDiff: remoteMut.nominalDiff !== undefined ? remoteMut.nominalDiff : localMut.nominalDiff
    };
  };

  const [transfers, setTransfers] = useState<StockTransfer[]>(() => {
    const deletedSet = getDeletedIdsSet('branch_transfers');
    const saved = demoGetItem('latisha_transfers');
    if (!saved) return [];
    try {
      const list: StockTransfer[] = JSON.parse(saved);
      const valid = Array.isArray(list)
        ? list.filter((t) => t?.id && !deletedSet.has(String(t.id).trim()))
        : [];
      if (isDemoMode()) return valid;
      return valid.filter((t) => !isDemoTransferId(t.id));
    } catch (e) {
      return [];
    }
  });
  const [multiCabangNeedsTableSetup, setMultiCabangNeedsTableSetup] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => {
    const saved = demoGetItem('latisha_audit_logs');
    if (!saved) return [];
    try {
      const list: AuditLog[] = JSON.parse(saved);
      const filtered = isDemoMode()
        ? list
        : list.filter((l) => !['LOG-001', 'LOG-002'].includes(l.id));
      return ensureUniqueAuditLogIds(filtered);
    } catch (e) {
      return [];
    }
  });

  const [feeConfig, setFeeConfig] = useState<FeeConfig>(() => {
    const saved = demoGetItem('latisha_fee_config');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return DEFAULT_FEE_CONFIG;
      }
    }
    return DEFAULT_FEE_CONFIG;
  });
  const [feeConfigNeedsTableSetup, setFeeConfigNeedsTableSetup] = useState(false);
  const [feeLedger, setFeeLedger] = useState<StaffFeeLedgerEntry[]>(() => {
    const deletedLedgerSet = getDeletedIdsSet('fee_ledger');
    const deletedTrxSet = getDeletedIdsSet('transactions');
    const list = loadLocalFeeLedger().filter((e) => {
      if (!e?.id) return false;
      const eid = String(e.id).trim();
      const tid = String(e.transaction_id || '').trim();
      if (deletedLedgerSet.has(eid)) return false;
      if (tid && deletedTrxSet.has(tid)) return false;
      return true;
    });
    if (isDemoMode()) return list;
    return list.filter((e) => !isDemoFeeLedgerId(e.id));
  });
  const [feeLedgerNeedsTableSetup, setFeeLedgerNeedsTableSetup] = useState(false);

  // Modular Consignment (Produk Konsinyasi / Barang Titipan) State
  const [consignmentReceipts, setConsignmentReceipts] = useState<ConsignmentReceipt[]>(() =>
    loadLocalConsignmentList<ConsignmentReceipt>(CONSIGNMENT_STORAGE_KEYS.RECEIPTS)
  );
  const [consignmentSalesLedger, setConsignmentSalesLedger] = useState<ConsignmentSaleLedgerEntry[]>(() =>
    loadLocalConsignmentList<ConsignmentSaleLedgerEntry>(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER)
  );
  const [consignmentSettlements, setConsignmentSettlements] = useState<ConsignmentSettlementRecord[]>(() =>
    loadLocalConsignmentList<ConsignmentSettlementRecord>(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS)
  );
  const [consignmentReturns, setConsignmentReturns] = useState<ConsignmentReturnRecord[]>(() =>
    loadLocalConsignmentList<ConsignmentReturnRecord>(CONSIGNMENT_STORAGE_KEYS.RETURNS)
  );
  const [consignmentNeedsTableSetup, setConsignmentNeedsTableSetup] = useState(false);

  const consignmentReceiptsRef = React.useRef<ConsignmentReceipt[]>(consignmentReceipts);
  const consignmentSalesLedgerRef = React.useRef<ConsignmentSaleLedgerEntry[]>(consignmentSalesLedger);
  const consignmentSettlementsRef = React.useRef<ConsignmentSettlementRecord[]>(consignmentSettlements);
  const consignmentReturnsRef = React.useRef<ConsignmentReturnRecord[]>(consignmentReturns);
  useEffect(() => {
    consignmentReceiptsRef.current = consignmentReceipts;
  }, [consignmentReceipts]);
  useEffect(() => {
    consignmentSalesLedgerRef.current = consignmentSalesLedger;
  }, [consignmentSalesLedger]);
  useEffect(() => {
    consignmentSettlementsRef.current = consignmentSettlements;
  }, [consignmentSettlements]);
  useEffect(() => {
    consignmentReturnsRef.current = consignmentReturns;
  }, [consignmentReturns]);

  const [mitraList, setMitraList] = useState<Mitra[]>(() => {
    const deletedSet = getDeletedIdsSet('mitra');
    const saved = demoGetItem('latisha_mitra');
    if (!saved) return [];
    try {
      const list: Mitra[] = JSON.parse(saved);
      const valid = Array.isArray(list)
        ? list.filter((m) => m?.id && !deletedSet.has(String(m.id).trim()))
        : [];
      if (isDemoMode()) return valid;
      return valid.filter((m) => !['MTR-001', 'MTR-002', 'MTR-003'].includes(m.id));
    } catch (e) {
      return [];
    }
  });

  const [suppliers, setSuppliers] = useState<Supplier[]>(() => {
    const deletedSet = getDeletedIdsSet('suppliers');
    const saved = demoGetItem('latisha_suppliers');
    if (!saved) return [];
    try {
      const list: Supplier[] = JSON.parse(saved);
      const valid = Array.isArray(list)
        ? list.filter((s) => s?.id && !deletedSet.has(String(s.id).trim()))
        : [];
      if (isDemoMode()) return valid;
      return valid.filter((s) => !isDemoSupplierId(s.id));
    } catch (e) {
      return [];
    }
  });
  const [suppliersNeedsTableSetup, setSuppliersNeedsTableSetup] = useState(false);

  const [salesDiscounts, setSalesDiscounts] = useState<SalesDiscount[]>(() => {
    const deletedSet = getDeletedIdsSet('discounts_promos');
    const saved = demoGetItem('latisha_sales_discounts');
    if (!saved) return [];
    try {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((d) => d?.id && !deletedSet.has(String(d.id).trim()))
        : [];
    } catch {
      return [];
    }
  });
  const [promoAds, setPromoAds] = useState<PromoAd[]>(() => {
    const deletedSet = getDeletedIdsSet('discounts_promos');
    const saved = demoGetItem('latisha_promo_ads');
    if (!saved) return [];
    try {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((p) => p?.id && !deletedSet.has(String(p.id).trim()))
        : [];
    } catch {
      return [];
    }
  });
  const [promoDiscountNeedsTableSetup, setPromoDiscountNeedsTableSetup] = useState(false);

  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturnRecord[]>(() => {
    const saved = demoGetItem('latisha_purchase_returns');
    if (!saved) return [];
    try {
      const parsed = JSON.parse(saved);
      const list: PurchaseReturnRecord[] = Array.isArray(parsed) ? parsed : [];
      const deletedSet = getDeletedIdsSet('purchase_returns');
      if (isDemoMode()) return list.filter((r) => r?.id && !deletedSet.has(r.id));
      return list.filter((r) => r?.id && !isDemoPurchaseReturnId(r.id) && !deletedSet.has(r.id));
    } catch {
      return [];
    }
  });
  const [purchaseReturnsNeedsTableSetup, setPurchaseReturnsNeedsTableSetup] = useState(false);
  const purchaseReturnChannelRef = React.useRef<ReturnType<typeof subscribePurchaseReturnsRealtime>>(null);

  const [disposalRecords, setDisposalRecords] = useState<ProductDisposalRecord[]>(() => {
    const saved = demoGetItem('latisha_product_disposal_history');
    if (!saved) return [];
    try {
      const parsed = JSON.parse(saved);
      const list: ProductDisposalRecord[] = Array.isArray(parsed) ? parsed : [];
      const deletedSet = getDeletedIdsSet('disposal_records');
      if (isDemoMode()) return list.filter((r) => r?.id && !deletedSet.has(r.id));
      return list.filter((r) => r?.id && !isDemoDisposalRecordId(r.id) && !deletedSet.has(r.id));
    } catch {
      return [];
    }
  });
  const [disposalRecordsNeedsTableSetup, setDisposalRecordsNeedsTableSetup] = useState(false);
  const disposalChannelRef = React.useRef<ReturnType<typeof subscribeDisposalHistoryRealtime>>(null);

  const [opnameRecords, setOpnameRecords] = useState<StockOpnameRecord[]>(() => {
    const deletedSet = getDeletedIdsSet('opname_records');
    const saved = demoGetItem('latisha_stock_opname_records');
    if (saved) {
      try {
        const list: StockOpnameRecord[] = JSON.parse(saved);
        const validList = Array.isArray(list)
          ? list.filter((r) => r?.id && !deletedSet.has(String(r.id).trim()))
          : [];
        if (isDemoMode()) return validList;
        return validList.filter((r) => !isDemoOpnameRecordId(r.id));
      } catch (e) {
        return [];
      }
    }
    return [];
  });
  const [opnameRecordsNeedsTableSetup, setOpnameRecordsNeedsTableSetup] = useState(false);
  const opnameChannelRef = React.useRef<ReturnType<typeof subscribeOpnameRecordsRealtime>>(null);

  const [cashierShifts, setCashierShifts] = useState<CashierShiftSession[]>(() => {
    try {
      if (!isDemoMode()) {
        const alreadyCleared = demoGetItem('latisha_cashier_shifts_cleared_v2');
        if (!alreadyCleared) {
          demoRemoveItem('latisha_cashier_shifts');
          demoSetItem('latisha_cashier_shifts_cleared_v2', 'true');
          return [];
        }
      }
      const saved = demoGetItem('latisha_cashier_shifts');
      if (saved) {
        const parsed: CashierShiftSession[] = JSON.parse(saved);
        const deletedSet = getDeletedIdsSet('cashier_shifts');
        const filtered = isDemoMode()
          ? parsed.filter((s) => s?.id && !deletedSet.has(s.id))
          : parsed.filter((s) => s?.id && !isDemoCashierShiftId(s.id) && !deletedSet.has(s.id));
        return filtered.map((s) => applyApprovedShiftLock(s).shift);
      }
    } catch (e) {
      return [];
    }
    return [];
  });
  const [cashierShiftsNeedsTableSetup, setCashierShiftsNeedsTableSetup] = useState(false);

  const [schedules, setSchedules] = useState<DutySchedule[]>(() => {
    try {
      const saved = demoGetItem('latisha_schedules');
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((sch: DutySchedule) => ({
            ...sch,
            staffRole: normalizeStaffRole(sch.staffRole, 'Dokter')
          }));
        }
      }
      if (!isDemoMode()) {
        const supaCfg = getSupabaseConfig();
        if (supaCfg.url && supaCfg.key) {
          return [];
        }
      }
    } catch (e) {
      console.error(e);
    }
    return INITIAL_DUTY_SCHEDULES;
  });
  const schedulesRef = React.useRef<DutySchedule[]>(schedules);
  schedulesRef.current = schedules;
  const [schedulesNeedsTableSetup, setSchedulesNeedsTableSetup] = useState(false);

  const [morbidityReports, setMorbidityReports] = useState<MedicalMorbidityReportRecord[]>(() => {
    const deletedSet = getDeletedIdsSet('morbidity_reports');
    try {
      const saved = demoGetItem('latisha_morbidity_reports');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((r) => r?.id && !deletedSet.has(String(r.id).trim()));
        }
      }
    } catch {}
    return [];
  });
  const [rmeNeedsTableSetup, setRmeNeedsTableSetup] = useState(false);
  const [morbidityNeedsTableSetup, setMorbidityNeedsTableSetup] = useState(false);

  const [mitraOrders, setMitraOrders] = useState<MitraOrder[]>(() => {
    const deletedSet = getDeletedIdsSet('mitra_orders');
    try {
      const saved = demoGetItem('latisha_mitra_orders');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((o) => o?.id && !deletedSet.has(String(o.id).trim()));
        }
      }
    } catch {}
    return [];
  });

  const [portalActivityLogs, setPortalActivityLogs] = useState<PortalActivityEvent[]>(() =>
    loadPortalActivityLogs()
  );

  const [isSyncing, setIsSyncing] = useState(false);
  const [openedViaDirectCustomerUrl] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const search = window.location.search || '';
    const pathname = window.location.pathname || '';
    const hash = window.location.hash || '';
    return (
      search.includes('view=portal-pelanggan') ||
      pathname.includes('/portal-pelanggan') ||
      hash.includes('portal-pelanggan') ||
      pathname.includes('/portal-mitra') ||
      search.includes('view=portal-mitra') ||
      search.includes('page=portal-mitra') ||
      hash.includes('portal-mitra') ||
      search.includes('view=daftar') ||
      search.includes('page=pendaftaran') ||
      pathname.includes('/pendaftaran') ||
      pathname.includes('/daftar-online')
    );
  });

  const [unifiedOrderRoom, setUnifiedOrderRoom] = useState<'REGULER' | 'MITRA'>(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      const pathname = window.location.pathname || '';
      const hash = window.location.hash || '';
      const sp = new URLSearchParams(search);
      if (
        sp.get('room')?.toLowerCase() === 'mitra' ||
        pathname.includes('/portal-mitra') ||
        search.includes('view=portal-mitra') ||
        search.includes('page=portal-mitra') ||
        hash.includes('portal-mitra')
      ) {
        return 'MITRA';
      }
    }
    return 'REGULER';
  });

  const [showQrPortalModal, setShowQrPortalModal] = useState<boolean>(false);
  const [copiedStaffRegUrl, setCopiedStaffRegUrl] = useState<boolean>(false);
  const [showStaffRegistration, setShowStaffRegistration] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      const pathname = window.location.pathname || '';
      const hash = window.location.hash || '';
      const sp = new URLSearchParams(search);
      return (
        sp.get('view')?.toLowerCase() === 'registrasi-pegawai' ||
        pathname.includes('/registrasi-pegawai') ||
        hash.includes('registrasi-pegawai')
      );
    }
    return false;
  });

  const [showPublicPortal, setShowPublicPortal] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      const pathname = window.location.pathname || '';
      const sp = new URLSearchParams(search);
      const viewParam = (sp.get('view') || '').toLowerCase();
      if (
        viewParam === 'mobile-staff' ||
        viewParam === 'mobile-lapangan' ||
        viewParam === 'mobile' ||
        pathname.includes('/mobile-staff') ||
        pathname.includes('/mobile-lapangan')
      ) {
        return false;
      }
      return (
        sp.get('tab')?.toLowerCase() === 'pasien' ||
        search.includes('view=daftar') ||
        search.includes('page=pendaftaran') ||
        pathname.includes('/pendaftaran') ||
        pathname.includes('/daftar-online')
      );
    }
    return false;
  });

  const [showMitraPortal, setShowMitraPortal] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      const pathname = window.location.pathname || '';
      const hash = window.location.hash || '';
      const sp = new URLSearchParams(search);
      const viewParam = (sp.get('view') || '').toLowerCase();
      if (
        viewParam === 'mobile-staff' ||
        viewParam === 'mobile-lapangan' ||
        viewParam === 'mobile' ||
        pathname.includes('/mobile-staff') ||
        pathname.includes('/mobile-lapangan')
      ) {
        return false;
      }
      try {
        const isStandalone =
          (typeof window.matchMedia === 'function' &&
            window.matchMedia('(display-mode: standalone)').matches) ||
          (window.navigator as { standalone?: boolean })?.standalone === true;
        if (
          isStandalone &&
          window.localStorage.getItem(PWA_LAUNCH_MODE_STORAGE_KEY) === 'mobile-staff'
        ) {
          return false;
        }
      } catch {}
      return (
        search.includes('view=portal-pelanggan') ||
        pathname.includes('/portal-pelanggan') ||
        hash.includes('portal-pelanggan') ||
        pathname.includes('/portal-mitra') ||
        search.includes('view=portal-mitra') ||
        search.includes('page=portal-mitra') ||
        hash.includes('portal-mitra')
      );
    }
    return false;
  });

  // Super Admin Restricted Medicine Alarm State (Non-Clinic Psikotropik / Antibiotik Sales)
  const [acknowledgedRestrictedTrxIds, setAcknowledgedRestrictedTrxIds] = useState<string[]>(() => {
    try {
      const saved = demoGetItem('latisha_restricted_alarm_ack_ids');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map((id) => String(id).trim()).filter(Boolean);
      }
    } catch {}
    return [];
  });
  const acknowledgedRestrictedTrxIdsRef = React.useRef<string[]>(acknowledgedRestrictedTrxIds);
  useEffect(() => {
    acknowledgedRestrictedTrxIdsRef.current = acknowledgedRestrictedTrxIds;
  }, [acknowledgedRestrictedTrxIds]);

  const [restrictedSaleAlarms, setRestrictedSaleAlarms] = useState<RestrictedSaleAlarm[]>(() => {
    try {
      const savedAck = demoGetItem('latisha_restricted_alarm_ack_ids');
      const ackSet = new Set<string>(
        savedAck ? (JSON.parse(savedAck) as string[]).map((id) => String(id).trim()) : []
      );
      const saved = demoGetItem('latisha_restricted_sale_alarms');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((a: RestrictedSaleAlarm) => a?.trxId && !ackSet.has(String(a.trxId).trim()));
        }
      }
    } catch {}
    return [];
  });
  const [isAlarmAudioMuted, setIsAlarmAudioMuted] = useState<boolean>(false);
  const [inspectTransactionId, setInspectTransactionId] = useState<string | null>(null);
  const handleClearInspectTransaction = useCallback(() => setInspectTransactionId(null), []);
  const alarmChannelRef = React.useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    demoSetItem('latisha_restricted_sale_alarms', JSON.stringify(restrictedSaleAlarms));
  }, [isDemoActive, restrictedSaleAlarms]);

  useEffect(() => {
    demoSetItem('latisha_restricted_alarm_ack_ids', JSON.stringify(acknowledgedRestrictedTrxIds));
  }, [isDemoActive, acknowledgedRestrictedTrxIds]);

  const isRestrictedTrxAcknowledged = (trxId: string): boolean => {
    const normId = String(trxId || '').trim();
    if (!normId) return false;
    if (acknowledgedRestrictedTrxIdsRef.current.includes(normId)) return true;
    try {
      const saved = demoGetItem('latisha_restricted_alarm_ack_ids');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.some((id) => String(id).trim() === normId)) {
          return true;
        }
      }
    } catch {}
    return false;
  };

  const evaluateAndEnqueueRestrictedAlarm = (trx: Transaction) => {
    if (!trx || !trx.id) return;
    const normTrxId = String(trx.id).trim();
    if (trx.status === 'Dibatalkan' || trx.status === 'Diretur') {
      setRestrictedSaleAlarms((prev) => prev.filter((a) => String(a.trxId).trim() !== normTrxId));
      return;
    }
    if (isRestrictedTrxAcknowledged(normTrxId)) return;

    const alarm = buildRestrictedSaleAlarm(trx, medicinesRef.current);
    if (!alarm) return;

    setIsAlarmAudioMuted(false);
    setRestrictedSaleAlarms((prev) => {
      if (isRestrictedTrxAcknowledged(normTrxId)) return prev;
      if (prev.some((a) => String(a.trxId).trim() === String(alarm.trxId).trim())) {
        return prev.map((a) => (String(a.trxId).trim() === String(alarm.trxId).trim() ? alarm : a));
      }
      return [alarm, ...prev];
    });

    try {
      alarmChannelRef.current?.postMessage({ type: 'ALARM_UPSERT', alarm });
    } catch {}
  };

  const handleAcknowledgeRestrictedAlarm = (alarm: RestrictedSaleAlarm, navigateToCheck = false) => {
    const normTrxId = String(alarm.trxId || '').trim();
    stopRestrictedSaleAlarmAudio();

    const nextAckIds = acknowledgedRestrictedTrxIdsRef.current.includes(normTrxId)
      ? acknowledgedRestrictedTrxIdsRef.current
      : [...acknowledgedRestrictedTrxIdsRef.current.slice(-499), normTrxId];
    acknowledgedRestrictedTrxIdsRef.current = nextAckIds;
    setAcknowledgedRestrictedTrxIds(nextAckIds);
    demoSetItem('latisha_restricted_alarm_ack_ids', JSON.stringify(nextAckIds));

    setRestrictedSaleAlarms((prev) => {
      const next = prev.filter(
        (a) => a.id !== alarm.id && String(a.trxId).trim() !== normTrxId
      );
      demoSetItem('latisha_restricted_sale_alarms', JSON.stringify(next));
      return next;
    });

    try {
      alarmChannelRef.current?.postMessage({
        type: 'ALARM_ACK',
        alarmId: alarm.id,
        trxId: normTrxId
      });
    } catch {}

    if (navigateToCheck) {
      addAuditLog(
        'Alarm Pengawasan Obat',
        `APJ / Owner mengecek transaksi #${normTrxId} (Akun ${alarm.cashierName} melakukan penjualan ${alarm.categoryLabel} jalur ${alarm.trxType}).`
      );
      if (!isPhoneDevice()) {
        setIsMobileMode(false);
        setActiveTab('pos-riwayat');
        setInspectTransactionId(normTrxId);
      }
    }
  };

  // Auto-Save to localStorage (per-key dirty-tracked & debounced 350ms so 5000+ patients/medicines never block UI clicks)
  const prevPersistedRefs = React.useRef<Record<string, unknown>>({});
  const pendingPersistMapRef = React.useRef<Map<string, () => string>>(new Map());
  const persistTimerRef = React.useRef<number | null>(null);
  const prevPersistDemoFlagRef = React.useRef<boolean>(isDemoActive);
  const transactionsRef = React.useRef<Transaction[]>(transactions);
  transactionsRef.current = transactions;
  const prescriptionsRef = React.useRef<EPrescription[]>(prescriptions);
  prescriptionsRef.current = prescriptions;
  const rmeRecordsRef = React.useRef<RMERecord[]>(rmeRecords);
  rmeRecordsRef.current = rmeRecords;
  const opnameRecordsRef = React.useRef<StockOpnameRecord[]>(opnameRecords);
  opnameRecordsRef.current = opnameRecords;
  const cashierShiftsRef = React.useRef<CashierShiftSession[]>(cashierShifts);
  cashierShiftsRef.current = cashierShifts;
  const purchaseOrdersRef = React.useRef<PurchaseOrder[]>(purchaseOrders);
  purchaseOrdersRef.current = purchaseOrders;
  const purchaseOrdersMutationEpochRef = React.useRef<number>(0);
  const disposalRecordsRef = React.useRef<ProductDisposalRecord[]>(disposalRecords);
  disposalRecordsRef.current = disposalRecords;
  const disposalRecordsMutationEpochRef = React.useRef<number>(0);
  const purchaseReturnsRef = React.useRef<PurchaseReturnRecord[]>(purchaseReturns);
  purchaseReturnsRef.current = purchaseReturns;
  const purchaseReturnsMutationEpochRef = React.useRef<number>(0);
  const marketingCampaignsRef = React.useRef<MarketingCampaign[]>(marketingCampaigns);
  marketingCampaignsRef.current = marketingCampaigns;
  const marketingCampaignsMutationEpochRef = React.useRef<number>(0);
  const feeLedgerRef = React.useRef<StaffFeeLedgerEntry[]>(feeLedger);
  feeLedgerRef.current = feeLedger;
  const labRecordsRef = React.useRef<LabTestRecord[]>(labRecords);
  labRecordsRef.current = labRecords;
  const stockMutationsRef = React.useRef<StockMutation[]>(stockMutations);
  stockMutationsRef.current = stockMutations;
  const morbidityReportsRef = React.useRef<MedicalMorbidityReportRecord[]>(morbidityReports);
  morbidityReportsRef.current = morbidityReports;
  const suppliersRef = React.useRef<Supplier[]>(suppliers);
  suppliersRef.current = suppliers;
  const mitraListRef = React.useRef<Mitra[]>(mitraList);
  mitraListRef.current = mitraList;
  const branchesRef = React.useRef<Branch[]>(branches);
  branchesRef.current = branches;
  const transfersRef = React.useRef<StockTransfer[]>(transfers);
  transfersRef.current = transfers;
  const purchaseInvoicesRef = React.useRef<PurchaseInvoice[]>(purchaseInvoices);
  purchaseInvoicesRef.current = purchaseInvoices;
  const purchaseInvoicesMutationEpochRef = React.useRef<number>(0);
  const transactionsMutationEpochRef = React.useRef<number>(0);
  const salesDiscountsRef = React.useRef<SalesDiscount[]>(salesDiscounts);
  salesDiscountsRef.current = salesDiscounts;
  const promoAdsRef = React.useRef<PromoAd[]>(promoAds);
  promoAdsRef.current = promoAds;
  const mitraOrdersRef = React.useRef<MitraOrder[]>(mitraOrders);
  mitraOrdersRef.current = mitraOrders;
  const transactionsAuthoritativeRef = React.useRef<boolean>(false);
  const syncPendingMitraOrdersRef = React.useRef<
    ((sourceMeds: Medicine[], targetMedIds?: Set<string>, sourceLabel?: string) => number) | null
  >(null);

  const tabInstanceIdRef = React.useRef<string>(
    `TAB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const globalSyncChannelRef = React.useRef<BroadcastChannel | null>(null);
  const notifyCrossTabStateSync = useCallback((baseKey: string) => {
    try {
      globalSyncChannelRef.current?.postMessage({
        senderId: tabInstanceIdRef.current,
        key: baseKey
      });
    } catch {}
  }, []);

  const persistMedicinesNow = useCallback((nextList: Medicine[]) => {
    medicinesRef.current = nextList;
    prevPersistedRefs.current['latisha_medicines'] = nextList;
    pendingPersistMapRef.current.delete('latisha_medicines');
    try {
      demoSetItem('latisha_medicines', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_medicines');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_medicines:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistTransactionsNow = useCallback((nextList: Transaction[]) => {
    transactionsRef.current = nextList;
    prevPersistedRefs.current['latisha_transactions'] = nextList;
    pendingPersistMapRef.current.delete('latisha_transactions');
    try {
      demoSetItem('latisha_transactions', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_transactions');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_transactions:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistPrescriptionsNow = useCallback((nextList: EPrescription[]) => {
    prescriptionsRef.current = nextList;
    prevPersistedRefs.current['latisha_prescriptions'] = nextList;
    pendingPersistMapRef.current.delete('latisha_prescriptions');
    try {
      demoSetItem('latisha_prescriptions', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_prescriptions');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_prescriptions:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistRmeNow = useCallback((nextList: RMERecord[]) => {
    const deletedSet = getDeletedIdsSet('rme_records');
    const cleanList = (nextList || []).filter((r) => {
      const cid = String(r?.id || '').trim();
      if (!cid) return false;
      if (deletedSet.has(cid)) return false;
      if (!isDemoMode() && isDemoRmeId(cid)) return false;
      return true;
    });
    rmeRecordsRef.current = cleanList;
    prevPersistedRefs.current['latisha_rme_records'] = cleanList;
    pendingPersistMapRef.current.delete('latisha_rme_records');
    try {
      demoSetItem('latisha_rme_records', JSON.stringify(cleanList));
      notifyCrossTabStateSync('latisha_rme_records');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_rme_records:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistOpnameNow = useCallback((nextList: StockOpnameRecord[]) => {
    opnameRecordsRef.current = nextList;
    prevPersistedRefs.current['latisha_stock_opname_records'] = nextList;
    pendingPersistMapRef.current.delete('latisha_stock_opname_records');
    try {
      demoSetItem('latisha_stock_opname_records', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_stock_opname_records');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_stock_opname_records:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistCashierShiftsNow = useCallback((nextList: CashierShiftSession[]) => {
    cashierShiftsRef.current = nextList;
    prevPersistedRefs.current['latisha_cashier_shifts'] = nextList;
    pendingPersistMapRef.current.delete('latisha_cashier_shifts');
    try {
      demoSetItem('latisha_cashier_shifts', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_cashier_shifts');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_cashier_shifts:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistPurchaseOrdersNow = useCallback((nextList: PurchaseOrder[]) => {
    purchaseOrdersRef.current = nextList;
    prevPersistedRefs.current['latisha_purchase_orders'] = nextList;
    pendingPersistMapRef.current.delete('latisha_purchase_orders');
    try {
      demoSetItem('latisha_purchase_orders', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_purchase_orders');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_purchase_orders:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistDisposalRecordsNow = useCallback((nextList: ProductDisposalRecord[]) => {
    disposalRecordsRef.current = nextList;
    prevPersistedRefs.current['latisha_product_disposal_history'] = nextList;
    pendingPersistMapRef.current.delete('latisha_product_disposal_history');
    try {
      demoSetItem('latisha_product_disposal_history', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_product_disposal_history');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_product_disposal_history:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistPurchaseReturnsNow = useCallback((nextList: PurchaseReturnRecord[]) => {
    purchaseReturnsRef.current = nextList;
    prevPersistedRefs.current['latisha_purchase_returns'] = nextList;
    pendingPersistMapRef.current.delete('latisha_purchase_returns');
    try {
      demoSetItem('latisha_purchase_returns', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_purchase_returns');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_purchase_returns:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistMarketingCampaignsNow = useCallback((nextList: MarketingCampaign[]) => {
    marketingCampaignsRef.current = nextList;
    prevPersistedRefs.current['latisha_marketing_campaigns'] = nextList;
    pendingPersistMapRef.current.delete('latisha_marketing_campaigns');
    try {
      demoSetItem('latisha_marketing_campaigns', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_marketing_campaigns');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_marketing_campaigns:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistFeeLedgerNow = useCallback((nextList: StaffFeeLedgerEntry[]) => {
    feeLedgerRef.current = nextList;
    prevPersistedRefs.current['latisha_fee_ledger'] = nextList;
    pendingPersistMapRef.current.delete('latisha_fee_ledger');
    saveLocalFeeLedger(nextList);
    notifyCrossTabStateSync('latisha_fee_ledger');
  }, [notifyCrossTabStateSync]);

  const persistLabRecordsNow = useCallback((nextList: LabTestRecord[]) => {
    labRecordsRef.current = nextList;
    prevPersistedRefs.current['latisha_lab_records'] = nextList;
    pendingPersistMapRef.current.delete('latisha_lab_records');
    try {
      demoSetItem('latisha_lab_records', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_lab_records');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_lab_records:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistStockMutationsNow = useCallback((nextList: StockMutation[]) => {
    stockMutationsRef.current = nextList;
    prevPersistedRefs.current['latisha_stock_mutations'] = nextList;
    pendingPersistMapRef.current.delete('latisha_stock_mutations');
    try {
      demoSetItem('latisha_stock_mutations', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_stock_mutations');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_stock_mutations:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistMorbidityReportsNow = useCallback((nextList: MedicalMorbidityReportRecord[]) => {
    morbidityReportsRef.current = nextList;
    prevPersistedRefs.current['latisha_morbidity_reports'] = nextList;
    pendingPersistMapRef.current.delete('latisha_morbidity_reports');
    try {
      demoSetItem('latisha_morbidity_reports', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_morbidity_reports');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_morbidity_reports:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistSuppliersNow = useCallback((nextList: Supplier[]) => {
    suppliersRef.current = nextList;
    prevPersistedRefs.current['latisha_suppliers'] = nextList;
    pendingPersistMapRef.current.delete('latisha_suppliers');
    try {
      demoSetItem('latisha_suppliers', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_suppliers');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_suppliers:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistMitraListNow = useCallback((nextList: Mitra[]) => {
    mitraListRef.current = nextList;
    prevPersistedRefs.current['latisha_mitra'] = nextList;
    pendingPersistMapRef.current.delete('latisha_mitra');
    try {
      demoSetItem('latisha_mitra', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_mitra');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_mitra:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistPurchaseInvoicesNow = useCallback((nextList: PurchaseInvoice[]) => {
    purchaseInvoicesRef.current = nextList;
    prevPersistedRefs.current['latisha_purchase_invoices'] = nextList;
    pendingPersistMapRef.current.delete('latisha_purchase_invoices');
    try {
      demoSetItem('latisha_purchase_invoices', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_purchase_invoices');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_purchase_invoices:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistMitraOrdersNow = useCallback((nextList: MitraOrder[]) => {
    mitraOrdersRef.current = nextList;
    prevPersistedRefs.current['latisha_mitra_orders'] = nextList;
    pendingPersistMapRef.current.delete('latisha_mitra_orders');
    try {
      demoSetItem('latisha_mitra_orders', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_mitra_orders');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_mitra_orders:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistTransfersNow = useCallback((nextList: StockTransfer[]) => {
    transfersRef.current = nextList;
    prevPersistedRefs.current['latisha_transfers'] = nextList;
    pendingPersistMapRef.current.delete('latisha_transfers');
    try {
      demoSetItem('latisha_transfers', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_transfers');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_transfers:', err);
    }
  }, [notifyCrossTabStateSync]);

  const persistBranchesNow = useCallback((nextList: Branch[]) => {
    branchesRef.current = nextList;
    prevPersistedRefs.current['latisha_branches'] = nextList;
    pendingPersistMapRef.current.delete('latisha_branches');
    try {
      demoSetItem('latisha_branches', JSON.stringify(nextList));
      notifyCrossTabStateSync('latisha_branches');
    } catch (err) {
      console.warn('Immediate persist failed for latisha_branches:', err);
    }
  }, [notifyCrossTabStateSync]);

  const pruneFeeLedgerWithTransactions = useCallback(
    (txList: Transaction[], isAuthoritative: boolean) => {
      const deletedTrxSet = getDeletedIdsSet('transactions');
      const deletedFeeSet = getDeletedIdsSet('fee_ledger');
      const pendingSyncTrxSet = getPendingSyncIdsSet('transactions');
      const validTrxIds = new Set(
        (txList || [])
          .filter((t) => t?.id && !deletedTrxSet.has(String(t.id).trim()))
          .map((t) => String(t.id).trim())
      );

      const removedEntries: StaffFeeLedgerEntry[] = [];
      const currentLedger = feeLedgerRef.current || [];
      const nextLedger = currentLedger.filter((entry) => {
        if (!entry?.id) return false;
        const cleanId = String(entry.id).trim();
        const cleanTrxId = String(entry.transaction_id || '').trim();
        if (deletedFeeSet.has(cleanId) || (cleanTrxId && deletedTrxSet.has(cleanTrxId))) {
          removedEntries.push(entry);
          return false;
        }
        if (
          isAuthoritative &&
          (!cleanTrxId || (!validTrxIds.has(cleanTrxId) && !pendingSyncTrxSet.has(cleanTrxId)))
        ) {
          removedEntries.push(entry);
          return false;
        }
        return true;
      });

      if (removedEntries.length > 0) {
        setFeeLedger(nextLedger);
        persistFeeLedgerNow(nextLedger);
        const orphanIds = removedEntries.map((e) => String(e.id).trim()).filter(Boolean);
        const orphanTrxIds = Array.from(
          new Set(removedEntries.map((e) => String(e.transaction_id || '').trim()).filter(Boolean))
        );
        if (orphanIds.length > 0) {
          markIdsDeleted('fee_ledger', orphanIds);
        }
        if (orphanTrxIds.length > 0) {
          addPendingDeleteFeeLedgerTrxIds(orphanTrxIds);
        }
        if (!isDemoActive && !isDemoMode()) {
          if (orphanTrxIds.length > 0) {
            deleteFeeLedgerByTransactionsInSupabase(orphanTrxIds)
              .then((res) => {
                if (res.success) {
                  confirmFeeLedgerTrxDeletes(orphanTrxIds);
                  confirmCloudDeletes('fee_ledger', orphanIds);
                } else if (res.needsTableSetup) {
                  setFeeLedgerNeedsTableSetup(true);
                }
              })
              .catch(() => {});
          } else if (orphanIds.length > 0) {
            deleteFeeLedgerByIdsInSupabase(orphanIds)
              .then((res) => {
                if (res.success) confirmCloudDeletes('fee_ledger', orphanIds);
                else if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
              })
              .catch(() => {});
          }
        }
      }
    },
    [isDemoActive, persistFeeLedgerNow]
  );

  useEffect(() => {
    const demoModeSwitched = prevPersistDemoFlagRef.current !== isDemoActive;
    if (demoModeSwitched) {
      prevPersistDemoFlagRef.current = isDemoActive;
      prevPersistedRefs.current = {};
    }

    const supaCfg = getSupabaseConfig();
    const hasSupabase = Boolean(supaCfg.url && supaCfg.key) && !isDemoActive;

    const entries: Array<[string, unknown, () => string]> = [
      ['latisha_medicines', medicines, () => JSON.stringify(medicines)],
      [
        'latisha_patients',
        patients,
        () => JSON.stringify(patients)
      ],
      ['latisha_queue', queue, () => JSON.stringify(queue)],
      ['latisha_online_registrations', onlineRegistrations, () => JSON.stringify(onlineRegistrations)],
      ['latisha_rme_records', rmeRecords, () => JSON.stringify(rmeRecords)],
      ['latisha_prescriptions', prescriptions, () => JSON.stringify(prescriptions)],
      ['latisha_transactions', transactions, () => JSON.stringify(transactions)],
      ['latisha_purchase_invoices', purchaseInvoices, () => JSON.stringify(purchaseInvoices)],
      ['latisha_purchase_orders', purchaseOrders, () => JSON.stringify(purchaseOrders)],
      ['latisha_stock_mutations', stockMutations, () => JSON.stringify(stockMutations)],
      ['latisha_transfers', transfers, () => JSON.stringify(transfers)],
      ['latisha_audit_logs', auditLogs, () => JSON.stringify(auditLogs.slice(0, 300))],
      ['latisha_branches', branches, () => JSON.stringify(branches)],
      ['latisha_fee_config', feeConfig, () => JSON.stringify(feeConfig)],
      ['latisha_fee_ledger', feeLedger, () => JSON.stringify(feeLedger)],
      ['latisha_mitra', mitraList, () => JSON.stringify(mitraList)],
      ['latisha_suppliers', suppliers, () => JSON.stringify(suppliers)],
      ['latisha_purchase_returns', purchaseReturns, () => JSON.stringify(purchaseReturns)],
      ['latisha_product_disposal_history', disposalRecords, () => JSON.stringify(disposalRecords)],
      ['latisha_lab_records', labRecords, () => JSON.stringify(labRecords)],
      ['latisha_stock_opname_records', opnameRecords, () => JSON.stringify(opnameRecords)],
      ['latisha_staff', staffList, () => JSON.stringify(staffList)],
      ['latisha_schedules', schedules, () => JSON.stringify(schedules)],
      ['latisha_morbidity_reports', morbidityReports, () => JSON.stringify(morbidityReports)],
      ['latisha_role_permissions', rolePermissions, () => JSON.stringify(rolePermissions)],
      ['latisha_cashier_shifts', cashierShifts, () => JSON.stringify(cashierShifts)],
      ['latisha_icd10_list', icd10List, () => JSON.stringify(icd10List)],
      ['latisha_mitra_orders', mitraOrders, () => JSON.stringify(mitraOrders)],
      ['latisha_sales_discounts', salesDiscounts, () => JSON.stringify(salesDiscounts)],
      ['latisha_promo_ads', promoAds, () => JSON.stringify(promoAds)],
      ['latisha_marketing_campaigns', marketingCampaigns, () => JSON.stringify(marketingCampaigns)],
      ['latisha_active_staff_id', activeStaffId, () => activeStaffId],
      ['latisha_active_role', activeRole, () => activeRole],
      ['latisha_user_name', userName, () => userName]
    ];

    let queuedAny = false;
    for (const [key, val, serialize] of entries) {
      if (!Object.is(prevPersistedRefs.current[key], val)) {
        prevPersistedRefs.current[key] = val;
        pendingPersistMapRef.current.set(key, serialize);
        queuedAny = true;
      }
    }

    if (!queuedAny) return;

    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }

    persistTimerRef.current = window.setTimeout(() => {
      const flushChunk = () => {
        persistTimerRef.current = null;
        let processed = 0;
        while (pendingPersistMapRef.current.size > 0 && processed < 2) {
          const nextIter = pendingPersistMapRef.current.entries().next();
          if (nextIter.done) break;
          const [key, serialize] = nextIter.value;
          pendingPersistMapRef.current.delete(key);
          try {
            demoSetItem(key, serialize());
            notifyCrossTabStateSync(key);
          } catch (err) {
            console.warn(`Local cache write skipped for ${key}:`, err);
          }
          processed++;
        }
        if (pendingPersistMapRef.current.size > 0) {
          persistTimerRef.current = window.setTimeout(flushChunk, 16);
        }
      };
      flushChunk();
    }, 350);
  }, [
    isDemoActive,
    medicines,
    patients,
    queue,
    onlineRegistrations,
    rmeRecords,
    labRecords,
    prescriptions,
    transactions,
    purchaseInvoices,
    purchaseOrders,
    stockMutations,
    transfers,
    auditLogs,
    branches,
    feeConfig,
    feeLedger,
    mitraList,
    suppliers,
    purchaseReturns,
    disposalRecords,
    opnameRecords,
    staffList,
    schedules,
    morbidityReports,
    rolePermissions,
    cashierShifts,
    icd10List,
    mitraOrders,
    salesDiscounts,
    promoAds,
    marketingCampaigns,
    activeStaffId,
    activeRole,
    userName
  ]);

  useEffect(() => {
    const flushPendingStorage = () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      const pending = Array.from(pendingPersistMapRef.current.entries());
      pendingPersistMapRef.current.clear();
      for (const [key, serialize] of pending) {
        try {
          demoSetItem(key, serialize());
        } catch {}
      }
    };
    window.addEventListener('beforeunload', flushPendingStorage);
    window.addEventListener('pagehide', flushPendingStorage);
    return () => {
      window.removeEventListener('beforeunload', flushPendingStorage);
      window.removeEventListener('pagehide', flushPendingStorage);
      flushPendingStorage();
    };
  }, []);

  // Cross-tab BroadcastChannel sync for Portal Order Mandiri Mitra (isolated channel in Demo Mode)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_orders_channel'));
    bc.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'ORDER_UPSERT' && msg.order) {
        setMitraOrders((prev) => {
          const exists = prev.find((o) => o.id === msg.order.id);
          const mergedOrd = exists ? mergeSingleMitraOrder(exists, msg.order) : msg.order;
          const next = exists
            ? prev.map((o) => (o.id === msg.order.id ? mergedOrd : o))
            : [mergedOrd, ...prev];
          persistMitraOrdersNow(next);
          return next;
        });
      } else if (msg.type === 'ORDER_DELETE' && msg.id) {
        setMitraOrders((prev) => {
          const next = prev.filter((o) => o.id !== msg.id);
          persistMitraOrdersNow(next);
          return next;
        });
      }
    };

    const bcMitra = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_channel'));
    bcMitra.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if ((msg.type === 'MITRA_ADD' || msg.type === 'MITRA_UPDATE') && msg.mitra) {
        const incoming: Mitra = msg.mitra;
        if (incoming.id && incoming.licenseFileUrl) {
          cacheMitraLicenseFile(incoming.id, {
            dataUrl: incoming.licenseFileUrl,
            fileName: incoming.licenseFileName || 'izin-fasilitas',
            fileType: incoming.licenseFileType || '',
            uploadedAt: incoming.licenseUploadedAt || new Date().toISOString()
          });
        }
        setMitraList((prev) => {
          const existing = prev.find((m) => m.id === incoming.id);
          const cached = getCachedMitraLicenseFile(incoming.id);
          const merged: Mitra = {
            ...existing,
            ...incoming,
            licenseFileUrl: incoming.licenseFileUrl || existing?.licenseFileUrl || cached?.dataUrl,
            licenseFileName: incoming.licenseFileName || existing?.licenseFileName || cached?.fileName,
            licenseFileType: incoming.licenseFileType || existing?.licenseFileType || cached?.fileType,
            licenseUploadedAt: incoming.licenseUploadedAt || existing?.licenseUploadedAt || cached?.uploadedAt
          };
          const next = existing
            ? prev.map((m) => (m.id === incoming.id ? merged : m))
            : [merged, ...prev];
          persistMitraListNow(next);
          return next;
        });
      } else if (msg.type === 'MITRA_DELETE' && msg.id) {
        const cleanDelId = String(msg.id).trim();
        markIdsDeleted('mitra', [cleanDelId]);
        setMitraList((prev) => {
          const next = prev.filter((m) => m.id !== cleanDelId);
          persistMitraListNow(next);
          return next;
        });
      }
    };

    const bcAlarm = new BroadcastChannel(getDemoBroadcastChannelName('latisha_restricted_alarm_channel'));
    alarmChannelRef.current = bcAlarm;
    bcAlarm.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'ALARM_UPSERT' && msg.alarm) {
        const incoming: RestrictedSaleAlarm = msg.alarm;
        const normIncomingId = String(incoming.trxId || '').trim();
        if (isRestrictedTrxAcknowledged(normIncomingId)) return;
        setIsAlarmAudioMuted(false);
        setRestrictedSaleAlarms((prev) => {
          if (isRestrictedTrxAcknowledged(normIncomingId)) return prev;
          if (prev.some((a) => String(a.trxId).trim() === normIncomingId)) {
            return prev.map((a) => (String(a.trxId).trim() === normIncomingId ? incoming : a));
          }
          return [incoming, ...prev];
        });
      } else if (msg.type === 'ALARM_ACK' && msg.trxId) {
        const normAckId = String(msg.trxId).trim();
        stopRestrictedSaleAlarmAudio();
        const nextAckIds = acknowledgedRestrictedTrxIdsRef.current.includes(normAckId)
          ? acknowledgedRestrictedTrxIdsRef.current
          : [...acknowledgedRestrictedTrxIdsRef.current.slice(-499), normAckId];
        acknowledgedRestrictedTrxIdsRef.current = nextAckIds;
        setAcknowledgedRestrictedTrxIds(nextAckIds);
        setRestrictedSaleAlarms((prev) =>
          prev.filter((a) => a.id !== msg.alarmId && String(a.trxId).trim() !== normAckId)
        );
      }
    };

    const ackStorageKey = getScopedStorageKey('latisha_restricted_alarm_ack_ids');
    const alarmsStorageKey = getScopedStorageKey('latisha_restricted_sale_alarms');
    const portalActivityStorageKey = getScopedStorageKey(PORTAL_ACTIVITY_STORAGE_KEY);

    const bcPortalActivity = new BroadcastChannel(
      getDemoBroadcastChannelName(PORTAL_ACTIVITY_CHANNEL_NAME)
    );
    bcPortalActivity.onmessage = (event) => {
      const msg = event.data;
      if (msg?.type === 'PORTAL_ACTIVITY_ADD' && msg.event) {
        const incomingEvent: PortalActivityEvent = msg.event;
        setPortalActivityLogs((prev) => {
          if (prev.some((item) => item.id === incomingEvent.id)) return prev;
          return [incomingEvent, ...prev].slice(0, 1500);
        });
      }
    };

    const applyCrossTabStorageKey = (baseKey: string, rawValue: string | null) => {
      if (!rawValue) return;
      try {
        const parsed = JSON.parse(rawValue);
        const markSynced = (val: unknown) => {
          prevPersistedRefs.current[baseKey] = val;
          pendingPersistMapRef.current.delete(baseKey);
        };
        switch (baseKey) {
          case 'latisha_medicines':
            if (Array.isArray(parsed)) {
              medicinesRef.current = parsed;
              markSynced(parsed);
              setMedicines(parsed);
            }
            break;
          case 'latisha_patients':
            if (Array.isArray(parsed)) {
              markSynced(parsed);
              setPatients(parsed);
            }
            break;
          case 'latisha_queue':
            if (Array.isArray(parsed)) {
              markSynced(parsed);
              setQueue(parsed);
            }
            break;
          case 'latisha_online_registrations':
            if (Array.isArray(parsed)) {
              markSynced(parsed);
              setOnlineRegistrations(parsed);
            }
            break;
          case 'latisha_rme_records':
            if (Array.isArray(parsed)) {
              const deletedRmeSet = getDeletedIdsSet('rme_records');
              const cleanRme = parsed.filter((r: RMERecord) => {
                const cid = String(r?.id || '').trim();
                if (!cid || deletedRmeSet.has(cid)) return false;
                if (!isDemoMode() && isDemoRmeId(cid)) return false;
                return true;
              });
              rmeRecordsRef.current = cleanRme;
              markSynced(cleanRme);
              setRmeRecords(cleanRme);
            }
            break;
          case 'latisha_lab_records':
            if (Array.isArray(parsed)) {
              labRecordsRef.current = parsed;
              markSynced(parsed);
              setLabRecords(parsed);
            }
            break;
          case 'latisha_prescriptions':
            if (Array.isArray(parsed)) {
              prescriptionsRef.current = parsed;
              markSynced(parsed);
              setPrescriptions(parsed);
            }
            break;
          case 'latisha_transactions':
            if (Array.isArray(parsed)) {
              transactionsRef.current = parsed;
              markSynced(parsed);
              setTransactions(parsed);
            }
            break;
          case 'latisha_purchase_invoices':
            if (Array.isArray(parsed)) {
              purchaseInvoicesRef.current = parsed;
              markSynced(parsed);
              setPurchaseInvoices(parsed);
            }
            break;
          case 'latisha_purchase_orders':
            if (Array.isArray(parsed)) {
              purchaseOrdersRef.current = parsed;
              markSynced(parsed);
              setPurchaseOrders(parsed);
            }
            break;
          case 'latisha_stock_mutations':
            if (Array.isArray(parsed)) {
              stockMutationsRef.current = parsed;
              markSynced(parsed);
              setStockMutations(parsed);
            }
            break;
          case 'latisha_transfers':
            if (Array.isArray(parsed)) {
              transfersRef.current = parsed;
              markSynced(parsed);
              setTransfers(parsed);
            }
            break;
          case 'latisha_branches':
            if (Array.isArray(parsed) && parsed.length > 0) {
              branchesRef.current = parsed;
              markSynced(parsed);
              setBranches(parsed);
              setCurrentBranch((curr) => parsed.find((b: Branch) => b.id === curr.id) || parsed[0] || curr);
            }
            break;
          case 'latisha_fee_config':
            if (parsed && typeof parsed === 'object') {
              markSynced(parsed);
              setFeeConfig(parsed);
            }
            break;
          case 'latisha_fee_ledger':
            if (Array.isArray(parsed)) {
              feeLedgerRef.current = parsed;
              markSynced(parsed);
              setFeeLedger(parsed);
            }
            break;
          case 'latisha_mitra':
            if (Array.isArray(parsed)) {
              mitraListRef.current = parsed;
              markSynced(parsed);
              setMitraList(parsed);
            }
            break;
          case 'latisha_suppliers':
            if (Array.isArray(parsed)) {
              suppliersRef.current = parsed;
              markSynced(parsed);
              setSuppliers(parsed);
            }
            break;
          case 'latisha_purchase_returns':
            if (Array.isArray(parsed)) {
              purchaseReturnsRef.current = parsed;
              markSynced(parsed);
              setPurchaseReturns(parsed);
            }
            break;
          case 'latisha_product_disposal_history':
            if (Array.isArray(parsed)) {
              disposalRecordsRef.current = parsed;
              markSynced(parsed);
              setDisposalRecords(parsed);
            }
            break;
          case 'latisha_stock_opname_records':
            if (Array.isArray(parsed)) {
              const deletedOpnSet = getDeletedIdsSet('opname_records');
              const cleanIncoming = parsed.filter(
                (r: StockOpnameRecord) => r?.id && !deletedOpnSet.has(String(r.id).trim())
              );
              const mergedOpn = mergeOpnameRecordsMonotonic(opnameRecordsRef.current, cleanIncoming);
              opnameRecordsRef.current = mergedOpn;
              markSynced(mergedOpn);
              setOpnameRecords(mergedOpn);
            }
            break;
          case 'latisha_schedules':
            if (Array.isArray(parsed)) {
              schedulesRef.current = parsed;
              markSynced(parsed);
              setSchedules(parsed);
            }
            break;
          case 'latisha_morbidity_reports':
            if (Array.isArray(parsed)) {
              morbidityReportsRef.current = parsed;
              markSynced(parsed);
              setMorbidityReports(parsed);
            }
            break;
          case 'latisha_cashier_shifts':
            if (Array.isArray(parsed)) {
              cashierShiftsRef.current = parsed;
              markSynced(parsed);
              setCashierShifts(parsed);
            }
            break;
          case 'latisha_icd10_list':
            if (Array.isArray(parsed)) {
              markSynced(parsed);
              setIcd10List(parsed);
            }
            break;
          case 'latisha_mitra_orders':
            if (Array.isArray(parsed)) {
              mitraOrdersRef.current = parsed;
              markSynced(parsed);
              setMitraOrders(parsed);
            }
            break;
          case 'latisha_sales_discounts':
            if (Array.isArray(parsed)) {
              salesDiscountsRef.current = parsed;
              markSynced(parsed);
              setSalesDiscounts(parsed);
            }
            break;
          case 'latisha_promo_ads':
            if (Array.isArray(parsed)) {
              promoAdsRef.current = parsed;
              markSynced(parsed);
              setPromoAds(parsed);
            }
            break;
          case 'latisha_marketing_campaigns':
            if (Array.isArray(parsed)) {
              marketingCampaignsRef.current = parsed;
              markSynced(parsed);
              setMarketingCampaigns(parsed);
            }
            break;
          case 'latisha_consignment_receipts_v1':
            if (Array.isArray(parsed)) {
              consignmentReceiptsRef.current = parsed;
              setConsignmentReceipts(parsed);
            }
            break;
          case 'latisha_consignment_sales_ledger_v1':
            if (Array.isArray(parsed)) {
              consignmentSalesLedgerRef.current = parsed;
              setConsignmentSalesLedger(parsed);
            }
            break;
          case 'latisha_consignment_settlements_v1':
            if (Array.isArray(parsed)) {
              consignmentSettlementsRef.current = parsed;
              setConsignmentSettlements(parsed);
            }
            break;
          case 'latisha_consignment_returns_v1':
            if (Array.isArray(parsed)) {
              consignmentReturnsRef.current = parsed;
              setConsignmentReturns(parsed);
            }
            break;
          default:
            break;
        }
      } catch {}
    };

    const syncedBaseKeys = [
      'latisha_medicines',
      'latisha_patients',
      'latisha_queue',
      'latisha_online_registrations',
      'latisha_rme_records',
      'latisha_lab_records',
      'latisha_prescriptions',
      'latisha_transactions',
      'latisha_purchase_invoices',
      'latisha_purchase_orders',
      'latisha_stock_mutations',
      'latisha_transfers',
      'latisha_branches',
      'latisha_fee_config',
      'latisha_fee_ledger',
      'latisha_mitra',
      'latisha_suppliers',
      'latisha_purchase_returns',
      'latisha_product_disposal_history',
      'latisha_stock_opname_records',
      'latisha_schedules',
      'latisha_morbidity_reports',
      'latisha_cashier_shifts',
      'latisha_icd10_list',
      'latisha_mitra_orders',
      'latisha_sales_discounts',
      'latisha_promo_ads',
      'latisha_marketing_campaigns',
      'latisha_consignment_receipts_v1',
      'latisha_consignment_sales_ledger_v1',
      'latisha_consignment_settlements_v1',
      'latisha_consignment_returns_v1'
    ];
    const scopedToBaseKeyMap = new Map<string, string>(
      syncedBaseKeys.map((baseKey) => [getScopedStorageKey(baseKey), baseKey])
    );

    const bcGlobalState = new BroadcastChannel(
      getDemoBroadcastChannelName('latisha_global_state_sync_v1')
    );
    globalSyncChannelRef.current = bcGlobalState;
    bcGlobalState.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.senderId === tabInstanceIdRef.current || !msg.key) return;
      const raw = demoGetItem(String(msg.key));
      applyCrossTabStorageKey(String(msg.key), raw);
    };

    const handleAlarmStorageSync = (ev: StorageEvent) => {
      if (!ev.key) return;
      const mappedBaseKey = scopedToBaseKeyMap.get(ev.key);
      if (mappedBaseKey && ev.newValue) {
        applyCrossTabStorageKey(mappedBaseKey, ev.newValue);
        return;
      }
      if (ev.key === ackStorageKey && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (Array.isArray(parsed)) {
            const cleanAck = parsed.map((id) => String(id).trim()).filter(Boolean);
            acknowledgedRestrictedTrxIdsRef.current = cleanAck;
            setAcknowledgedRestrictedTrxIds(cleanAck);
            const ackSet = new Set(cleanAck);
            setRestrictedSaleAlarms((prev) => {
              const filtered = prev.filter((a) => !ackSet.has(String(a.trxId).trim()));
              if (filtered.length === 0) stopRestrictedSaleAlarmAudio();
              return filtered;
            });
          }
        } catch {}
      } else if (ev.key === alarmsStorageKey && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (Array.isArray(parsed)) {
            const ackSet = new Set(acknowledgedRestrictedTrxIdsRef.current);
            const filtered = parsed.filter(
              (a: RestrictedSaleAlarm) => a?.trxId && !ackSet.has(String(a.trxId).trim())
            );
            setRestrictedSaleAlarms(filtered);
            if (filtered.length === 0) stopRestrictedSaleAlarmAudio();
          }
        } catch {}
      } else if (ev.key === portalActivityStorageKey && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (Array.isArray(parsed)) {
            setPortalActivityLogs(parsed);
          }
        } catch {}
      }
    };
    window.addEventListener('storage', handleAlarmStorageSync);

    return () => {
      bc.close();
      bcMitra.close();
      bcAlarm.close();
      bcPortalActivity.close();
      bcGlobalState.close();
      globalSyncChannelRef.current = null;
      alarmChannelRef.current = null;
      window.removeEventListener('storage', handleAlarmStorageSync);
    };
  }, [isDemoActive]);

  // APJ / Owner Audio Alarm Loop (runs in ALL app modes when logged in as APJ / Owner and an alarm is active)
  const isSuperAdminLoggedIn = isLoggedIn && isOwnerAdminRole(activeRole);
  const activeRestrictedSaleAlarms = useMemo(
    () =>
      restrictedSaleAlarms.filter(
        (a) => a?.trxId && !acknowledgedRestrictedTrxIds.includes(String(a.trxId).trim())
      ),
    [restrictedSaleAlarms, acknowledgedRestrictedTrxIds]
  );
  const latestRestrictedAlarm = activeRestrictedSaleAlarms[0] || null;
  const shouldSoundSuperAdminAlarm =
    isSuperAdminLoggedIn && Boolean(latestRestrictedAlarm) && !isAlarmAudioMuted;

  useEffect(() => {
    if (!shouldSoundSuperAdminAlarm || !latestRestrictedAlarm) {
      stopRestrictedSaleAlarmAudio();
      return;
    }

    let effectCancelled = false;
    const targetTrxId = String(latestRestrictedAlarm.trxId).trim();
    const spokenText = `Peringatan! Akun ${latestRestrictedAlarm.cashierName} melakukan penjualan ${latestRestrictedAlarm.categoryLabel} di luar jalur pasien klinik.`;

    const triggerSound = () => {
      if (effectCancelled || acknowledgedRestrictedTrxIdsRef.current.includes(targetTrxId)) {
        stopRestrictedSaleAlarmAudio();
        return;
      }
      playRestrictedSaleAlarmAudio(spokenText).catch(() => {});
    };

    triggerSound();
    const repeatInterval = window.setInterval(triggerSound, 15000);

    const handleUserUnlock = (ev: Event) => {
      const targetEl = ev.target as HTMLElement | null;
      // Jangan putar ulang suara jika interaksi berasal dari tombol banner alarm (mis. "Silahkan Cek")
      if (targetEl && targetEl.closest('[data-restricted-alarm-banner="true"]')) {
        return;
      }
      triggerSound();
    };
    window.addEventListener('pointerdown', handleUserUnlock, { once: true });
    window.addEventListener('keydown', handleUserUnlock, { once: true });

    return () => {
      effectCancelled = true;
      window.clearInterval(repeatInterval);
      window.removeEventListener('pointerdown', handleUserUnlock);
      window.removeEventListener('keydown', handleUserUnlock);
      stopRestrictedSaleAlarmAudio();
    };
  }, [
    shouldSoundSuperAdminAlarm,
    latestRestrictedAlarm?.id,
    latestRestrictedAlarm?.trxId,
    latestRestrictedAlarm?.cashierName,
    latestRestrictedAlarm?.categoryLabel
  ]);

  // Jadwal Backup Otomatis Harian (JSON ke folder 'Backups' pada Browser Storage saat APJ / Owner login pertama kali)
  const [autoBackupToast, setAutoBackupToast] = useState<{
    type: 'success' | 'error';
    file?: StoredBackupFileMeta;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isSuperAdminLoggedIn) return;
    let cancelled = false;
    let dismissTimer: number | null = null;

    const startTimer = window.setTimeout(() => {
      runAutoDailyBackupIfNeeded({
        triggeredBy: userName || 'APJ / Owner'
      }).then((res) => {
        if (cancelled || !res.executed) return;
        if (res.success && res.file) {
          addAuditLog(
            'Auto Backup Harian',
            `Backup otomatis harian berhasil disimpan ke folder browser storage "${BACKUPS_FOLDER_NAME}/${res.file.fileName}" (${formatBackupBytes(res.file.sizeBytes)}, ${res.file.summary.tableCount} tabel).`
          );
          setAutoBackupToast({
            type: 'success',
            file: res.file,
            message: `Backup otomatis harian disimpan ke folder "${BACKUPS_FOLDER_NAME}/${res.file.fileName}" (${formatBackupBytes(res.file.sizeBytes)}).`
          });
          dismissTimer = window.setTimeout(() => {
            setAutoBackupToast(null);
          }, 12000);
        } else if (!res.success) {
          addAuditLog(
            'Auto Backup Harian',
            `Backup otomatis harian gagal: ${res.error || 'Kesalahan penyimpanan browser'}`
          );
          setAutoBackupToast({
            type: 'error',
            message: `Backup otomatis harian gagal: ${res.error || 'Tidak dapat menulis ke folder Backups pada browser storage.'}`
          });
        }
      });
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
    };
  }, [isSuperAdminLoggedIn, isDemoActive]);

  // Pembatasan Jam Operasional Petugas Non-APJ (07.00 - 20.30 WIB) lintas semua browser/perangkat
  // + Penghentian otomatis seluruh koneksi Realtime & sinkronisasi Supabase saat sesi non-APJ terkunci
  const [operationalClockTick, setOperationalClockTick] = useState<number>(() => Date.now());

  const staffForHoursGuard = useMemo(
    () =>
      staffList.find((s) => s.id === activeStaffId) ||
      staffList.find((s) => userName.toLowerCase().includes(s.name.toLowerCase())) ||
      null,
    [staffList, activeStaffId, userName]
  );

  const operationalHoursAccess = useMemo(
    () =>
      evaluateOperationalHoursAccess({
        role: activeRole,
        roles: staffForHoursGuard
          ? getStaffActiveRoles(staffForHoursGuard, activeRole)
          : [activeRole],
        staff: staffForHoursGuard,
        isDemo: isDemoActive || isDemoMode(),
        now: new Date(operationalClockTick)
      }),
    [activeRole, staffForHoursGuard, isDemoActive, operationalClockTick]
  );

  const isOperationalHoursLocked =
    isLoggedIn &&
    !showPublicPortal &&
    !showMitraPortal &&
    !showStaffRegistration &&
    operationalHoursAccess.isLocked;

  const isOperationalHoursLockedRef = useRef<boolean>(isOperationalHoursLocked);
  isOperationalHoursLockedRef.current = isOperationalHoursLocked;
  const isApjExemptForHoursRef = useRef<boolean>(operationalHoursAccess.isApjExempt);
  isApjExemptForHoursRef.current = operationalHoursAccess.isApjExempt;

  const shouldBlockNonApjNetworkSync = useCallback((): boolean => {
    if (isDemoActive || isDemoMode()) return false;
    if (!isLoggedIn || showPublicPortal || showMitraPortal || showStaffRegistration) return false;
    if (isOperationalHoursLockedRef.current) return true;
    if (!isApjExemptForHoursRef.current && !isWithinNonApjOperationalHours()) return true;
    return false;
  }, [isDemoActive, isLoggedIn, showPublicPortal, showMitraPortal, showStaffRegistration]);

  useEffect(() => {
    if (typeof window === 'undefined' || isDemoActive || isDemoMode()) return;
    if (showPublicPortal || showMitraPortal) return;
    const refreshClock = () => setOperationalClockTick(Date.now());
    const intervalId = window.setInterval(refreshClock, 15000);
    window.addEventListener('focus', refreshClock);
    document.addEventListener('visibilitychange', refreshClock);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshClock);
      document.removeEventListener('visibilitychange', refreshClock);
    };
  }, [isDemoActive, showPublicPortal, showMitraPortal]);

  // Two-way Supabase Real-time Integration (STRICTLY DISABLED during Demo Sandbox Mode, Idle Login Screen, & Non-APJ After-Hours Lock)
  useEffect(() => {
    if (isDemoActive || isDemoMode()) return;
    if (isOperationalHoursLocked) return;

    const isPortalView = showMitraPortal || showPublicPortal;
    const isLoginOnlyView = !isLoggedIn && !showStaffRegistration && !isPortalView;
    if (isLoginOnlyView) {
      // Halaman Login standby: 0 koneksi Realtime & 0 query Supabase (hemat kuota egress penuh).
      // Data pegawai & profil fasilitas baru ditarik ke Supabase tepat saat tombol Login ditekan.
      return;
    }

    const client = getSupabaseClient();
    if (!client) return;

    const isStaffRegView = showStaffRegistration && !isPortalView;
    const isFullAppView = isLoggedIn && !isPortalView && !showStaffRegistration;

    let effectDisposed = false;
    const waveTimers: number[] = [];

    let cancelledPatientsEffect = false;
    let cancelledStaffEffect = false;
    let cancelledMitraEffect = false;
    let cancelledMitraOrderEffect = false;
    let cancelledFeeConfigEffect = false;
    let cancelledFeeLedgerEffect = false;
    let cancelledPromoDiscountEffect = false;
    let cancelledRmeEffect = false;
    let cancelledMorbidityEffect = false;
    let cancelledTransactionEffect = false;
    let cancelledStockCardEffect = false;
    let cancelledLabEffect = false;
    let cancelledOpnameEffect = false;
    let cancelledScheduleEffect = false;
    let cancelledMedicineEffect = false;
    let cancelledSupplierEffect = false;
    let cancelledBranchEffect = false;
    let cancelledShiftEffect = false;
    let cancelledPurchaseInvoiceEffect = false;
    let cancelledPurchaseOrderEffect = false;
    let cancelledDisposalEffect = false;
    let cancelledPurchaseReturnEffect = false;
    let cancelledMarketingEffect = false;
    let cancelledPrescriptionEffect = false;

    let patientBatchTimer: number | null = null;
    let patientChannel: ReturnType<typeof subscribePatientsRealtime> = null;
    let rmeChannel: ReturnType<typeof subscribeRmeRealtime> = null;
    let transactionChannel: ReturnType<typeof subscribeTransactionsRealtime> = null;
    let stockCardChannel: ReturnType<typeof subscribeStockMutationsRealtime> = null;
    let labChannel: ReturnType<typeof subscribeLabRecordsRealtime> = null;
    let opnameChannel: ReturnType<typeof subscribeOpnameRecordsRealtime> = null;
    let medicineChannel: ReturnType<typeof subscribeMedicinesRealtime> = null;
    let disconnectPortalOrdersWs: (() => void) | null = null;
    let branchTransferChannel: ReturnType<typeof subscribeBranchTransfersRealtime> = null;
    let cashierShiftChannel: ReturnType<typeof subscribeCashierShiftsRealtime> = null;
    let purchaseInvoiceChannel: ReturnType<typeof subscribePurchaseInvoicesRealtime> = null;
    let purchaseOrderChannel: ReturnType<typeof subscribePurchaseOrdersRealtime> = null;
    let disposalChannel: ReturnType<typeof subscribeDisposalHistoryRealtime> = null;
    let purchaseReturnChannel: ReturnType<typeof subscribePurchaseReturnsRealtime> = null;
    let marketingChannel: ReturnType<typeof subscribeMarketingCampaignsRealtime> = null;
    let prescriptionChannel: ReturnType<typeof subscribePrescriptionsRealtime> = null;
    let feeLedgerChannel: ReturnType<typeof subscribeFeeLedgerRealtime> = null;
    let unsubscribeAccountingRealtime: (() => void) | null = null;

    // Helper sinkronisasi state aplikasi (Cabang, Dokter, APJ/DPJ Staff, UserName) dari profil terbaru
    const syncAppStatesFromProfiles = () => {
      try {
        const parsedPharm = getSavedPharmacyProfile();
        if (parsedPharm.name) {
          const formattedAddr = formatPharmacyAddress(parsedPharm);
          setBranches((prev) =>
            prev.map((b, idx) =>
              idx === 0
                ? {
                    ...b,
                    name: parsedPharm.name,
                    address: formattedAddr,
                    phone: parsedPharm.phone,
                    siaNumber: parsedPharm.sia
                  }
                : b
            )
          );
          setCurrentBranch((prev) => ({
            ...prev,
            name: parsedPharm.name,
            address: formattedAddr,
            phone: parsedPharm.phone,
            siaNumber: parsedPharm.sia
          }));
        }

        const parsedApj = getSavedAPJProfile();
        if (parsedApj.name) {
          setStaffList((prev) =>
            prev.map((s) =>
              s.id === 'STF-001' || s.id === 'STF-01' || isPrimaryOwnerStaffRecord(s)
                ? { ...s, name: parsedApj.name, phone: parsedApj.phone || s.phone }
                : s
            )
          );
          const currentActiveStaff = staffListRef.current.find((s) => s.id === activeStaffId);
          if (
            activeStaffId === 'STF-001' ||
            activeStaffId === 'STF-01' ||
            isPrimaryOwnerStaffRecord(currentActiveStaff)
          ) {
            setUserName(parsedApj.name);
          }
        }

        const parsedDpj = getSavedDPJProfile();
        if (parsedDpj.name) {
          setDoctors((prev) =>
            prev.map((doc, idx) =>
              idx === 0
                ? {
                    ...doc,
                    name: parsedDpj.name,
                    sip: parsedDpj.sip || doc.sip,
                    specialization: parsedDpj.specialization || doc.specialization,
                    schedule: parsedDpj.schedule || doc.schedule
                  }
                : doc
            )
          );
          setStaffList((prev) =>
            prev.map((s) =>
              s.isDpj === true && getStaffActiveRoles(s, s.role).includes('Dokter')
                ? {
                    ...s,
                    name: parsedDpj.name,
                    phone: parsedDpj.phone || s.phone,
                    ...(parsedDpj.sip ? { sipNumber: parsedDpj.sip } : {}),
                    ...(parsedDpj.idi ? { estrNumber: parsedDpj.idi } : {})
                  }
                : s
            )
          );
          const matchedActiveStaff = staffListRef.current.find((s) => s.id === activeStaffId);
          if (
            matchedActiveStaff?.isDpj === true &&
            getStaffActiveRoles(matchedActiveStaff, matchedActiveStaff.role).includes('Dokter')
          ) {
            setUserName(parsedDpj.name);
          }
        }
      } catch {}
    };

    // Bersihkan sisa kunci penyimpanan lokal multi-tenant/penyewa lama secara otomatis
    try {
      const legacyExactKeys = [
        'latisha_active_tenant_id',
        'latisha_tenant_licenses_v1',
        'latisha_tenant_token'
      ];
      legacyExactKeys.forEach((k) => {
        try {
          window.localStorage.removeItem(k);
        } catch {}
      });
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        const lowerKey = key.toLowerCase();
        if (
          lowerKey.startsWith('latisha_tenant_') ||
          lowerKey.startsWith('tenant__') ||
          lowerKey.includes('potek_sehat') ||
          lowerKey.includes('potek-sehat') ||
          lowerKey.includes('sehat_farma') ||
          lowerKey.includes('sehat-farma')
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => {
        try {
          window.localStorage.removeItem(k);
        } catch {}
      });
      // Pastikan profil apotek lokal ikut bersih dari teks penyewa lama
      getSavedPharmacyProfile();
    } catch {}

    // 0. Zero-Supabase First: Profil Apotek, APJ, DPJ & Standar Hak Akses Peran via Server Internal (0% Kuota Supabase)
    const startFacilityProfileSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        const srvProfile = await fetchFacilityProfileFromServer();
        if (effectDisposed || isDemoMode()) return;
        if (srvProfile && (srvProfile.pharmacy || srvProfile.apj || srvProfile.dpj)) {
          const applied = applyRemoteFacilityProfiles(srvProfile as any);
          if (applied.rolePermissions) {
            setRolePermissions(applied.rolePermissions);
          }
          if (applied.changed) {
            syncAppStatesFromProfiles();
          }
          return;
        }
        // One-time fallback if internal server profile file has never been initialized yet
        const res = await fetchFacilityProfilesFromSupabase();
        if (effectDisposed || isDemoMode()) return;
        if (res.data) {
          const applied = applyRemoteFacilityProfiles(res.data);
          if (applied.rolePermissions) {
            setRolePermissions(applied.rolePermissions);
          }
          if (applied.changed) {
            syncAppStatesFromProfiles();
          }
          void saveFacilityProfileToServer({
            pharmacy: res.data.pharmacy,
            apj: res.data.apj,
            dpj: res.data.dpj,
            rolePermissions: res.data.rolePermissions
          });
        } else if (res.isEmpty) {
          const localBundle = {
            pharmacy: getSavedPharmacyProfile(),
            apj: getSavedAPJProfile(),
            dpj: getSavedDPJProfile(),
            rolePermissions: getSavedRolePermissions()
          };
          void saveFacilityProfileToServer(localBundle);
        }
      })();
    };

    // 1. Initial Inbound Sync: Pull bounded recent patients from Supabase (tombstone-safe + replay pending deletes)
    const startPatientsSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        const pendingDelPatients = getPendingDeleteIds('patients');
        if (pendingDelPatients.length > 0 && !isDemoMode()) {
          for (const delId of pendingDelPatients) {
            const delRes = await deletePatientFromSupabase(delId).catch(() => ({ success: false }));
            if (cancelledPatientsEffect) return;
            if (delRes.success) confirmCloudDeletes('patients', [delId]);
          }
        }
        const res = await fetchPatientsFromSupabase();
        if (cancelledPatientsEffect) return;
        if (res.data) {
          const deletedPatientSet = getDeletedIdsSet('patients');
          const stubbornIds = res.data
            .filter((p) =>
              [p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
            )
            .map((p) => String(p.dbId || p.id || p.noRm).trim())
            .filter(Boolean);
          if (stubbornIds.length > 0 && !isDemoMode()) {
            Promise.all(
              stubbornIds.map((sid) =>
                deletePatientFromSupabase(sid)
                  .then((dRes) => {
                    if (dRes.success) confirmCloudDeletes('patients', [sid]);
                  })
                  .catch(() => {})
              )
            );
          }
          const remoteClean = res.data.filter(
            (p) => ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
          );
          if (remoteClean.length > 0) {
            setPatients((prev) =>
              mergePatientLists(
                prev.filter(
                  (p) => ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
                ),
                remoteClean
              )
            );
          }
        }
      })();

      const pendingPatientUpserts = new Map<string, Patient>();
      const pendingPatientDeletes = new Set<string>();

      const flushPatientRealtimeBatch = () => {
        patientBatchTimer = null;
        const upserts = Array.from(pendingPatientUpserts.values());
        const deletes = new Set(pendingPatientDeletes);
        pendingPatientUpserts.clear();
        pendingPatientDeletes.clear();
        if (upserts.length === 0 && deletes.size === 0) return;

        const deletedPatientSet = getDeletedIdsSet('patients');
        const filteredUpserts = upserts.filter(
          (p) => ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
        );

        setPatients((prev) => {
          const nextList = prev.filter(
            (p) =>
              !deletes.has(String(p.dbId || '')) &&
              !deletes.has(String(p.id)) &&
              !deletes.has(String(p.noRm || '')) &&
              ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
          );
          const merged =
            filteredUpserts.length > 0 ? mergePatientLists(filteredUpserts.reverse(), nextList) : nextList;
          return merged;
        });
      };

      const schedulePatientBatchFlush = () => {
        if (patientBatchTimer !== null) return;
        patientBatchTimer = window.setTimeout(flushPatientRealtimeBatch, 250);
      };

      patientChannel = subscribePatientsRealtime(
        (newPatient) => {
          const deletedPatientSet = getDeletedIdsSet('patients');
          if ([newPatient.id, newPatient.dbId, newPatient.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))) {
            return;
          }
          const key = String(newPatient.dbId || newPatient.id || newPatient.noRm);
          pendingPatientDeletes.delete(key);
          pendingPatientUpserts.set(key, newPatient);
          schedulePatientBatchFlush();
        },
        (updatedPatient) => {
          const deletedPatientSet = getDeletedIdsSet('patients');
          if (
            [updatedPatient.id, updatedPatient.dbId, updatedPatient.noRm].some(
              (k) => k && deletedPatientSet.has(String(k).trim())
            )
          ) {
            return;
          }
          const key = String(updatedPatient.dbId || updatedPatient.id || updatedPatient.noRm);
          pendingPatientDeletes.delete(key);
          pendingPatientUpserts.set(key, updatedPatient);
          schedulePatientBatchFlush();
        },
        (deletedId) => {
          const key = String(deletedId || '').trim();
          if (!key) return;
          recordRemoteDeletedId('patients', key);
          pendingPatientUpserts.delete(key);
          pendingPatientDeletes.add(key);
          schedulePatientBatchFlush();
        }
      );
    };

    // 2. Zero-Supabase Internal Server Sync: Online Registrations (0% Kuota Supabase, live via /ws/portal-sync)
    const startOnlineRegSync = () => {
      if (effectDisposed || isDemoMode()) return;
      fetchOnlineRegistrationsFromServer().then((res) => {
        if (effectDisposed) return;
        if (res.data && res.data.length > 0) {
          setOnlineRegistrations((prev) => {
            const map = new Map<string, OnlineRegistration>();
            prev.forEach((r) => map.set(r.id, r));
            res.data!.forEach((r) => map.set(r.id, r));
            return Array.from(map.values());
          });
        } else if (res.data && res.data.length === 0) {
          try {
            const localSaved = JSON.parse(demoGetItem('latisha_online_registrations') || '[]');
            if (Array.isArray(localSaved) && localSaved.length > 0) {
              void pushBulkOnlineRegistrationsToServer(localSaved);
            }
          } catch {}
        }
      });
    };

    // 3. Initial Inbound Sync: ICD-10 (static reference table, 7-day cache, NO Realtime WebSocket needed)
    const startIcdSync = () => {
      if (effectDisposed || isDemoMode()) return;
      fetchICD10FromSupabase().then((res) => {
        if (effectDisposed) return;
        const fetchedIcds = res.data;
        if (fetchedIcds && fetchedIcds.length > 0) {
          setIcd10List((prev) => mergeIcd10Catalog(fetchedIcds, undefined, prev));
        }
      });
    };

    // 4. Initial Inbound Sync: Staff (15-min TTL cache, NO persistent Realtime WebSocket needed)
    const startStaffSync = () => {
      if (effectDisposed || isDemoMode()) return;
      const skipInitialStaffFetch =
        isBootDomainFresh('staff', 900_000) &&
        hasCompletedInitialCloudSync('staff') &&
        staffListRef.current.length > 0 &&
        getPendingDeleteIds('staff').length === 0 &&
        getPendingSyncIdsSet('staff').size === 0;
      if (!skipInitialStaffFetch) {
        (async () => {
          if (cancelledStaffEffect) return;
          await refreshStaffFromCloud({ silent: true });
        })();
      }
    };

    // 5. Initial Inbound Sync & Safe Realtime: Pull latest RME records from Supabase (tombstone-safe + replay pending deletes)
    const startRmeSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      // Step 1: Replay any pending cloud deletes FIRST so deleted RME rows never reappear
      const pendingDeleteRmeIds = getPendingDeleteIds('rme_records');
      if (pendingDeleteRmeIds.length > 0 && !isDemoMode()) {
        const delRes = await deleteRmesFromSupabase(pendingDeleteRmeIds).catch((err) => ({
          success: false,
          error: err?.message || String(err)
        }));
        if (cancelledRmeEffect) return;
        if (delRes.success) {
          confirmCloudDeletes('rme_records', pendingDeleteRmeIds);
        }
      }

      const res = await fetchRmeFromSupabase({ forceRefresh: true });
      if (cancelledRmeEffect) return;
      setRmeNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedRmeSet = getDeletedIdsSet('rme_records');
        const pendingSyncRmeSet = getPendingSyncIdsSet('rme_records');
        const remoteAll = res.data || [];

        // If any locally deleted ID still exists remotely, clean it up on Supabase
        const stubbornDeletedRemoteIds = remoteAll
          .filter((r) => r.id && deletedRmeSet.has(String(r.id).trim()))
          .map((r) => String(r.id).trim());
        if (stubbornDeletedRemoteIds.length > 0) {
          deleteRmesFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('rme_records', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (r) => r.id && !isDemoRmeId(r.id) && !deletedRmeSet.has(String(r.id).trim())
        );
        const remoteIds = new Set(remoteClean.map((r) => String(r.id).trim()));
        const syncedOnceBefore = hasCompletedInitialCloudSync('rme_records');

        const localValid = rmeRecordsRef.current.filter(
          (r) => r.id && !isDemoRmeId(r.id) && !deletedRmeSet.has(String(r.id).trim())
        );
        const localToUpload = localValid.filter((r) => {
          const cleanId = String(r.id).trim();
          if (pendingSyncRmeSet.has(cleanId)) return true;
          if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
          return false;
        });

        if (localToUpload.length > 0) {
          seedRmeToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'rme_records',
                  localToUpload.map((r) => String(r.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const latestDeletedRmeSet = getDeletedIdsSet('rme_records');
        const map = new Map<string, RMERecord>();
        remoteClean.forEach((r) => {
          const cid = String(r.id).trim();
          if (cid && !latestDeletedRmeSet.has(cid)) {
            map.set(cid, r);
          }
        });
        localToUpload.forEach((r) => {
          const cleanId = String(r.id).trim();
          if (cleanId && !latestDeletedRmeSet.has(cleanId) && (!map.has(cleanId) || pendingSyncRmeSet.has(cleanId))) {
            map.set(cleanId, r);
          }
        });
        const authoritative = Array.from(map.values());
        setRmeRecords(authoritative);
        persistRmeNow(authoritative);
        markInitialCloudSyncCompleted('rme_records');
      }

      if (!res.needsTableSetup && !cancelledRmeEffect) {
        const rmeTableName = getSupabaseConfig().rmeTable || 'medical_records';
        rmeChannel = subscribeRmeRealtime(
          (newRec) => {
            const cleanId = String(newRec?.id || '').trim();
            if (!cleanId || isDemoRmeId(cleanId)) return;
            if (getDeletedIdsSet('rme_records').has(cleanId)) {
              void deleteRmeFromSupabase(cleanId).catch(() => {});
              return;
            }
            setRmeRecords((prev) => {
              const next = prev.some((r) => String(r.id).trim() === cleanId)
                ? prev.map((r) => (String(r.id).trim() === cleanId ? newRec : r))
                : [newRec, ...prev];
              persistRmeNow(next);
              return next;
            });
          },
          (updatedRec) => {
            const cleanId = String(updatedRec?.id || '').trim();
            if (!cleanId || isDemoRmeId(cleanId)) return;
            if (getDeletedIdsSet('rme_records').has(cleanId)) {
              void deleteRmeFromSupabase(cleanId).catch(() => {});
              return;
            }
            setRmeRecords((prev) => {
              const next = prev.some((r) => String(r.id).trim() === cleanId)
                ? prev.map((r) => (String(r.id).trim() === cleanId ? updatedRec : r))
                : [updatedRec, ...prev];
              persistRmeNow(next);
              return next;
            });
          },
          (delId) => {
            const cleanId = String(delId || '').trim();
            if (!cleanId) return;
            recordRemoteDeletedId('rme_records', cleanId);
            deleteCachedTableIds(rmeTableName, [cleanId]);
            setRmeRecords((prev) => {
              const next = prev.filter((r) => String(r.id).trim() !== cleanId);
              persistRmeNow(next);
              return next;
            });
          }
        );
      }
    })();
    };

    // 5c. Initial Inbound Sync & Safe Realtime: Pull Riwayat & Faktur Penjualan dari Supabase
    const startTransactionsSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      const demoTrxIds = ['TRX-1001', 'TRX-1002', 'FPJ-202610-1003', 'TRX-1004'];

      // Step 1: Replay any pending cloud deletes FIRST so deleted rows never reappear
      const pendingDeleteIds = getPendingDeleteIds('transactions');
      if (pendingDeleteIds.length > 0 && !isDemoMode()) {
        const delRes = await deleteTransactionsFromSupabase(pendingDeleteIds).catch((err) => ({
          success: false,
          error: err?.message || String(err)
        }));
        if (cancelledTransactionEffect) return;
        if (delRes.success) {
          confirmCloudDeletes('transactions', pendingDeleteIds);
        }
      }

      const res = await fetchTransactionsFromSupabase();
      if (cancelledTransactionEffect) return;
      setTransactionsNeedsTableSetup(Boolean(res.needsTableSetup));

      const startTrxEpoch = transactionsMutationEpochRef.current;

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('transactions');
        const pendingSyncSet = getPendingSyncIdsSet('transactions');
        const remoteAll = res.data || [];

        // If any locally deleted ID still exists remotely, trigger cleanup delete in background
        const stubbornDeletedRemoteIds = remoteAll
          .filter((t) => deletedSet.has(t.id))
          .map((t) => t.id);
        if (stubbornDeletedRemoteIds.length > 0) {
          deleteTransactionsFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('transactions', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter((t) => t.id && !demoTrxIds.includes(t.id) && !deletedSet.has(t.id));
        const remoteIds = new Set(remoteClean.map((t) => t.id));
        const syncedOnceBefore = hasCompletedInitialCloudSync('transactions');

        // Only upload local records that are genuinely unsynced offline creations/updates
        // (or first-ever migration into an empty Supabase table), NEVER tombstoned/deleted rows
        const localValid = transactionsRef.current.filter(
          (t) => t.id && !demoTrxIds.includes(t.id) && !deletedSet.has(t.id)
        );
        const localMap = new Map<string, Transaction>();
        localValid.forEach((t) => localMap.set(t.id, t));
        const localToUpload = localValid.filter((t) => {
          if (pendingSyncSet.has(t.id)) return true;
          if (!syncedOnceBefore && res.isEmpty && !remoteIds.has(t.id)) return true;
          if (transactionsMutationEpochRef.current !== startTrxEpoch && !remoteIds.has(t.id)) return true;
          return false;
        });

        if (localToUpload.length > 0) {
          seedTransactionsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync('transactions', localToUpload.map((t) => t.id));
              }
            })
            .catch(() => {});
        }

        // Authoritative merge: Supabase remote rows (preserving extended local shippingFee) + genuinely unsynced local rows
        const map = new Map<string, Transaction>();
        remoteClean.forEach((t) => {
          const localMatch = localMap.get(t.id);
          map.set(t.id, {
            ...t,
            shippingFee: t.shippingFee !== undefined ? t.shippingFee : localMatch?.shippingFee
          });
        });
        localToUpload.forEach((t) => {
          if (!map.has(t.id) || pendingSyncSet.has(t.id)) {
            map.set(t.id, t);
          }
        });
        const authoritative = Array.from(map.values());
        setTransactions(authoritative);
        persistTransactionsNow(authoritative);
        markInitialCloudSyncCompleted('transactions');
        transactionsAuthoritativeRef.current = true;
        pruneFeeLedgerWithTransactions(authoritative, true);

        // Auto-reconcile any Mitra/Reguler orders that already have a completed invoice in riwayat_penjualan
        const trxRecon = reconcileMitraOrdersWithTransactions(mitraOrdersRef.current, authoritative);
        if (trxRecon.reconciledOrders.length > 0) {
          setMitraOrders(trxRecon.nextOrders);
          persistMitraOrdersNow(trxRecon.nextOrders);
          if (!isDemoMode()) {
            markIdsPendingSync(
              'mitra_orders',
              trxRecon.reconciledOrders.map((o) => o.id)
            );
            trxRecon.reconciledOrders.forEach((repaired) => {
              savePortalOrderToServer(repaired)
                .then((sRes) => {
                  if (sRes.success && sRes.cloudSynced !== false) {
                    confirmCloudSync('mitra_orders', [repaired.id]);
                  }
                })
                .catch(() => {});
            });
          }
        }
      }

      if (!res.needsTableSetup && !cancelledTransactionEffect) {
        transactionChannel = subscribeTransactionsRealtime(
          (newTrx) => {
            if (demoTrxIds.includes(newTrx.id)) return;
            if (getDeletedIdsSet('transactions').has(newTrx.id)) return;
            setTransactions((prev) => {
              const existing = prev.find((t) => t.id === newTrx.id);
              const mergedTrx: Transaction = {
                ...newTrx,
                shippingFee: newTrx.shippingFee !== undefined ? newTrx.shippingFee : existing?.shippingFee
              };
              const next = existing
                ? prev.map((t) => (t.id === newTrx.id ? mergedTrx : t))
                : [mergedTrx, ...prev];
              persistTransactionsNow(next);
              return next;
            });
            evaluateAndEnqueueRestrictedAlarm(newTrx);
          },
          (updatedTrx) => {
            if (demoTrxIds.includes(updatedTrx.id)) return;
            if (getDeletedIdsSet('transactions').has(updatedTrx.id)) return;
            setTransactions((prev) => {
              const existing = prev.find((t) => t.id === updatedTrx.id);
              const mergedTrx: Transaction = {
                ...updatedTrx,
                shippingFee:
                  updatedTrx.shippingFee !== undefined ? updatedTrx.shippingFee : existing?.shippingFee
              };
              const next = prev.map((t) => (t.id === updatedTrx.id ? mergedTrx : t));
              persistTransactionsNow(next);
              return next;
            });
            if (updatedTrx.status === 'Dibatalkan' || updatedTrx.status === 'Diretur') {
              setRestrictedSaleAlarms((prev) => prev.filter((a) => a.trxId !== updatedTrx.id));
            }
          },
          (delId) => {
            const cleanDelId = String(delId || '').trim();
            if (!cleanDelId) return;
            recordRemoteDeletedId('transactions', cleanDelId);
            setTransactions((prev) => {
              const next = prev.filter((t) => t.id !== cleanDelId);
              persistTransactionsNow(next);
              return next;
            });
            setRestrictedSaleAlarms((prev) => prev.filter((a) => a.trxId !== cleanDelId));
            // Also strip linked fee ledger entries cleanly when a transaction is deleted remotely
            const linkedFeeIds = feeLedgerRef.current
              .filter((e) => e.transaction_id === cleanDelId)
              .map((e) => e.id);
            if (linkedFeeIds.length > 0) {
              markIdsDeleted('fee_ledger', linkedFeeIds);
              setFeeLedger((prev) => {
                const next = prev.filter((e) => e.transaction_id !== cleanDelId);
                persistFeeLedgerNow(next);
                return next;
              });
            }
          }
        );
      }
    })();
    };

    // 5d. Initial Inbound Sync & Safe Realtime: Pull Mutasi & Kartu Stok Digital (kartu_stok) dari Supabase
    const startStockCardSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      const demoMutIds = ['MUT-01', 'MUT-02', 'MUT-03'];
      const pendingMutDeleteIds = getPendingDeleteIds('stock_mutations');
      if (pendingMutDeleteIds.length > 0) {
        const delRetry = await deleteStockMutationsFromSupabase(pendingMutDeleteIds);
        if (delRetry.success) {
          confirmCloudDeletes('stock_mutations', pendingMutDeleteIds);
        }
      }
      if (cancelledStockCardEffect) return;

      const res = await fetchStockMutationsFromSupabase();
      if (cancelledStockCardEffect) return;
      setStockMutationsNeedsTableSetup(Boolean(res.needsTableSetup));
      if (res.needsBatchColumnMigration !== undefined) {
        setStockMutationsNeedsBatchMigration(Boolean(res.needsBatchColumnMigration));
      }

      const deletedMutSet = getDeletedIdsSet('stock_mutations');
      const pendingSyncMutSet = getPendingSyncIdsSet('stock_mutations');
      const syncedOnceMut = hasCompletedInitialCloudSync('stock_mutations');

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const remoteAll = res.data || [];
        const stubbornDeletedMutIds = remoteAll
          .filter((m) => m.id && deletedMutSet.has(m.id))
          .map((m) => m.id);
        if (stubbornDeletedMutIds.length > 0 && !isDemoMode()) {
          deleteStockMutationsFromSupabase(stubbornDeletedMutIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('stock_mutations', stubbornDeletedMutIds);
              }
            })
            .catch(() => {});
        }

        const filteredRemote = remoteAll.filter(
          (m) => m.id && !demoMutIds.includes(m.id) && !deletedMutSet.has(m.id)
        );
        const remoteById = new Map(filteredRemote.map((m) => [m.id, m]));
        const localValid = stockMutationsRef.current.filter(
          (m) => m.id && !demoMutIds.includes(m.id) && !deletedMutSet.has(m.id)
        );
        const localOnly = localValid.filter((m) => {
          if (pendingSyncMutSet.has(m.id)) return true;
          if (!syncedOnceMut && res.isEmpty && !remoteById.has(m.id)) return true;
          return false;
        });
        const enrichedToBackfill = !res.needsBatchColumnMigration
          ? localValid.filter((localM) => {
              const remoteM = remoteById.get(localM.id);
              if (!remoteM) return false;
              const localHasBatch = Boolean(
                (localM.batchNo && localM.batchNo !== '-') ||
                localM.expDate ||
                (localM.batchDetails && localM.batchDetails.length > 0)
              );
              const remoteHasBatch = Boolean(
                (remoteM.batchNo && remoteM.batchNo !== '-') ||
                remoteM.expDate ||
                (remoteM.batchDetails && remoteM.batchDetails.length > 0)
              );
              return localHasBatch && !remoteHasBatch;
            })
          : [];
        const toUpload = [...localOnly, ...enrichedToBackfill];
        if (toUpload.length > 0 && !isDemoMode()) {
          seedStockMutationsToSupabase(toUpload)
            .then((seedRes) => {
              if (seedRes.needsBatchColumnMigration !== undefined) {
                setStockMutationsNeedsBatchMigration(Boolean(seedRes.needsBatchColumnMigration));
              }
              if (seedRes.success) {
                confirmCloudSync(
                  'stock_mutations',
                  toUpload.map((m) => m.id)
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, StockMutation>();
        filteredRemote.forEach((remoteM) => {
          const localMatch = localValid.find((l) => l.id === remoteM.id);
          map.set(remoteM.id, mergeStockMutationWithBatchPreserve(localMatch, remoteM));
        });
        localOnly.forEach((localM) => {
          if (!map.has(localM.id) || pendingSyncMutSet.has(localM.id)) {
            map.set(localM.id, localM);
          }
        });
        const authoritative = Array.from(map.values());
        setStockMutations(authoritative);
        persistStockMutationsNow(authoritative);
        markInitialCloudSyncCompleted('stock_mutations');
      }
      if (!res.needsTableSetup && !cancelledStockCardEffect) {
        stockCardChannel = subscribeStockMutationsRealtime(
          (newMut) => {
            if (demoMutIds.includes(newMut.id) || getDeletedIdsSet('stock_mutations').has(newMut.id)) return;
            setStockMutations((prev) => {
              const existing = prev.find((m) => m.id === newMut.id);
              const mergedMut = mergeStockMutationWithBatchPreserve(existing, newMut);
              const next = existing
                ? prev.map((m) => (m.id === newMut.id ? mergedMut : m))
                : [mergedMut, ...prev];
              persistStockMutationsNow(next);
              return next;
            });
          },
          (updatedMut) => {
            if (demoMutIds.includes(updatedMut.id) || getDeletedIdsSet('stock_mutations').has(updatedMut.id)) return;
            setStockMutations((prev) => {
              const next = prev.map((m) =>
                m.id === updatedMut.id ? mergeStockMutationWithBatchPreserve(m, updatedMut) : m
              );
              persistStockMutationsNow(next);
              return next;
            });
          },
          (delId) => {
            recordRemoteDeletedId('stock_mutations', delId);
            setStockMutations((prev) => {
              const next = prev.filter((m) => m.id !== delId);
              persistStockMutationsNow(next);
              return next;
            });
          }
        );
      }
    })();
    };

    // 5b. Initial Inbound Sync & Safe Realtime: Pull Pemeriksaan & Cek Lab (cek_lab) dari Supabase (tombstone-safe + replay pending deletes)
    const startLabSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      const pendingDeleteLabIds = getPendingDeleteIds('lab_records');
      if (pendingDeleteLabIds.length > 0 && !isDemoMode()) {
        const delRes = await deleteLabRecordsFromSupabase(pendingDeleteLabIds).catch((err) => ({
          success: false,
          error: err?.message || String(err)
        }));
        if (cancelledLabEffect) return;
        if (delRes.success) {
          confirmCloudDeletes('lab_records', pendingDeleteLabIds);
        }
      }

      const res = await fetchLabRecordsFromSupabase({ forceRefresh: true });
      if (cancelledLabEffect) return;
      setLabRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedLabSet = getDeletedIdsSet('lab_records');
        const pendingSyncLabSet = getPendingSyncIdsSet('lab_records');
        const remoteAll = res.data || [];

        const stubbornDeletedRemoteIds = remoteAll
          .filter((r) => r.id && deletedLabSet.has(String(r.id).trim()))
          .map((r) => String(r.id).trim());
        if (stubbornDeletedRemoteIds.length > 0 && !isDemoMode()) {
          deleteLabRecordsFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('lab_records', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (r) => r.id && !isDemoLabRecordId(r.id) && !deletedLabSet.has(String(r.id).trim())
        );
        const remoteIds = new Set(remoteClean.map((r) => String(r.id).trim()));
        const syncedOnceBefore = hasCompletedInitialCloudSync('lab_records');

        const localValid = labRecordsRef.current.filter(
          (r) => r.id && !isDemoLabRecordId(r.id) && !deletedLabSet.has(String(r.id).trim())
        );
        const localToUpload = localValid.filter((r) => {
          const cleanId = String(r.id).trim();
          if (pendingSyncLabSet.has(cleanId)) return true;
          if ((!syncedOnceBefore || remoteClean.length === 0) && !remoteIds.has(cleanId)) return true;
          return false;
        });

        if (localToUpload.length > 0 && !isDemoMode()) {
          seedLabRecordsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'lab_records',
                  localToUpload.map((r) => String(r.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, LabTestRecord>();
        remoteClean.forEach((r) => map.set(String(r.id).trim(), r));
        localToUpload.forEach((r) => {
          const cleanId = String(r.id).trim();
          if (!map.has(cleanId) || pendingSyncLabSet.has(cleanId)) {
            map.set(cleanId, r);
          }
        });
        const authoritative = Array.from(map.values()).sort((a, b) =>
          `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
        );
        setLabRecords(authoritative);
        persistLabRecordsNow(authoritative);
        markInitialCloudSyncCompleted('lab_records');
      }

      if (!res.needsTableSetup && !cancelledLabEffect) {
        labChannel = subscribeLabRecordsRealtime(
          (newRec) => {
            const cleanId = String(newRec?.id || '').trim();
            if (!cleanId || isDemoLabRecordId(cleanId)) return;
            if (getDeletedIdsSet('lab_records').has(cleanId)) return;
            setLabRecords((prev) => {
              const next = (prev.some((r) => String(r.id).trim() === cleanId)
                ? prev.map((r) => (String(r.id).trim() === cleanId ? newRec : r))
                : [newRec, ...prev]
              ).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
              persistLabRecordsNow(next);
              return next;
            });
          },
          (updatedRec) => {
            const cleanId = String(updatedRec?.id || '').trim();
            if (!cleanId || isDemoLabRecordId(cleanId)) return;
            if (getDeletedIdsSet('lab_records').has(cleanId)) return;
            setLabRecords((prev) => {
              const next = (prev.some((r) => String(r.id).trim() === cleanId)
                ? prev.map((r) => (String(r.id).trim() === cleanId ? updatedRec : r))
                : [updatedRec, ...prev]
              ).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
              persistLabRecordsNow(next);
              return next;
            });
          },
          (delId) => {
            const cleanId = String(delId || '').trim();
            if (!cleanId) return;
            recordRemoteDeletedId('lab_records', cleanId);
            setLabRecords((prev) => {
              const next = prev.filter((r) => String(r.id).trim() !== cleanId);
              persistLabRecordsNow(next);
              return next;
            });
          }
        );
      }
    })();
    };

    // 5c. Initial Inbound Sync & Safe Realtime: Pull Riwayat Stok Opname (riwayat_opname) dari Supabase (tombstone-safe + replay pending deletes)
    const startOpnameSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      // Step 1: Replay any pending cloud deletes FIRST so deleted opname records never reappear
      const pendingDeleteOpnameIds = getPendingDeleteIds('opname_records');
      if (pendingDeleteOpnameIds.length > 0 && !isDemoMode()) {
        const delRes = await deleteOpnameRecordsFromSupabase(pendingDeleteOpnameIds).catch(
          (err): { success: boolean; error?: string } => ({
            success: false,
            error: err?.message || String(err)
          })
        );
        if (cancelledOpnameEffect) return;
        if (delRes.success) {
          confirmCloudDeletes('opname_records', pendingDeleteOpnameIds);
        }
      }

      const res = await fetchOpnameRecordsFromSupabase({ forceRefresh: true });
      if (cancelledOpnameEffect) return;
      setOpnameRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedOpnameSet = getDeletedIdsSet('opname_records');
        const pendingSyncOpnameSet = getPendingSyncIdsSet('opname_records');
        const remoteAll = res.data || [];

        // Clean up any locally deleted IDs that still exist remotely
        const stubbornDeletedRemoteIds = remoteAll
          .filter((r) => r.id && deletedOpnameSet.has(String(r.id).trim()))
          .map((r) => String(r.id).trim());
        if (stubbornDeletedRemoteIds.length > 0) {
          deleteOpnameRecordsFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('opname_records', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (r) => r.id && !isDemoOpnameRecordId(r.id) && !deletedOpnameSet.has(String(r.id).trim())
        );
        const remoteById = new Map<string, StockOpnameRecord>();
        remoteClean.forEach((r) => {
          const cid = String(r.id).trim();
          remoteById.set(cid, resolveAuthoritativeOpnameRecord(remoteById.get(cid), r));
        });
        const syncedOnceBefore = hasCompletedInitialCloudSync('opname_records');

        const localValid = opnameRecordsRef.current.filter(
          (r) => r.id && !isDemoOpnameRecordId(r.id) && !deletedOpnameSet.has(String(r.id).trim())
        );

        // Bersihkan antrean pendingSync lokal untuk ID yang sudah ada di cloud (terutama yang sudah
        // APPROVED / REJECTED oleh APJ) agar tidak pernah di-upload ulang & menimpa verifikasi APJ!
        const stalePendingIdsToClear: string[] = [];
        const localToUpload = localValid.filter((r) => {
          const cleanId = String(r.id).trim();
          const remoteMatch = remoteById.get(cleanId);
          if (pendingSyncOpnameSet.has(cleanId)) {
            if (shouldSkipLocalOpnameUpload(r, remoteMatch)) {
              stalePendingIdsToClear.push(cleanId);
              return false;
            }
            return true;
          }
          if (!syncedOnceBefore && !remoteMatch) return true;
          return false;
        });

        if (stalePendingIdsToClear.length > 0) {
          confirmCloudSync('opname_records', stalePendingIdsToClear);
        }

        if (localToUpload.length > 0) {
          seedOpnameRecordsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'opname_records',
                  localToUpload.map((r) => String(r.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, StockOpnameRecord>(remoteById);
        localToUpload.forEach((r) => {
          const cleanId = String(r.id).trim();
          map.set(cleanId, resolveAuthoritativeOpnameRecord(map.get(cleanId), r));
        });
        // Pastikan status terminal lokal (APPROVED/REJECTED yang baru diverifikasi APJ) tidak pernah
        // mundur jika response fetch sempat mendahului commit APJ.
        localValid.forEach((r) => {
          const cleanId = String(r.id).trim();
          if (isTerminalOpnameRecord(r) && map.has(cleanId)) {
            map.set(cleanId, resolveAuthoritativeOpnameRecord(map.get(cleanId), r));
          }
        });
        const authoritative = Array.from(map.values()).sort((a, b) =>
          `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
        );
        setOpnameRecords(authoritative);
        persistOpnameNow(authoritative);
        markInitialCloudSyncCompleted('opname_records');
      }

      if (!res.needsTableSetup && !cancelledOpnameEffect) {
        if (opnameChannelRef.current) {
          const activeClient = getSupabaseClient();
          if (activeClient) activeClient.removeChannel(opnameChannelRef.current);
        }
        const applyRealtimeOpnameRecord = (incomingRec: StockOpnameRecord) => {
          const cleanId = String(incomingRec?.id || '').trim();
          if (!cleanId || isDemoMode() || isDemoOpnameRecordId(cleanId)) return;
          if (getDeletedIdsSet('opname_records').has(cleanId)) return;
          // Begitu status terminal (APPROVED/REJECTED) diterima dari Supabase, hapus ID dari pendingSyncSet
          // agar perangkat petugas tidak pernah mengirim ulang salinan PENDING_VERIFICATION lama.
          if (isTerminalOpnameRecord(incomingRec)) {
            confirmCloudSync('opname_records', [cleanId]);
          }
          setOpnameRecords((prev) => {
            const existing = prev.find((r) => String(r.id).trim() === cleanId);
            const resolved = resolveAuthoritativeOpnameRecord(existing, incomingRec);
            const next = (existing
              ? prev.map((r) => (String(r.id).trim() === cleanId ? resolved : r))
              : [resolved, ...prev]
            ).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
            persistOpnameNow(next);
            return next;
          });
        };
        opnameChannel = subscribeOpnameRecordsRealtime(
          applyRealtimeOpnameRecord,
          applyRealtimeOpnameRecord,
          (delId) => {
            const cleanId = String(delId || '').trim();
            if (!cleanId || isDemoMode()) return;
            const deletedObj = opnameRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
            if (deletedObj?.refNo) markOpnameRefsDeleted([deletedObj.refNo]);
            recordRemoteDeletedId('opname_records', cleanId);
            setOpnameRecords((prev) => {
              const next = prev.filter((r) => String(r.id).trim() !== cleanId);
              persistOpnameNow(next);
              return next;
            });
          }
        );
        opnameChannelRef.current = opnameChannel;
      }
    })();
    };

    // 5b-morbid. Initial Inbound Sync & Safe Realtime: Pull Arsip Laporan Medis & Morbiditas dari Supabase (tombstone-safe + replay pending deletes)
    const startMorbiditySync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      const pendingDeleteMorbidIds = getPendingDeleteIds('morbidity_reports');
      if (pendingDeleteMorbidIds.length > 0 && !isDemoMode()) {
        for (const delId of pendingDeleteMorbidIds) {
          const delRes = await deleteMorbidityReportFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledMorbidityEffect) return;
          if (delRes.success) confirmCloudDeletes('morbidity_reports', [delId]);
        }
      }

      const res = await fetchMorbidityReportsFromSupabase({ forceRefresh: true });
      if (cancelledMorbidityEffect) return;
      setMorbidityNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('morbidity_reports');
        const pendingSyncSet = getPendingSyncIdsSet('morbidity_reports');
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((r) => r.id && deletedSet.has(String(r.id).trim()))
          .map((r) => String(r.id).trim());
        if (stubbornIds.length > 0 && !isDemoMode()) {
          Promise.all(
            stubbornIds.map((sid) =>
              deleteMorbidityReportFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('morbidity_reports', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter((r) => r.id && !deletedSet.has(String(r.id).trim()));
        const remoteIds = new Set(remoteClean.map((r) => String(r.id).trim()));
        const syncedOnceBefore = hasCompletedInitialCloudSync('morbidity_reports');

        const localValid = morbidityReportsRef.current.filter(
          (r) => r.id && !deletedSet.has(String(r.id).trim())
        );
        const localToUpload = localValid.filter((r) => {
          const cleanId = String(r.id).trim();
          if (pendingSyncSet.has(cleanId)) return true;
          if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
          return false;
        });

        if (localToUpload.length > 0 && !isDemoMode()) {
          seedMorbidityReportsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'morbidity_reports',
                  localToUpload.map((r) => String(r.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, MedicalMorbidityReportRecord>();
        remoteClean.forEach((r) => map.set(String(r.id).trim(), r));
        localToUpload.forEach((r) => {
          const cleanId = String(r.id).trim();
          if (!map.has(cleanId) || pendingSyncSet.has(cleanId)) {
            map.set(cleanId, r);
          }
        });
        const authoritative = Array.from(map.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        setMorbidityReports(authoritative);
        persistMorbidityReportsNow(authoritative);
        markInitialCloudSyncCompleted('morbidity_reports');
      }
    })();
    };

    // 6. Initial Inbound/Outbound Two-Way Sync: Jadwal Tugas (on-demand + internal server WS, NO Supabase Realtime)
    const startSchedulesSync = () => {
      if (effectDisposed || isDemoMode()) return;
      const pendingOps = readPendingScheduleOps();
      const skipInitialScheduleFetch =
        isBootDomainFresh('schedules', 900_000) &&
        schedulesRef.current.length > 0 &&
        pendingOps.deletes.length === 0 &&
        pendingOps.upserts.length === 0;

      if (skipInitialScheduleFetch) {
        return;
      }

      handleSyncSchedulesSupabase().then((syncRes) => {
        if (cancelledScheduleEffect || isDemoMode()) return;
        setSchedulesNeedsTableSetup(Boolean(syncRes.needsTableSetup));
      });
    };

    // 7. Initial Inbound/Outbound Two-Way Sync & Realtime: master_obat
    const startMedicinesSync = () => {
      if (effectDisposed || isDemoMode()) return;
      handleSyncMedicinesSupabase().then((syncRes) => {
        if (cancelledMedicineEffect || isDemoMode()) return;
        if (syncRes.needsTableSetup) {
          setMedicinesNeedsTableSetup(true);
        }
      });

      if (!isMobileMode) {
        medicineChannel = subscribeMedicinesRealtime(
          (newMed) => {
            if (isDemoMode()) return;
            const prevMed = medicinesRef.current.find((m) => m.id === newMed.id);
            const priceChanged = Boolean(prevMed) && hasMedicinePricingChanged(prevMed, newMed);
            setMedicines((prev) => {
              const next = prev.some((m) => m.id === newMed.id)
                ? prev.map((m) => (m.id === newMed.id ? newMed : m))
                : normalizeUniqueMedicines([newMed, ...prev]).items;
              medicinesRef.current = next;
              return next;
            });
            if (priceChanged) {
              syncPendingMitraOrdersRef.current?.([newMed], new Set([newMed.id]), 'Realtime Master Obat');
            }
          },
          (updatedMed) => {
            if (isDemoMode()) return;
            const prevMed = medicinesRef.current.find((m) => m.id === updatedMed.id);
            const priceChanged = hasMedicinePricingChanged(prevMed, updatedMed);
            setMedicines((prev) => {
              const next = prev.some((m) => m.id === updatedMed.id)
                ? prev.map((m) => (m.id === updatedMed.id ? updatedMed : m))
                : normalizeUniqueMedicines([updatedMed, ...prev]).items;
              medicinesRef.current = next;
              return next;
            });
            if (priceChanged) {
              syncPendingMitraOrdersRef.current?.([updatedMed], new Set([updatedMed.id]), 'Realtime Master Obat');
            }
          },
          (delId) => {
            if (isDemoMode()) return;
            setMedicines((prev) => {
              const next = prev.filter((m) => m.id !== delId);
              medicinesRef.current = next;
              return next;
            });
          }
        );
        medicineChannelRef.current = medicineChannel;
      }
    };

    // 8. Zero-Supabase Internal Server Sync & Real-time WS: Orderan Mandiri (Reguler & Mitra) — 0% Kuota Supabase
    const startMitraOrdersSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        const pendingDeleteOrdIds = getPendingDeleteIds('mitra_orders');
        if (pendingDeleteOrdIds.length > 0 && !isDemoMode()) {
          for (const delId of pendingDeleteOrdIds) {
            const delRes = await deletePortalOrderFromServer(delId).catch(() => ({ success: false }));
            if (cancelledMitraOrderEffect) return;
            if (delRes.success) confirmCloudDeletes('mitra_orders', [delId]);
          }
        }
        const res = await fetchPortalOrdersFromServer();
        if (cancelledMitraOrderEffect) return;
        if (res.data) {
          const deletedSet = getDeletedIdsSet('mitra_orders');
          const pendingSyncSet = getPendingSyncIdsSet('mitra_orders');
          const stubbornIds = res.data
            .filter((o) => o.id && deletedSet.has(String(o.id).trim()))
            .map((o) => String(o.id).trim());
          if (stubbornIds.length > 0 && !isDemoMode()) {
            Promise.all(
              stubbornIds.map((sid) =>
                deletePortalOrderFromServer(sid)
                  .then((dRes) => {
                    if (dRes.success) confirmCloudDeletes('mitra_orders', [sid]);
                  })
                  .catch(() => {})
              )
            );
          }
          const remoteClean = res.data.filter((o) => o.id && !deletedSet.has(String(o.id).trim()));
          const localClean = mitraOrdersRef.current.filter(
            (o) => o.id && !deletedSet.has(String(o.id).trim())
          );

          // One-time seamless bootstrap: if internal server store is empty but ERP has existing local orders, seed them once
          if (remoteClean.length === 0 && localClean.length > 0 && !isDemoMode()) {
            void pushBulkPortalOrdersToServer(localClean);
          }

          const localPending = localClean.filter((o) => pendingSyncSet.has(String(o.id).trim()));
          if (localPending.length > 0 && !isDemoMode()) {
            Promise.all(
              localPending.map((ord) =>
                savePortalOrderToServer(ord)
                  .then((sRes) => {
                    if (sRes.success && sRes.cloudSynced !== false) {
                      confirmCloudSync('mitra_orders', [ord.id]);
                    }
                  })
                  .catch(() => {})
              )
            );
          }

          const merged = mergeMitraOrdersMonotonic(
            mergeMitraOrdersMonotonic(localClean, remoteClean),
            localPending
          );
          const trxRecon = reconcileMitraOrdersWithTransactions(merged, transactionsRef.current);
          const authoritative = trxRecon.nextOrders;
          if (trxRecon.reconciledOrders.length > 0 && !isDemoMode()) {
            markIdsPendingSync(
              'mitra_orders',
              trxRecon.reconciledOrders.map((o) => o.id)
            );
            trxRecon.reconciledOrders.forEach((repaired) => {
              savePortalOrderToServer(repaired)
                .then((sRes) => {
                  if (sRes.success && sRes.cloudSynced !== false) {
                    confirmCloudSync('mitra_orders', [repaired.id]);
                  }
                })
                .catch(() => {});
            });
          }
          setMitraOrders(authoritative);
          persistMitraOrdersNow(authoritative);
          markInitialCloudSyncCompleted('mitra_orders');
        }
      })();

      if (disconnectPortalOrdersWs) {
        disconnectPortalOrdersWs();
      }
      disconnectPortalOrdersWs = connectPortalSyncWebSocket({
        onOrderUpdated: (incomingOrd) => {
          if (!incomingOrd?.id || getDeletedIdsSet('mitra_orders').has(incomingOrd.id)) return;
          setMitraOrders((prev) => {
            const exists = prev.find((o) => o.id === incomingOrd.id);
            if (exists && getPendingSyncIdsSet('mitra_orders').has(incomingOrd.id)) {
              const localTs = new Date(exists.updatedAt || exists.createdAt || 0).getTime();
              const remoteTs = new Date(incomingOrd.updatedAt || incomingOrd.createdAt || 0).getTime();
              if (localTs >= remoteTs) return prev;
            }
            const mergedOrd = exists ? mergeSingleMitraOrder(exists, incomingOrd) : incomingOrd;
            const next = exists
              ? prev.map((o) => (o.id === incomingOrd.id ? mergedOrd : o))
              : [mergedOrd, ...prev];
            const reconciled = reconcileMitraOrdersWithTransactions(next, transactionsRef.current).nextOrders;
            persistMitraOrdersNow(reconciled);
            return reconciled;
          });
        },
        onOrdersSynced: () => {
          fetchPortalOrdersFromServer().then((res) => {
            if (!res.data || cancelledMitraOrderEffect) return;
            const deletedSet = getDeletedIdsSet('mitra_orders');
            const remoteClean = res.data.filter((o) => o.id && !deletedSet.has(String(o.id).trim()));
            setMitraOrders((prev) => {
              const merged = mergeMitraOrdersMonotonic(prev, remoteClean);
              const reconciled = reconcileMitraOrdersWithTransactions(merged, transactionsRef.current).nextOrders;
              persistMitraOrdersNow(reconciled);
              return reconciled;
            });
          });
        },
        onOrderDeleted: (delId) => {
          const cleanId = String(delId || '').trim();
          if (!cleanId) return;
          recordRemoteDeletedId('mitra_orders', cleanId);
          setMitraOrders((prev) => {
            const next = prev.filter((o) => o.id !== cleanId);
            persistMitraOrdersNow(next);
            return next;
          });
        },
        onMitraUpdated: (incomingMitra) => {
          if (!incomingMitra?.id || getDeletedIdsSet('mitra').has(incomingMitra.id)) return;
          setMitraList((prev) => {
            const exists = prev.find((m) => m.id === incomingMitra.id);
            const next = exists
              ? prev.map((m) => (m.id === incomingMitra.id ? { ...m, ...incomingMitra } : m))
              : [incomingMitra, ...prev];
            persistMitraListNow(next);
            return next;
          });
        },
        onOnlineRegUpdated: (incomingReg) => {
          if (!incomingReg?.id) return;
          setOnlineRegistrations((prev) => {
            const exists = prev.some(
              (r) => r.id === incomingReg.id || r.bookingCode === incomingReg.bookingCode
            );
            return exists
              ? prev.map((r) =>
                  r.id === incomingReg.id || r.bookingCode === incomingReg.bookingCode
                    ? incomingReg
                    : r
                )
              : [incomingReg, ...prev];
          });
        },
        onOnlineRegDeleted: (delId) => {
          setOnlineRegistrations((prev) => prev.filter((r) => r.id !== delId));
        },
        onPatientRegistered: (incomingPatient) => {
          if (!incomingPatient?.id) return;
          setPatients((prev) => mergePatientLists([incomingPatient], prev));
        },
        onFacilityUpdated: () => {
          fetchFacilityProfileFromServer().then((srvProfile) => {
            if (!srvProfile || effectDisposed || isDemoMode()) return;
            const applied = applyRemoteFacilityProfiles(srvProfile as any);
            if (applied.rolePermissions) setRolePermissions(applied.rolePermissions);
            if (applied.changed) syncAppStatesFromProfiles();
          });
        },
        onPromoUpdated: () => {
          fetchPortalPromosDiscountsFromServer().then((bridge) => {
            if (!bridge || effectDisposed || isDemoMode()) return;
            if (bridge.discounts.length > 0) setSalesDiscounts(bridge.discounts);
            if (bridge.promos.length > 0) setPromoAds(bridge.promos);
          });
        },
        onAttendanceUpdated: (incomingAtt) => {
          if (!incomingAtt?.id) return;
          const updatedList = mergeIncomingAttendanceRecord(incomingAtt);
          setGlobalAttendanceRecords(updatedList);
        }
      });
    };

    // 9. Initial Inbound Sync & Realtime: Pull Riwayat Skrining Resep & Antrean E-Resep dari Supabase
    const startPrescriptionsSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      // Step 1: Replay any pending cloud deletes FIRST so deleted rows never reappear
      const pendingDeleteRxIds = getPendingDeleteIds('prescriptions');
      if (pendingDeleteRxIds.length > 0 && !isDemoMode()) {
        const delRes = await deletePrescriptionsFromSupabase(pendingDeleteRxIds).catch((err) => ({
          success: false,
          error: err?.message || String(err)
        }));
        if (cancelledPrescriptionEffect) return;
        if (delRes.success) {
          confirmCloudDeletes('prescriptions', pendingDeleteRxIds);
        }
      }

      const res = await fetchPrescriptionsFromSupabase();
      if (cancelledPrescriptionEffect) return;

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedRxSet = getDeletedIdsSet('prescriptions');
        const pendingSyncRxSet = getPendingSyncIdsSet('prescriptions');
        const remoteAll = res.data || [];

        // If any locally deleted ID still exists remotely, trigger cleanup delete in background
        const stubbornDeletedRemoteIds = remoteAll
          .filter((rx) => rx.id && deletedRxSet.has(String(rx.id).trim()))
          .map((rx) => String(rx.id).trim());
        if (stubbornDeletedRemoteIds.length > 0) {
          deletePrescriptionsFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('prescriptions', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedRxSet.has(String(rx.id).trim())
        );
        const remoteIds = new Set(remoteClean.map((rx) => String(rx.id).trim()));
        const syncedOnceBefore = hasCompletedInitialCloudSync('prescriptions');

        const localValid = prescriptionsRef.current.filter(
          (rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedRxSet.has(String(rx.id).trim())
        );
        const localToUpload = localValid.filter((rx) => {
          const cleanId = String(rx.id).trim();
          if (pendingSyncRxSet.has(cleanId)) return true;
          if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
          return false;
        });

        if (localToUpload.length > 0) {
          seedPrescriptionsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'prescriptions',
                  localToUpload.map((rx) => String(rx.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, EPrescription>();
        remoteClean.forEach((rx) => map.set(String(rx.id).trim(), rx));
        localToUpload.forEach((rx) => {
          const cleanId = String(rx.id).trim();
          if (!map.has(cleanId) || pendingSyncRxSet.has(cleanId)) {
            map.set(cleanId, rx);
          }
        });
        const authoritative = Array.from(map.values());
        setPrescriptions(authoritative);
        persistPrescriptionsNow(authoritative);
        markInitialCloudSyncCompleted('prescriptions');
      }
    })();

      prescriptionChannel = subscribePrescriptionsRealtime(
        (newRx) => {
          const cleanId = String(newRx.id || '').trim();
          if (!cleanId || isDemoPrescriptionId(cleanId)) return;
          if (getDeletedIdsSet('prescriptions').has(cleanId)) return;
          setPrescriptions((prev) => {
            const next = prev.some((p) => String(p.id).trim() === cleanId)
              ? prev.map((p) => (String(p.id).trim() === cleanId ? newRx : p))
              : [newRx, ...prev];
            persistPrescriptionsNow(next);
            return next;
          });
        },
        (updatedRx) => {
          const cleanId = String(updatedRx.id || '').trim();
          if (!cleanId || isDemoPrescriptionId(cleanId)) return;
          if (getDeletedIdsSet('prescriptions').has(cleanId)) return;
          setPrescriptions((prev) => {
            const next = prev.some((p) => String(p.id).trim() === cleanId)
              ? prev.map((p) => (String(p.id).trim() === cleanId ? updatedRx : p))
              : [updatedRx, ...prev];
            persistPrescriptionsNow(next);
            return next;
          });
        },
        (deletedId) => {
          const cleanId = String(deletedId || '').trim();
          if (!cleanId) return;
          recordRemoteDeletedId('prescriptions', cleanId);
          setPrescriptions((prev) => {
            const next = prev.filter((p) => String(p.id).trim() !== cleanId);
            persistPrescriptionsNow(next);
            return next;
          });
        }
      );
    };

    // 10b. Zero-Supabase First: Diskon & Promo Portal via Server Internal (live via /ws/portal-sync, 0% Realtime Supabase)
    const startPromoDiscountSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        const deletedSet = getDeletedIdsSet('discounts_promos');
        const bridge = await fetchPortalPromosDiscountsFromServer();
        if (cancelledPromoDiscountEffect || isDemoMode()) return;
        if (bridge && (bridge.discounts.length > 0 || bridge.promos.length > 0)) {
          setSalesDiscounts(bridge.discounts.filter((d) => d.id && !deletedSet.has(d.id)));
          setPromoAds(bridge.promos.filter((p) => p.id && !deletedSet.has(p.id)));
          markBootDomainSynced('discounts_promos');
          return;
        }
        // One-time fallback to Supabase only if server internal store is empty
        const skipInitialPromoFetch =
          isBootDomainFresh('discounts_promos', 900_000) &&
          hasCompletedInitialCloudSync('discounts_promos') &&
          (salesDiscountsRef.current.length > 0 || promoAdsRef.current.length > 0);
        if (skipInitialPromoFetch) return;
        const res = await fetchDiscountsPromosFromSupabase();
        if (cancelledPromoDiscountEffect || isDemoMode()) return;
        setPromoDiscountNeedsTableSetup(Boolean(res.needsTableSetup));
        if (!res.error) {
          const remoteDiscounts = res.discounts.filter((d) => d.id && !deletedSet.has(d.id));
          const remotePromos = res.promos.filter((p) => p.id && !deletedSet.has(p.id));
          if (remoteDiscounts.length > 0) setSalesDiscounts(remoteDiscounts);
          if (remotePromos.length > 0) setPromoAds(remotePromos);
          markInitialCloudSyncCompleted('discounts_promos');
          markBootDomainSynced('discounts_promos');
        }
      })();
    };

    // 10c-fee. Initial Inbound Sync: Pengaturan Tarif & Jasa Medis (low-churn config, NO Supabase Realtime)
    const startFeeConfigSync = () => {
      if (effectDisposed || isDemoMode()) return;
      fetchFeeConfigFromSupabase().then((res) => {
        if (cancelledFeeConfigEffect || isDemoMode()) return;
        setFeeConfigNeedsTableSetup(Boolean(res.needsTableSetup));
        if (res.data) {
          setFeeConfig(res.data);
          if (res.data.payrollConfig) {
            try {
              demoSetItem('latisha_payroll_overtime_config', JSON.stringify(res.data.payrollConfig));
            } catch {}
          }
        } else if (res.isEmpty) {
          syncFeeConfigToSupabase(feeConfig, userName)
            .then((seedRes) => {
              if (!cancelledFeeConfigEffect && seedRes.needsTableSetup) {
                setFeeConfigNeedsTableSetup(true);
              }
            })
            .catch(() => {});
        }
      });
    };

    // 10c-ledger. Initial Inbound Sync & Realtime: Ledger Fee Petugas POS (log_fee_petugas, tombstone-safe + replay pending deletes)
    const startFeeLedgerSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;

      // Step 1: Replay pending transaction-scoped & entry-scoped fee deletes FIRST
      const pendingTrxDeletes = getPendingDeleteFeeLedgerTrxIds();
      if (pendingTrxDeletes.length > 0) {
        const delTrxRes = await deleteFeeLedgerByTransactionsInSupabase(pendingTrxDeletes).catch(() => ({
          success: false,
          needsTableSetup: false
        }));
        if (cancelledFeeLedgerEffect || isDemoMode()) return;
        if (delTrxRes.success) {
          confirmFeeLedgerTrxDeletes(pendingTrxDeletes);
        }
      }
      const pendingFeeDeletes = getPendingDeleteIds('fee_ledger');
      if (pendingFeeDeletes.length > 0) {
        const delIdRes = await deleteFeeLedgerByIdsInSupabase(pendingFeeDeletes).catch(() => ({
          success: false,
          needsTableSetup: false
        }));
        if (cancelledFeeLedgerEffect || isDemoMode()) return;
        if (delIdRes.success) {
          confirmCloudDeletes('fee_ledger', pendingFeeDeletes);
        }
      }

      const res = await fetchFeeLedgerFromSupabase();
      if (cancelledFeeLedgerEffect || isDemoMode()) return;
      setFeeLedgerNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedFeeSet = getDeletedIdsSet('fee_ledger');
        const deletedTrxSet = getDeletedIdsSet('transactions');
        const pendingSyncFeeSet = getPendingSyncIdsSet('fee_ledger');
        const pendingSyncTrxSet = getPendingSyncIdsSet('transactions');
        const trxIsAuthoritative = transactionsAuthoritativeRef.current;
        const activeTrxIds = new Set(
          transactionsRef.current
            .filter((t) => t?.id && !deletedTrxSet.has(String(t.id).trim()))
            .map((t) => String(t.id).trim())
        );

        const remoteAll = res.data || [];
        const stubbornDeletedIds: string[] = [];
        const orphanTrxIdsToClean = new Set<string>();
        remoteAll.forEach((e) => {
          const cleanId = String(e?.id || '').trim();
          const cleanTrxId = String(e?.transaction_id || '').trim();
          if (!cleanId || isDemoFeeLedgerId(cleanId)) return;
          const isDeleted =
            deletedFeeSet.has(cleanId) || (cleanTrxId !== '' && deletedTrxSet.has(cleanTrxId));
          const isOrphan =
            trxIsAuthoritative &&
            !isOvertimeMealLedgerEntry(e) &&
            (!cleanTrxId || (!activeTrxIds.has(cleanTrxId) && !pendingSyncTrxSet.has(cleanTrxId)));
          if (isDeleted || isOrphan) {
            stubbornDeletedIds.push(cleanId);
            if (cleanTrxId) orphanTrxIdsToClean.add(cleanTrxId);
          }
        });

        if (stubbornDeletedIds.length > 0) {
          if (orphanTrxIdsToClean.size > 0) {
            deleteFeeLedgerByTransactionsInSupabase(Array.from(orphanTrxIdsToClean))
              .then((cleanupRes) => {
                if (cleanupRes.success) {
                  confirmFeeLedgerTrxDeletes(Array.from(orphanTrxIdsToClean));
                  confirmCloudDeletes('fee_ledger', stubbornDeletedIds);
                }
              })
              .catch(() => {});
          } else {
            deleteFeeLedgerByIdsInSupabase(stubbornDeletedIds)
              .then((cleanupRes) => {
                if (cleanupRes.success) {
                  confirmCloudDeletes('fee_ledger', stubbornDeletedIds);
                }
              })
              .catch(() => {});
          }
        }

        const remoteClean = remoteAll.filter((e) => {
          const cleanId = String(e?.id || '').trim();
          const cleanTrxId = String(e?.transaction_id || '').trim();
          if (!cleanId || isDemoFeeLedgerId(cleanId)) return false;
          if (deletedFeeSet.has(cleanId) || (cleanTrxId && deletedTrxSet.has(cleanTrxId))) return false;
          if (
            trxIsAuthoritative &&
            !isOvertimeMealLedgerEntry(e) &&
            (!cleanTrxId || (!activeTrxIds.has(cleanTrxId) && !pendingSyncTrxSet.has(cleanTrxId)))
          ) {
            return false;
          }
          return true;
        });

        const localClean = feeLedgerRef.current.filter((e) => {
          const cleanId = String(e?.id || '').trim();
          const cleanTrxId = String(e?.transaction_id || '').trim();
          if (!cleanId || isDemoFeeLedgerId(cleanId)) return false;
          if (deletedFeeSet.has(cleanId) || (cleanTrxId && deletedTrxSet.has(cleanTrxId))) return false;
          if (
            trxIsAuthoritative &&
            !isOvertimeMealLedgerEntry(e) &&
            (!cleanTrxId || (!activeTrxIds.has(cleanTrxId) && !pendingSyncTrxSet.has(cleanTrxId)))
          ) {
            return false;
          }
          return true;
        });

        const localToUpload = localClean.filter((e) => pendingSyncFeeSet.has(String(e.id).trim()));
        if (localToUpload.length > 0) {
          upsertFeeLedgerEntriesToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'fee_ledger',
                  localToUpload.map((e) => String(e.id).trim())
                );
              }
            })
            .catch(() => {});
        }

        const mergedMap = new Map<string, StaffFeeLedgerEntry>();
        remoteClean.forEach((e) => mergedMap.set(e.id, e));
        localToUpload.forEach((e) => mergedMap.set(e.id, e));
        const merged = Array.from(mergedMap.values()).sort((a, b) =>
          (b.created_at || b.transaction_date).localeCompare(a.created_at || a.transaction_date)
        );
        setFeeLedger(merged);
        persistFeeLedgerNow(merged);
        markInitialCloudSyncCompleted('fee_ledger');
      }
    })();

      feeLedgerChannel = subscribeFeeLedgerRealtime(
        (remoteEntry) => {
          if (isDemoMode() || !remoteEntry?.id || isDemoFeeLedgerId(remoteEntry.id)) return;
          const cleanId = String(remoteEntry.id).trim();
          const cleanTrxId = String(remoteEntry.transaction_id || '').trim();
          if (
            getDeletedIdsSet('fee_ledger').has(cleanId) ||
            (cleanTrxId && getDeletedIdsSet('transactions').has(cleanTrxId))
          ) {
            return;
          }
          if (
            transactionsAuthoritativeRef.current &&
            (!cleanTrxId ||
              (!transactionsRef.current.some((t) => t.id === cleanTrxId) &&
                !getPendingSyncIdsSet('transactions').has(cleanTrxId)))
          ) {
            return;
          }
          setFeeLedger((prev) => {
            const exists = prev.some((item) => item.id === cleanId);
            const next = exists
              ? prev.map((item) => (item.id === cleanId ? remoteEntry : item))
              : [remoteEntry, ...prev];
            persistFeeLedgerNow(next);
            return next;
          });
        },
        (deletedId) => {
          const cleanId = String(deletedId || '').trim();
          if (isDemoMode() || !cleanId) return;
          recordRemoteDeletedId('fee_ledger', cleanId);
          setFeeLedger((prev) => {
            const next = prev.filter((item) => item.id !== cleanId);
            persistFeeLedgerNow(next);
            return next;
          });
        }
      );
    };

    // 10. Initial Inbound Sync & Realtime: Pull Master Data Mitra dari Supabase (tombstone-safe + replay pending deletes)
    const startMitraSync = () => {
      if (effectDisposed || isDemoMode()) return;
      const skipInitialMitraFetch =
        isBootDomainFresh('mitra', 900_000) &&
        hasCompletedInitialCloudSync('mitra') &&
        mitraListRef.current.length > 0 &&
        getPendingDeleteIds('mitra').length === 0 &&
        getPendingSyncIdsSet('mitra').size === 0;
      if (!skipInitialMitraFetch) {
        (async () => {
      const demoMitraIds = ['MTR-001', 'MTR-002', 'MTR-003'];
      const pendingDeleteMitraIds = getPendingDeleteIds('mitra');
      if (pendingDeleteMitraIds.length > 0 && !isDemoMode()) {
        for (const delId of pendingDeleteMitraIds) {
          const delRes = await deleteMitraFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledMitraEffect) return;
          if (delRes.success) confirmCloudDeletes('mitra', [delId]);
        }
      }
      const [res, bridgeItems] = await Promise.all([
        fetchMitraFromSupabase(),
        fetchMitraFromServerBridge()
      ]);
      if (cancelledMitraEffect) return;
      if (!res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('mitra');
        const pendingSyncSet = getPendingSyncIdsSet('mitra');
        const syncedOnceBefore = hasCompletedInitialCloudSync('mitra');
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((m) => m.id && deletedSet.has(String(m.id).trim()))
          .map((m) => String(m.id).trim());
        if (stubbornIds.length > 0 && !isDemoMode()) {
          Promise.all(
            stubbornIds.map((sid) =>
              deleteMitraFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('mitra', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter(
          (m) => m.id && !demoMitraIds.includes(m.id) && !deletedSet.has(String(m.id).trim())
        );
        const bridgeClean: Mitra[] = (Array.isArray(bridgeItems) ? bridgeItems : []).filter(
          (m: any) => m?.id && !demoMitraIds.includes(String(m.id)) && !deletedSet.has(String(m.id).trim())
        );
        const bridgeMap = new Map<string, Mitra>();
        bridgeClean.forEach((m) => bridgeMap.set(String(m.id).trim(), m));

        const remoteIds = new Set(remoteClean.map((m) => String(m.id).trim()));
        const localValid = mitraListRef.current.filter(
          (m) => m.id && !demoMitraIds.includes(m.id) && !deletedSet.has(String(m.id).trim())
        );
        const localMitraMap = new Map<string, Mitra>();
        localValid.forEach((m) => localMitraMap.set(String(m.id).trim(), m));

        const bridgeOnlyToUpload = bridgeClean.filter((m) => !remoteIds.has(String(m.id).trim()));
        const localToUpload = localValid.filter((m) => {
          const cleanId = String(m.id).trim();
          if (pendingSyncSet.has(cleanId)) return true;
          if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
          return false;
        });
        const allToUpload = [
          ...localToUpload,
          ...bridgeOnlyToUpload.filter((bm) => !localToUpload.some((lm) => lm.id === bm.id))
        ];
        if (allToUpload.length > 0 && !isDemoMode()) {
          seedMitraToSupabase(allToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'mitra',
                  allToUpload.map((m) => String(m.id).trim())
                );
              }
            })
            .catch(() => {});
        }
        const map = new Map<string, Mitra>();
        remoteClean.forEach((m) => {
          const cleanId = String(m.id).trim();
          const localMatch = localMitraMap.get(cleanId);
          const bridgeMatch = bridgeMap.get(cleanId);
          const cached = getCachedMitraLicenseFile(cleanId);
          const resolvedUrl =
            m.licenseFileUrl || bridgeMatch?.licenseFileUrl || localMatch?.licenseFileUrl || cached?.dataUrl;
          const resolvedName =
            m.licenseFileName || bridgeMatch?.licenseFileName || localMatch?.licenseFileName || cached?.fileName;
          const resolvedType =
            m.licenseFileType || bridgeMatch?.licenseFileType || localMatch?.licenseFileType || cached?.fileType;
          const resolvedUploadedAt =
            m.licenseUploadedAt || bridgeMatch?.licenseUploadedAt || localMatch?.licenseUploadedAt || cached?.uploadedAt;
          if (resolvedUrl && resolvedUrl.startsWith('data:')) {
            cacheMitraLicenseFile(cleanId, {
              dataUrl: resolvedUrl,
              fileName: resolvedName || 'izin-fasilitas',
              fileType: resolvedType || '',
              uploadedAt: resolvedUploadedAt || new Date().toISOString()
            });
          }
          map.set(cleanId, {
            ...m,
            licenseFileUrl: resolvedUrl,
            licenseFileName: resolvedName,
            licenseFileType: resolvedType,
            licenseUploadedAt: resolvedUploadedAt,
            validationStatus: m.validationStatus || bridgeMatch?.validationStatus || localMatch?.validationStatus,
            registrationSource: m.registrationSource || bridgeMatch?.registrationSource || localMatch?.registrationSource,
            validatedAt: m.validatedAt || bridgeMatch?.validatedAt || localMatch?.validatedAt,
            validatedBy: m.validatedBy || bridgeMatch?.validatedBy || localMatch?.validatedBy,
            rejectionReason: m.rejectionReason ?? bridgeMatch?.rejectionReason ?? localMatch?.rejectionReason
          });
        });
        bridgeOnlyToUpload.forEach((m) => {
          const cleanId = String(m.id).trim();
          if (!map.has(cleanId)) map.set(cleanId, m);
        });
        localToUpload.forEach((m) => {
          const cleanId = String(m.id).trim();
          if (!map.has(cleanId) || pendingSyncSet.has(cleanId)) map.set(cleanId, m);
        });
        const authoritative = Array.from(map.values());
        setMitraList(authoritative);
        persistMitraListNow(authoritative);
        markInitialCloudSyncCompleted('mitra');
        markBootDomainSynced('mitra');
      } else if (Array.isArray(bridgeItems) && bridgeItems.length > 0) {
        const deletedSet = getDeletedIdsSet('mitra');
        const bridgeClean: Mitra[] = bridgeItems.filter(
          (m: any) => m?.id && !demoMitraIds.includes(String(m.id)) && !deletedSet.has(String(m.id).trim())
        );
        if (bridgeClean.length > 0) {
          setMitraList((prev) => {
            const merged = new Map<string, Mitra>();
            prev.forEach((m) => merged.set(m.id, m));
            bridgeClean.forEach((m) => {
              if (!merged.has(m.id)) merged.set(m.id, m);
            });
            const next = Array.from(merged.values());
            persistMitraListNow(next);
            return next;
          });
        }
      }
        })();
      }
    };

    // 7d. Sync Master Data Supplier & PBF (on-demand, NO persistent Supabase Realtime)
    const startSuppliersSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;
      const pendingDeleteSupplierIds = getPendingDeleteIds('suppliers');
      if (pendingDeleteSupplierIds.length > 0) {
        for (const delId of pendingDeleteSupplierIds) {
          const delRes = await deleteSupplierFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledSupplierEffect || isDemoMode()) return;
          if (delRes.success) confirmCloudDeletes('suppliers', [delId]);
        }
      }

      const res = await fetchSuppliersFromSupabase();
      if (cancelledSupplierEffect || isDemoMode()) return;
      setSuppliersNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('suppliers');
        const pendingSyncSet = getPendingSyncIdsSet('suppliers');
        const syncedOnceBefore = hasCompletedInitialCloudSync('suppliers');
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((s) => s.id && deletedSet.has(String(s.id).trim()))
          .map((s) => String(s.id).trim());
        if (stubbornIds.length > 0) {
          Promise.all(
            stubbornIds.map((sid) =>
              deleteSupplierFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('suppliers', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter(
          (s) => s.id && !isDemoSupplierId(s.id) && !deletedSet.has(String(s.id).trim())
        );
        const remoteIds = new Set(remoteClean.map((s) => String(s.id).trim()));
        const localValid = suppliersRef.current.filter(
          (s) => s.id && !isDemoSupplierId(s.id) && !deletedSet.has(String(s.id).trim())
        );
        const localToUpload = localValid.filter((s) => {
          const cleanId = String(s.id).trim();
          if (pendingSyncSet.has(cleanId)) return true;
          if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
          return false;
        });
        if (localToUpload.length > 0) {
          seedSuppliersToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'suppliers',
                  localToUpload.map((s) => String(s.id).trim())
                );
              }
            })
            .catch(() => {});
        }
        const map = new Map<string, Supplier>();
        remoteClean.forEach((s) => map.set(String(s.id).trim(), s));
        localToUpload.forEach((s) => {
          const cleanId = String(s.id).trim();
          if (!map.has(cleanId) || pendingSyncSet.has(cleanId)) map.set(cleanId, s);
        });
        const authoritative = Array.from(map.values());
        setSuppliers(authoritative);
        persistSuppliersNow(authoritative);
        markInitialCloudSyncCompleted('suppliers');
      }
    })();
    };

    // 10c. Initial Inbound Sync: Pull Multi-Cabang (15-min TTL cache, NO persistent Supabase Realtime)
    const startBranchesSync = () => {
      if (effectDisposed || isDemoMode()) return;
      const attachBranchRealtime = () => {};

      const skipInitialBranchFetch =
        isBootDomainFresh('branches', 900_000) &&
        hasCompletedInitialCloudSync('branches') &&
        branchesRef.current.length > 0 &&
        getPendingDeleteIds('branches').length === 0 &&
        getPendingSyncIdsSet('branches').size === 0;

      if (skipInitialBranchFetch) {
        return;
      }

      (async () => {
      if (isDemoMode()) return;
      const pendingDeleteBranchIds = getPendingDeleteIds('branches');
      if (pendingDeleteBranchIds.length > 0) {
        for (const delId of pendingDeleteBranchIds) {
          const delRes = await deleteBranchFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledBranchEffect || isDemoMode()) return;
          if (delRes.success) confirmCloudDeletes('branches', [delId]);
        }
      }

      const res = await fetchBranchesFromSupabase();
      if (cancelledBranchEffect || isDemoMode()) return;
      if (res.needsTableSetup) {
        setMultiCabangNeedsTableSetup(true);
      }

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('branches');
        const pendingSyncSet = getPendingSyncIdsSet('branches');
        const syncedOnceBefore = hasCompletedInitialCloudSync('branches');
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((b) => b.id && deletedSet.has(b.id))
          .map((b) => b.id);
        if (stubbornIds.length > 0) {
          Promise.all(
            stubbornIds.map((sid) =>
              deleteBranchFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('branches', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter(
          (b) => b.id && !isDemoBranchId(b.id) && !deletedSet.has(b.id)
        );
        const remoteIds = new Set(remoteClean.map((b) => b.id));
        const localValid = branchesRef.current.filter(
          (b) => b.id && !isDemoBranchId(b.id) && !deletedSet.has(b.id)
        );
        const localToUpload = localValid.filter(
          (b) => pendingSyncSet.has(b.id) || (!syncedOnceBefore && !remoteIds.has(b.id))
        );
        if (localToUpload.length > 0) {
          seedBranchesToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'branches',
                  localToUpload.map((b) => b.id)
                );
              }
            })
            .catch(() => {});
        }
        const map = new Map<string, Branch>();
        remoteClean.forEach((b) => map.set(b.id, b));
        localToUpload.forEach((b) => {
          if (!map.has(b.id) || pendingSyncSet.has(b.id)) map.set(b.id, b);
        });
        const merged = Array.from(map.values());
        if (merged.length > 0) {
          if (!merged.some((b) => b.isCentral)) {
            merged[0] = { ...merged[0], isCentral: true };
          }
          setBranches(merged);
          setCurrentBranch((curr) => merged.find((b) => b.id === curr.id) || merged[0] || curr);
        }
        markInitialCloudSyncCompleted('branches');
        markBootDomainSynced('branches');
      }

      if (!res.needsTableSetup && !cancelledBranchEffect) {
        attachBranchRealtime();
      }
    })();
    };

    const startBranchTransfersSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;
      const pendingDeleteTrfIds = getPendingDeleteIds('branch_transfers');
      if (pendingDeleteTrfIds.length > 0) {
        for (const delId of pendingDeleteTrfIds) {
          const delRes = await deleteBranchTransferFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledBranchEffect || isDemoMode()) return;
          if (delRes.success) confirmCloudDeletes('branch_transfers', [delId]);
        }
      }

      const res = await fetchBranchTransfersFromSupabase();
      if (cancelledBranchEffect || isDemoMode()) return;
      if (res.needsTableSetup) {
        setMultiCabangNeedsTableSetup(true);
      }

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('branch_transfers');
        const pendingSyncSet = getPendingSyncIdsSet('branch_transfers');
        const syncedOnceBefore = hasCompletedInitialCloudSync('branch_transfers');
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((t) => t.id && deletedSet.has(t.id))
          .map((t) => t.id);
        if (stubbornIds.length > 0) {
          Promise.all(
            stubbornIds.map((sid) =>
              deleteBranchTransferFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('branch_transfers', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter(
          (t) => t.id && !isDemoTransferId(t.id) && !deletedSet.has(t.id)
        );
        const remoteIds = new Set(remoteClean.map((t) => t.id));
        const localValid = transfersRef.current.filter(
          (t) => t.id && !isDemoTransferId(t.id) && !deletedSet.has(t.id)
        );
        const localToUpload = localValid.filter(
          (t) => pendingSyncSet.has(t.id) || (!syncedOnceBefore && !remoteIds.has(t.id))
        );
        if (localToUpload.length > 0) {
          seedBranchTransfersToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'branch_transfers',
                  localToUpload.map((t) => t.id)
                );
              }
            })
            .catch(() => {});
        }
        const map = new Map<string, StockTransfer>();
        remoteClean.forEach((t) => map.set(t.id, t));
        localToUpload.forEach((t) => {
          if (!map.has(t.id) || pendingSyncSet.has(t.id)) map.set(t.id, t);
        });
        setTransfers(Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date)));
        markInitialCloudSyncCompleted('branch_transfers');
      }

      if (!res.needsTableSetup && !cancelledBranchEffect) {
        branchTransferChannel = subscribeBranchTransfersRealtime(
          (newTrf) => {
            if (isDemoMode() || isDemoTransferId(newTrf.id)) return;
            if (getDeletedIdsSet('branch_transfers').has(newTrf.id)) return;
            setTransfers((prev) => {
              if (prev.some((t) => t.id === newTrf.id)) {
                return prev.map((t) => (t.id === newTrf.id ? newTrf : t));
              }
              return [newTrf, ...prev];
            });
          },
          (updatedTrf) => {
            if (isDemoMode() || isDemoTransferId(updatedTrf.id)) return;
            if (getDeletedIdsSet('branch_transfers').has(updatedTrf.id)) return;
            setTransfers((prev) => prev.map((t) => (t.id === updatedTrf.id ? updatedTrf : t)));
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('branch_transfers', delId);
            setTransfers((prev) => prev.filter((t) => t.id !== delId));
          }
        );
      }
    })();
    };

    // 10d. Initial Inbound Sync & Safe Realtime: Pull Riwayat Shift Kasir (riwayat_shift_kasir) dari Supabase
    const startCashierShiftsSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;

      // Step 1: Replay any pending clear-all or individual cloud deletes FIRST
      if (isClearAllPending('cashier_shifts')) {
        const pendingIds = getPendingDeleteIds('cashier_shifts');
        const clearRes = await clearCashierShiftsFromSupabase(pendingIds).catch((err) => ({
          success: false,
          error: err?.message || String(err)
        }));
        if (cancelledShiftEffect || isDemoMode()) return;
        if (clearRes.success) {
          confirmCloudDeletes('cashier_shifts', pendingIds);
          setClearAllPending('cashier_shifts', false);
        }
      } else {
        const pendingDeleteIds = getPendingDeleteIds('cashier_shifts');
        if (pendingDeleteIds.length > 0) {
          const delRes = await deleteCashierShiftsFromSupabase(pendingDeleteIds).catch((err) => ({
            success: false,
            error: err?.message || String(err)
          }));
          if (cancelledShiftEffect || isDemoMode()) return;
          if (delRes.success) {
            confirmCloudDeletes('cashier_shifts', pendingDeleteIds);
          }
        }
      }

      const res = await fetchCashierShiftsFromSupabase();
      if (cancelledShiftEffect || isDemoMode()) return;
      setCashierShiftsNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('cashier_shifts');
        const pendingSyncSet = getPendingSyncIdsSet('cashier_shifts');
        const remoteAll = res.data || [];

        // If any locally deleted shift still exists remotely, trigger background cleanup
        const stubbornDeletedRemoteIds = remoteAll
          .filter((s) => deletedSet.has(s.id))
          .map((s) => s.id);
        if (stubbornDeletedRemoteIds.length > 0) {
          deleteCashierShiftsFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('cashier_shifts', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (s) => s.id && !isDemoCashierShiftId(s.id) && !deletedSet.has(s.id)
        );
        const remoteIds = new Set(remoteClean.map((s) => s.id));
        const syncedOnceBefore = hasCompletedInitialCloudSync('cashier_shifts');

        const currentLocalShifts = cashierShiftsRef.current
          .filter((s) => s.id && !isDemoCashierShiftId(s.id) && !deletedSet.has(s.id))
          .map((s) => applyApprovedShiftLock(s).shift);
        const localById = new Map<string, CashierShiftSession>();
        currentLocalShifts.forEach((s) => localById.set(s.id, s));

        const map = new Map<string, CashierShiftSession>();
        const reconciledToUpload: CashierShiftSession[] = [];

        remoteClean.forEach((remoteShift) => {
          const existingLocal = localById.get(remoteShift.id);
          const { shift: mergedShift, needsCloudReconcile } = mergeCashierShiftPreservingApproval(
            remoteShift,
            existingLocal
          );
          map.set(mergedShift.id, mergedShift);
          if (needsCloudReconcile) {
            reconciledToUpload.push(mergedShift);
          }
        });

        const localToUploadMap = new Map<string, CashierShiftSession>();
        currentLocalShifts.forEach((s) => {
          if (pendingSyncSet.has(s.id)) {
            const currentMerged = map.get(s.id);
            const preserved = currentMerged
              ? mergeCashierShiftPreservingApproval(s, currentMerged).shift
              : s;
            localToUploadMap.set(s.id, preserved);
            map.set(s.id, preserved);
          } else if (!syncedOnceBefore && res.isEmpty && !remoteIds.has(s.id)) {
            localToUploadMap.set(s.id, s);
            if (!map.has(s.id)) map.set(s.id, s);
          }
        });
        reconciledToUpload.forEach((s) => {
          localToUploadMap.set(s.id, s);
        });

        const localToUpload = Array.from(localToUploadMap.values());
        if (localToUpload.length > 0) {
          markIdsPendingSync(
            'cashier_shifts',
            localToUpload.map((s) => s.id)
          );
          seedCashierShiftsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'cashier_shifts',
                  localToUpload.map((s) => s.id)
                );
              }
            })
            .catch(() => {});
        }

        const authoritative = Array.from(map.values()).sort(
          (a, b) => (Number(b.openTimestamp) || 0) - (Number(a.openTimestamp) || 0)
        );
        setCashierShifts(authoritative);
        persistCashierShiftsNow(authoritative);
        markInitialCloudSyncCompleted('cashier_shifts');
      }

      if (!res.needsTableSetup && !cancelledShiftEffect) {
        cashierShiftChannel = subscribeCashierShiftsRealtime(
          (newShift) => {
            if (isDemoMode() || isDemoCashierShiftId(newShift.id)) return;
            if (getDeletedIdsSet('cashier_shifts').has(newShift.id)) return;
            let shiftToReconcile: CashierShiftSession | null = null;
            setCashierShifts((prev) => {
              const existing = prev.find((s) => s.id === newShift.id);
              const { shift: merged, needsCloudReconcile } = mergeCashierShiftPreservingApproval(
                newShift,
                existing
              );
              if (needsCloudReconcile) shiftToReconcile = merged;
              const next = existing
                ? prev.map((s) => (s.id === merged.id ? merged : s))
                : [merged, ...prev];
              persistCashierShiftsNow(next);
              return next;
            });
            if (shiftToReconcile) {
              const reconcileTarget = shiftToReconcile as CashierShiftSession;
              markIdsPendingSync('cashier_shifts', [reconcileTarget.id]);
              syncCashierShiftToSupabase(reconcileTarget)
                .then((syncRes) => {
                  if (syncRes.success) confirmCloudSync('cashier_shifts', [reconcileTarget.id]);
                })
                .catch(() => {});
            }
          },
          (updatedShift) => {
            if (isDemoMode() || isDemoCashierShiftId(updatedShift.id)) return;
            if (getDeletedIdsSet('cashier_shifts').has(updatedShift.id)) return;
            let shiftToReconcile: CashierShiftSession | null = null;
            setCashierShifts((prev) => {
              const existing = prev.find((s) => s.id === updatedShift.id);
              const { shift: merged, needsCloudReconcile } = mergeCashierShiftPreservingApproval(
                updatedShift,
                existing
              );
              if (needsCloudReconcile) shiftToReconcile = merged;
              const next = existing
                ? prev.map((s) => (s.id === merged.id ? merged : s))
                : [merged, ...prev];
              persistCashierShiftsNow(next);
              return next;
            });
            if (shiftToReconcile) {
              const reconcileTarget = shiftToReconcile as CashierShiftSession;
              markIdsPendingSync('cashier_shifts', [reconcileTarget.id]);
              syncCashierShiftToSupabase(reconcileTarget)
                .then((syncRes) => {
                  if (syncRes.success) confirmCloudSync('cashier_shifts', [reconcileTarget.id]);
                })
                .catch(() => {});
            }
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('cashier_shifts', delId);
            removeApprovedCashierShiftRecord(delId);
            setCashierShifts((prev) => {
              const next = prev.filter((s) => s.id !== delId);
              persistCashierShiftsNow(next);
              return next;
            });
          }
        );
      }
    })();
    };

    // 10e. Initial Inbound Sync & Safe Realtime: Pull Faktur Pembelian & Hutang PBF (faktur_pembelian, tombstone-safe)
    const startPurchaseInvoicesSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;
      const pendingDeleteInvIds = getPendingDeleteIds('purchase_invoices');
      if (pendingDeleteInvIds.length > 0) {
        for (const delId of pendingDeleteInvIds) {
          const delRes = await deletePurchaseInvoiceFromSupabase(delId).catch(() => ({ success: false }));
          if (cancelledPurchaseInvoiceEffect || isDemoMode()) return;
          if (delRes.success) confirmCloudDeletes('purchase_invoices', [delId]);
        }
      }

      const startInvEpoch = purchaseInvoicesMutationEpochRef.current;
      const res = await fetchPurchaseInvoicesFromSupabase();
      if (cancelledPurchaseInvoiceEffect || isDemoMode()) return;

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('purchase_invoices');
        const pendingSyncSet = getPendingSyncIdsSet('purchase_invoices');
        const syncedOnceBefore = hasCompletedInitialCloudSync('purchase_invoices');
        const epochChanged = purchaseInvoicesMutationEpochRef.current !== startInvEpoch;
        const remoteAll = res.data || [];

        const stubbornIds = remoteAll
          .filter((inv) => inv.id && deletedSet.has(inv.id))
          .map((inv) => inv.id);
        if (stubbornIds.length > 0) {
          Promise.all(
            stubbornIds.map((sid) =>
              deletePurchaseInvoiceFromSupabase(sid)
                .then((dRes) => {
                  if (dRes.success) confirmCloudDeletes('purchase_invoices', [sid]);
                })
                .catch(() => {})
            )
          );
        }

        const remoteClean = remoteAll.filter(
          (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedSet.has(inv.id)
        );
        const remoteIds = new Set(remoteClean.map((inv) => inv.id));
        const localValid = purchaseInvoicesRef.current.filter(
          (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedSet.has(inv.id)
        );
        const localToUpload = localValid.filter(
          (inv) =>
            pendingSyncSet.has(inv.id) ||
            (!syncedOnceBefore && !remoteIds.has(inv.id)) ||
            (epochChanged && !remoteIds.has(inv.id))
        );
        if (localToUpload.length > 0) {
          seedPurchaseInvoicesToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync(
                  'purchase_invoices',
                  localToUpload.map((inv) => inv.id)
                );
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, PurchaseInvoice>();
        remoteClean.forEach((inv) => map.set(inv.id, inv));
        localToUpload.forEach((inv) => {
          if (!map.has(inv.id) || pendingSyncSet.has(inv.id) || epochChanged) map.set(inv.id, inv);
        });
        const authoritative = Array.from(map.values()).sort((a, b) =>
          (b.date || '').localeCompare(a.date || '')
        );
        setPurchaseInvoices(authoritative);
        persistPurchaseInvoicesNow(authoritative);
        markInitialCloudSyncCompleted('purchase_invoices');
      }

      if (!res.needsTableSetup && !cancelledPurchaseInvoiceEffect) {
        purchaseInvoiceChannel = subscribePurchaseInvoicesRealtime(
          (newInv) => {
            if (isDemoMode() || isDemoPurchaseInvoiceId(newInv.id)) return;
            if (getDeletedIdsSet('purchase_invoices').has(newInv.id)) return;
            setPurchaseInvoices((prev) => {
              const next = prev.some((i) => i.id === newInv.id)
                ? prev.map((i) => (i.id === newInv.id ? newInv : i))
                : [newInv, ...prev];
              persistPurchaseInvoicesNow(next);
              return next;
            });
          },
          (updatedInv) => {
            if (isDemoMode() || isDemoPurchaseInvoiceId(updatedInv.id)) return;
            if (getDeletedIdsSet('purchase_invoices').has(updatedInv.id)) return;
            setPurchaseInvoices((prev) => {
              const next = prev.map((i) => (i.id === updatedInv.id ? updatedInv : i));
              persistPurchaseInvoicesNow(next);
              return next;
            });
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('purchase_invoices', delId);
            setPurchaseInvoices((prev) => {
              const next = prev.filter((i) => i.id !== delId);
              persistPurchaseInvoicesNow(next);
              return next;
            });
          }
        );
      }
    })();
    };

    // 10f. Initial Inbound Sync & Safe Realtime: Pull Pesanan Pembelian & Riwayat Surat Pesanan (surat_pesanan)
    const startPurchaseOrdersSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;

      const pendingDeleteIds = getPendingDeleteIds('purchase_orders');
      if (pendingDeleteIds.length > 0) {
        const delRes = await deletePurchaseOrdersFromSupabase(pendingDeleteIds).catch((err) => ({
          success: false,
          needsTableSetup: false,
          error: err?.message || String(err)
        }));
        if (cancelledPurchaseOrderEffect || isDemoMode()) return;
        if (delRes.success) {
          confirmCloudDeletes('purchase_orders', pendingDeleteIds);
        }
      }

      const startPoEpoch = purchaseOrdersMutationEpochRef.current;
      const res = await fetchPurchaseOrdersFromSupabase();
      if (cancelledPurchaseOrderEffect || isDemoMode()) return;
      setPurchaseOrdersNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('purchase_orders');
        const pendingSyncSet = getPendingSyncIdsSet('purchase_orders');
        const epochChanged = purchaseOrdersMutationEpochRef.current !== startPoEpoch;
        const remoteAll = res.data || [];

        const stubbornDeletedRemoteIds = remoteAll
          .filter((po) => deletedSet.has(po.id))
          .map((po) => po.id);
        if (stubbornDeletedRemoteIds.length > 0) {
          deletePurchaseOrdersFromSupabase(stubbornDeletedRemoteIds)
            .then((cleanupRes) => {
              if (cleanupRes.success) {
                confirmCloudDeletes('purchase_orders', stubbornDeletedRemoteIds);
              }
            })
            .catch(() => {});
        }

        const remoteClean = remoteAll.filter(
          (po) => po.id && !isDemoPurchaseOrderId(po.id) && !deletedSet.has(po.id)
        );
        const remoteMap = new Map<string, PurchaseOrder>();
        remoteClean.forEach((po) => remoteMap.set(po.id, po));
        const syncedOnceBefore = hasCompletedInitialCloudSync('purchase_orders');

        const currentLocalOrders = purchaseOrdersRef.current.filter(
          (po) => po.id && !isDemoPurchaseOrderId(po.id) && !deletedSet.has(po.id)
        );
        const localToUpload = currentLocalOrders.filter((po) => {
          const remoteVersion = remoteMap.get(po.id);
          if (pendingSyncSet.has(po.id)) return true;
          if (!remoteVersion && (res.isEmpty || !syncedOnceBefore || epochChanged)) return true;
          if (remoteVersion && isNewerIsoTimestamp(po.updatedAt, remoteVersion.updatedAt)) {
            return true;
          }
          return false;
        });

        let seedSucceeded = localToUpload.length === 0;
        if (localToUpload.length > 0) {
          const seedRes = await seedPurchaseOrdersToSupabase(localToUpload).catch((err) => ({
            success: false,
            count: 0,
            needsTableSetup: false,
            error: err?.message || String(err)
          }));
          if (cancelledPurchaseOrderEffect || isDemoMode()) return;
          if (seedRes.needsTableSetup) {
            setPurchaseOrdersNeedsTableSetup(true);
          }
          if (seedRes.success) {
            seedSucceeded = true;
            confirmCloudSync('purchase_orders', localToUpload.map((po) => po.id));
          }
        }

        // Re-read latest local state & registry flags after async seed in case user created/edited POs meanwhile
        const latestDeletedSet = getDeletedIdsSet('purchase_orders');
        const latestPendingSyncSet = getPendingSyncIdsSet('purchase_orders');
        const latestEpochChanged = purchaseOrdersMutationEpochRef.current !== startPoEpoch;
        const latestLocalOrders = purchaseOrdersRef.current.filter(
          (po) => po.id && !isDemoPurchaseOrderId(po.id) && !latestDeletedSet.has(po.id)
        );
        const uploadedIdsSet = new Set(localToUpload.map((po) => po.id));

        const map = new Map<string, PurchaseOrder>();
        remoteClean.forEach((po) => {
          if (!latestDeletedSet.has(po.id)) {
            map.set(po.id, po);
          }
        });
        latestLocalOrders.forEach((po) => {
          const remoteVersion = map.get(po.id);
          if (
            (!remoteVersion &&
              (latestPendingSyncSet.has(po.id) ||
                uploadedIdsSet.has(po.id) ||
                latestEpochChanged ||
                res.isEmpty ||
                !syncedOnceBefore)) ||
            (remoteVersion &&
              (latestPendingSyncSet.has(po.id) ||
                latestEpochChanged ||
                isNewerIsoTimestamp(po.updatedAt, remoteVersion.updatedAt)))
          ) {
            map.set(po.id, po);
          }
        });
        const authoritative = Array.from(map.values()).sort((a, b) =>
          `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
        );
        setPurchaseOrders(authoritative);
        persistPurchaseOrdersNow(authoritative);
        if (seedSucceeded) {
          markInitialCloudSyncCompleted('purchase_orders');
        }
      }

      if (!res.needsTableSetup && !cancelledPurchaseOrderEffect) {
        purchaseOrderChannel = subscribePurchaseOrdersRealtime(
          (newPo) => {
            if (isDemoMode() || isDemoPurchaseOrderId(newPo.id)) return;
            if (getDeletedIdsSet('purchase_orders').has(newPo.id)) return;
            setPurchaseOrders((prev) => {
              const existing = prev.find((p) => p.id === newPo.id);
              const pendingSync = getPendingSyncIdsSet('purchase_orders').has(newPo.id);
              const mergedPo: PurchaseOrder =
                existing &&
                (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newPo.updatedAt))
                  ? existing
                  : newPo;
              const next = existing
                ? prev.map((p) => (p.id === newPo.id ? mergedPo : p))
                : [mergedPo, ...prev];
              persistPurchaseOrdersNow(next);
              return next;
            });
          },
          (updatedPo) => {
            if (isDemoMode() || isDemoPurchaseOrderId(updatedPo.id)) return;
            if (getDeletedIdsSet('purchase_orders').has(updatedPo.id)) return;
            setPurchaseOrders((prev) => {
              const existing = prev.find((p) => p.id === updatedPo.id);
              const pendingSync = getPendingSyncIdsSet('purchase_orders').has(updatedPo.id);
              const mergedPo: PurchaseOrder =
                existing &&
                (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedPo.updatedAt))
                  ? existing
                  : updatedPo;
              const next = existing
                ? prev.map((p) => (p.id === updatedPo.id ? mergedPo : p))
                : [mergedPo, ...prev];
              persistPurchaseOrdersNow(next);
              return next;
            });
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('purchase_orders', delId);
            setPurchaseOrders((prev) => {
              const next = prev.filter((p) => p.id !== delId);
              persistPurchaseOrdersNow(next);
              return next;
            });
          }
        );
        purchaseOrderChannelRef.current = purchaseOrderChannel;
      }
    })();
    };

    // 10f2. Initial Inbound Sync & Safe Realtime: Riwayat Pemusnahan Obat Kelola Produk (pemusnahan_obat)
    const startDisposalHistorySync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        if (isDemoMode()) return;

        const pendingDeleteIds = getPendingDeleteIds('disposal_records');
        if (pendingDeleteIds.length > 0) {
          const delRes = await deleteDisposalHistoryFromSupabase(pendingDeleteIds).catch((err) => ({
            success: false,
            needsTableSetup: false,
            error: err?.message || String(err)
          }));
          if (cancelledDisposalEffect || isDemoMode()) return;
          if (delRes.success) {
            confirmCloudDeletes('disposal_records', pendingDeleteIds);
          }
        }

        const startEpoch = disposalRecordsMutationEpochRef.current;
        const res = await fetchDisposalHistoryFromSupabase();
        if (cancelledDisposalEffect || isDemoMode()) return;
        setDisposalRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

        if (!res.needsTableSetup && !res.error && res.data !== null) {
          const deletedSet = getDeletedIdsSet('disposal_records');
          const pendingSyncSet = getPendingSyncIdsSet('disposal_records');
          const epochChanged = disposalRecordsMutationEpochRef.current !== startEpoch;
          const remoteAll = res.data || [];

          const stubbornDeleted = remoteAll.filter((r) => deletedSet.has(r.id)).map((r) => r.id);
          if (stubbornDeleted.length > 0) {
            deleteDisposalHistoryFromSupabase(stubbornDeleted)
              .then((cRes) => {
                if (cRes.success) confirmCloudDeletes('disposal_records', stubbornDeleted);
              })
              .catch(() => {});
          }

          const remoteClean = remoteAll.filter(
            (r) => r.id && !isDemoDisposalRecordId(r.id) && !deletedSet.has(r.id)
          );
          const remoteMap = new Map<string, ProductDisposalRecord>();
          remoteClean.forEach((r) => remoteMap.set(r.id, r));
          const syncedOnceBefore = hasCompletedInitialCloudSync('disposal_records');

          const currentLocal = disposalRecordsRef.current.filter(
            (r) => r.id && !isDemoDisposalRecordId(r.id) && !deletedSet.has(r.id)
          );
          const localToUpload = currentLocal.filter((r) => {
            const remoteVersion = remoteMap.get(r.id);
            if (pendingSyncSet.has(r.id)) return true;
            if (!remoteVersion && (res.isEmpty || !syncedOnceBefore || epochChanged)) return true;
            if (remoteVersion && isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)) return true;
            return false;
          });

          let seedSucceeded = localToUpload.length === 0;
          if (localToUpload.length > 0) {
            const seedRes = await seedDisposalHistoryToSupabase(localToUpload).catch((err) => ({
              success: false,
              count: 0,
              needsTableSetup: false,
              error: err?.message || String(err)
            }));
            if (cancelledDisposalEffect || isDemoMode()) return;
            if (seedRes.needsTableSetup) setDisposalRecordsNeedsTableSetup(true);
            if (seedRes.success) {
              seedSucceeded = true;
              confirmCloudSync('disposal_records', localToUpload.map((r) => r.id));
            }
          }

          const latestDeletedSet = getDeletedIdsSet('disposal_records');
          const latestPendingSyncSet = getPendingSyncIdsSet('disposal_records');
          const latestEpochChanged = disposalRecordsMutationEpochRef.current !== startEpoch;
          const latestLocal = disposalRecordsRef.current.filter(
            (r) => r.id && !isDemoDisposalRecordId(r.id) && !latestDeletedSet.has(r.id)
          );
          const uploadedIdsSet = new Set(localToUpload.map((r) => r.id));

          const map = new Map<string, ProductDisposalRecord>();
          remoteClean.forEach((r) => {
            if (!latestDeletedSet.has(r.id)) map.set(r.id, r);
          });
          latestLocal.forEach((r) => {
            const remoteVersion = map.get(r.id);
            if (
              (!remoteVersion &&
                (latestPendingSyncSet.has(r.id) ||
                  uploadedIdsSet.has(r.id) ||
                  latestEpochChanged ||
                  res.isEmpty ||
                  !syncedOnceBefore)) ||
              (remoteVersion &&
                (latestPendingSyncSet.has(r.id) ||
                  latestEpochChanged ||
                  isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)))
            ) {
              map.set(r.id, r);
            }
          });
          const authoritative = Array.from(map.values()).sort((a, b) =>
            `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
          );
          setDisposalRecords(authoritative);
          persistDisposalRecordsNow(authoritative);
          if (seedSucceeded) {
            markInitialCloudSyncCompleted('disposal_records');
          }
        }

        if (!res.needsTableSetup && !cancelledDisposalEffect) {
          disposalChannel = subscribeDisposalHistoryRealtime(
            (newRec) => {
              if (isDemoMode() || isDemoDisposalRecordId(newRec.id)) return;
              if (getDeletedIdsSet('disposal_records').has(newRec.id)) return;
              setDisposalRecords((prev) => {
                const existing = prev.find((r) => r.id === newRec.id);
                const pendingSync = getPendingSyncIdsSet('disposal_records').has(newRec.id);
                const mergedRec =
                  existing &&
                  (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newRec.updatedAt))
                    ? existing
                    : newRec;
                const next = existing
                  ? prev.map((r) => (r.id === newRec.id ? mergedRec : r))
                  : [mergedRec, ...prev];
                persistDisposalRecordsNow(next);
                return next;
              });
            },
            (updatedRec) => {
              if (isDemoMode() || isDemoDisposalRecordId(updatedRec.id)) return;
              if (getDeletedIdsSet('disposal_records').has(updatedRec.id)) return;
              setDisposalRecords((prev) => {
                const existing = prev.find((r) => r.id === updatedRec.id);
                const pendingSync = getPendingSyncIdsSet('disposal_records').has(updatedRec.id);
                const mergedRec =
                  existing &&
                  (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedRec.updatedAt))
                    ? existing
                    : updatedRec;
                const next = existing
                  ? prev.map((r) => (r.id === updatedRec.id ? mergedRec : r))
                  : [mergedRec, ...prev];
                persistDisposalRecordsNow(next);
                return next;
              });
            },
            (deletedId) => {
              if (isDemoMode()) return;
              recordRemoteDeletedId('disposal_records', deletedId);
              setDisposalRecords((prev) => {
                const next = prev.filter((r) => r.id !== deletedId);
                persistDisposalRecordsNow(next);
                return next;
              });
            }
          );
          disposalChannelRef.current = disposalChannel;
        }
      })();
    };

    // 10f3. Initial Inbound Sync & Safe Realtime: Riwayat Retur Pembelian / Retur ED PBF (retur_pembelian)
    const startPurchaseReturnsSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
        if (isDemoMode()) return;

        const pendingDeleteIds = getPendingDeleteIds('purchase_returns');
        if (pendingDeleteIds.length > 0) {
          const delRes = await deletePurchaseReturnsFromSupabase(pendingDeleteIds).catch((err) => ({
            success: false,
            needsTableSetup: false,
            error: err?.message || String(err)
          }));
          if (cancelledPurchaseReturnEffect || isDemoMode()) return;
          if (delRes.success) {
            confirmCloudDeletes('purchase_returns', pendingDeleteIds);
          }
        }

        const startEpoch = purchaseReturnsMutationEpochRef.current;
        const res = await fetchPurchaseReturnsFromSupabase();
        if (cancelledPurchaseReturnEffect || isDemoMode()) return;
        setPurchaseReturnsNeedsTableSetup(Boolean(res.needsTableSetup));

        if (!res.needsTableSetup && !res.error && res.data !== null) {
          const deletedSet = getDeletedIdsSet('purchase_returns');
          const pendingSyncSet = getPendingSyncIdsSet('purchase_returns');
          const epochChanged = purchaseReturnsMutationEpochRef.current !== startEpoch;
          const remoteAll = res.data || [];

          const stubbornDeleted = remoteAll.filter((r) => deletedSet.has(r.id)).map((r) => r.id);
          if (stubbornDeleted.length > 0) {
            deletePurchaseReturnsFromSupabase(stubbornDeleted)
              .then((cRes) => {
                if (cRes.success) confirmCloudDeletes('purchase_returns', stubbornDeleted);
              })
              .catch(() => {});
          }

          const remoteClean = remoteAll.filter(
            (r) => r.id && !isDemoPurchaseReturnId(r.id) && !deletedSet.has(r.id)
          );
          const remoteMap = new Map<string, PurchaseReturnRecord>();
          remoteClean.forEach((r) => remoteMap.set(r.id, r));
          const syncedOnceBefore = hasCompletedInitialCloudSync('purchase_returns');

          const currentLocal = purchaseReturnsRef.current.filter(
            (r) => r.id && !isDemoPurchaseReturnId(r.id) && !deletedSet.has(r.id)
          );
          const localToUpload = currentLocal.filter((r) => {
            const remoteVersion = remoteMap.get(r.id);
            if (pendingSyncSet.has(r.id)) return true;
            if (!remoteVersion && (res.isEmpty || !syncedOnceBefore || epochChanged)) return true;
            if (remoteVersion && isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)) return true;
            return false;
          });

          let seedSucceeded = localToUpload.length === 0;
          if (localToUpload.length > 0) {
            const seedRes = await seedPurchaseReturnsToSupabase(localToUpload).catch((err) => ({
              success: false,
              count: 0,
              needsTableSetup: false,
              error: err?.message || String(err)
            }));
            if (cancelledPurchaseReturnEffect || isDemoMode()) return;
            if (seedRes.needsTableSetup) setPurchaseReturnsNeedsTableSetup(true);
            if (seedRes.success) {
              seedSucceeded = true;
              confirmCloudSync('purchase_returns', localToUpload.map((r) => r.id));
            }
          }

          const latestDeletedSet = getDeletedIdsSet('purchase_returns');
          const latestPendingSyncSet = getPendingSyncIdsSet('purchase_returns');
          const latestEpochChanged = purchaseReturnsMutationEpochRef.current !== startEpoch;
          const latestLocal = purchaseReturnsRef.current.filter(
            (r) => r.id && !isDemoPurchaseReturnId(r.id) && !latestDeletedSet.has(r.id)
          );
          const uploadedIdsSet = new Set(localToUpload.map((r) => r.id));

          const map = new Map<string, PurchaseReturnRecord>();
          remoteClean.forEach((r) => {
            if (!latestDeletedSet.has(r.id)) map.set(r.id, r);
          });
          latestLocal.forEach((r) => {
            const remoteVersion = map.get(r.id);
            if (
              (!remoteVersion &&
                (latestPendingSyncSet.has(r.id) ||
                  uploadedIdsSet.has(r.id) ||
                  latestEpochChanged ||
                  res.isEmpty ||
                  !syncedOnceBefore)) ||
              (remoteVersion &&
                (latestPendingSyncSet.has(r.id) ||
                  latestEpochChanged ||
                  isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)))
            ) {
              map.set(r.id, r);
            }
          });
          const authoritative = Array.from(map.values()).sort((a, b) =>
            `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
          );
          setPurchaseReturns(authoritative);
          persistPurchaseReturnsNow(authoritative);
          if (seedSucceeded) {
            markInitialCloudSyncCompleted('purchase_returns');
          }
        }

        if (!res.needsTableSetup && !cancelledPurchaseReturnEffect) {
          purchaseReturnChannel = subscribePurchaseReturnsRealtime(
            (newRec) => {
              if (isDemoMode() || isDemoPurchaseReturnId(newRec.id)) return;
              if (getDeletedIdsSet('purchase_returns').has(newRec.id)) return;
              setPurchaseReturns((prev) => {
                const existing = prev.find((r) => r.id === newRec.id);
                const pendingSync = getPendingSyncIdsSet('purchase_returns').has(newRec.id);
                const mergedRec =
                  existing &&
                  (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newRec.updatedAt))
                    ? existing
                    : newRec;
                const next = existing
                  ? prev.map((r) => (r.id === newRec.id ? mergedRec : r))
                  : [mergedRec, ...prev];
                persistPurchaseReturnsNow(next);
                return next;
              });
            },
            (updatedRec) => {
              if (isDemoMode() || isDemoPurchaseReturnId(updatedRec.id)) return;
              if (getDeletedIdsSet('purchase_returns').has(updatedRec.id)) return;
              setPurchaseReturns((prev) => {
                const existing = prev.find((r) => r.id === updatedRec.id);
                const pendingSync = getPendingSyncIdsSet('purchase_returns').has(updatedRec.id);
                const mergedRec =
                  existing &&
                  (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedRec.updatedAt))
                    ? existing
                    : updatedRec;
                const next = existing
                  ? prev.map((r) => (r.id === updatedRec.id ? mergedRec : r))
                  : [mergedRec, ...prev];
                persistPurchaseReturnsNow(next);
                return next;
              });
            },
            (deletedId) => {
              if (isDemoMode()) return;
              recordRemoteDeletedId('purchase_returns', deletedId);
              setPurchaseReturns((prev) => {
                const next = prev.filter((r) => r.id !== deletedId);
                persistPurchaseReturnsNow(next);
                return next;
              });
            }
          );
          purchaseReturnChannelRef.current = purchaseReturnChannel;
        }
      })();
    };

    // 10g. Initial Inbound Sync & Safe Realtime: Strategi Marketing (strategi_marketing)
    const startMarketingSync = () => {
      if (effectDisposed || isDemoMode()) return;
      (async () => {
      if (isDemoMode()) return;

      const pendingDeleteIds = getPendingDeleteIds('marketing_campaigns');
      if (pendingDeleteIds.length > 0) {
        const delRes = await deleteMarketingCampaignsFromSupabase(pendingDeleteIds).catch((err) => ({
          success: false,
          needsTableSetup: false,
          error: err?.message || String(err)
        }));
        if (cancelledMarketingEffect || isDemoMode()) return;
        if (delRes.success) {
          confirmCloudDeletes('marketing_campaigns', pendingDeleteIds);
        }
      }

      const startMktEpoch = marketingCampaignsMutationEpochRef.current;
      const res = await fetchMarketingCampaignsFromSupabase();
      if (cancelledMarketingEffect || isDemoMode()) return;
      setMarketingNeedsTableSetup(Boolean(res.needsTableSetup));

      if (!res.needsTableSetup && !res.error && res.data !== null) {
        const deletedSet = getDeletedIdsSet('marketing_campaigns');
        const pendingSyncSet = getPendingSyncIdsSet('marketing_campaigns');
        const epochChanged = marketingCampaignsMutationEpochRef.current !== startMktEpoch;
        const remoteClean = (res.data || []).filter(
          (c) => c.id && !isDemoMarketingCampaignId(c.id) && !deletedSet.has(c.id)
        );
        const remoteMap = new Map<string, MarketingCampaign>();
        remoteClean.forEach((c) => remoteMap.set(c.id, c));
        const syncedOnceBefore = hasCompletedInitialCloudSync('marketing_campaigns');

        const localClean = marketingCampaignsRef.current.filter(
          (c) => c.id && !isDemoMarketingCampaignId(c.id) && !deletedSet.has(c.id)
        );
        const localToUpload = localClean.filter((c) => {
          const remoteVersion = remoteMap.get(c.id);
          if (pendingSyncSet.has(c.id)) return true;
          if (!remoteVersion && (res.isEmpty || !syncedOnceBefore || epochChanged)) return true;
          if (remoteVersion && c.updatedAt && remoteVersion.updatedAt && c.updatedAt > remoteVersion.updatedAt) {
            return true;
          }
          return false;
        });

        if (localToUpload.length > 0) {
          seedMarketingCampaignsToSupabase(localToUpload)
            .then((seedRes) => {
              if (seedRes.success) {
                confirmCloudSync('marketing_campaigns', localToUpload.map((c) => c.id));
              }
            })
            .catch(() => {});
        }

        const map = new Map<string, MarketingCampaign>();
        remoteClean.forEach((c) => map.set(c.id, c));
        localToUpload.forEach((c) => {
          const remoteVersion = map.get(c.id);
          if (
            !remoteVersion ||
            pendingSyncSet.has(c.id) ||
            epochChanged ||
            (c.updatedAt && remoteVersion.updatedAt && c.updatedAt > remoteVersion.updatedAt)
          ) {
            map.set(c.id, c);
          }
        });
        const authoritative = Array.from(map.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        );
        setMarketingCampaigns(authoritative);
        persistMarketingCampaignsNow(authoritative);
        markInitialCloudSyncCompleted('marketing_campaigns');
      }

      if (!res.needsTableSetup && !cancelledMarketingEffect) {
        marketingChannel = subscribeMarketingCampaignsRealtime(
          (newCamp) => {
            if (isDemoMode() || isDemoMarketingCampaignId(newCamp.id)) return;
            if (getDeletedIdsSet('marketing_campaigns').has(newCamp.id)) return;
            setMarketingCampaigns((prev) => {
              const next = prev.some((c) => c.id === newCamp.id)
                ? prev.map((c) => (c.id === newCamp.id ? newCamp : c))
                : [newCamp, ...prev];
              persistMarketingCampaignsNow(next);
              return next;
            });
          },
          (updatedCamp) => {
            if (isDemoMode() || isDemoMarketingCampaignId(updatedCamp.id)) return;
            if (getDeletedIdsSet('marketing_campaigns').has(updatedCamp.id)) return;
            setMarketingCampaigns((prev) => {
              const next = prev.some((c) => c.id === updatedCamp.id)
                ? prev.map((c) => (c.id === updatedCamp.id ? updatedCamp : c))
                : [updatedCamp, ...prev];
              persistMarketingCampaignsNow(next);
              return next;
            });
          },
          (delId) => {
            if (isDemoMode()) return;
            recordRemoteDeletedId('marketing_campaigns', delId);
            setMarketingCampaigns((prev) => {
              const next = prev.filter((c) => c.id !== delId);
              persistMarketingCampaignsNow(next);
              return next;
            });
          }
        );
        marketingChannelRef.current = marketingChannel;
      }
    })();
    };

    const scheduleWave = (delayMs: number, fn: () => void) => {
      const tid = window.setTimeout(() => {
        if (!effectDisposed && !isDemoMode()) {
          fn();
        }
      }, delayMs);
      waveTimers.push(tid);
    };

    if (isStaffRegView) {
      // Mode Registrasi Pegawai Mandiri (?view=registrasi-pegawai): hanya sinkronkan profil fasilitas, daftar pegawai & cabang
      startFacilityProfileSync();
      startStaffSync();
      startBranchesSync();
    } else if (isPortalView) {
      // Mode Portal Publik (Orderan Mandiri Reguler/Mitra DAN Pendaftaran Pasien Online):
      // 100% menggunakan server internal (/api/portal-store/* & /ws/portal-sync) — 0% Kuota Supabase!
    } else if (isFullAppView && isMobileMode) {
      // Mode Mobile Lapangan (Jalur Super Hemat Supabase khusus HP / PWA Mobile):
      // Profil, absensi & jadwal via server internal (0% Supabase); hanya tarik obat, pegawai, cabang & opname sesuai kebutuhan.
      startFacilityProfileSync();
      startStaffSync();
      startBranchesSync();
      startMedicinesSync();
      startSchedulesSync();

      scheduleWave(400, () => {
        startOpnameSync();
        void syncAllAttendanceWithSupabase()
          .then((attRes) => {
            if (attRes.records) setGlobalAttendanceRecords(attRes.records);
          })
          .catch(() => {});
      });
    } else if (isFullAppView) {
      // Mode ERP Terautentikasi Desktop (Fase 4 Ultra-Hemat Kuota Supabase):
      // - Profil fasilitas, pendaftaran online, pesanan portal/mitra, promo/diskon & absensi = 100% Server Internal (0% Supabase)
      // - Hanya tarik tabel operasional inti saat boot (obat via probe timestamp, pasien delta, resep aktif, pegawai TTL, cabang TTL, transaksi delta/45 hari)
      // - Tabel berat (RME, Cek Lab, Stok Opname, Shift Kasir, Mitra, Jadwal, ICD-10, Kartu Stok, Faktur, Akuntansi, dll.)
      //   dimuat otomatis on-demand saat petugas benar-benar membuka menu terkait via getDomainsForActiveTab().
      startFacilityProfileSync();
      startOnlineRegSync();
      startMitraOrdersSync();
      startStaffSync();
      startBranchesSync();
      startMedicinesSync();
      startPatientsSync();
      startPrescriptionsSync();

      scheduleWave(400, () => {
        startPromoDiscountSync();
        startTransactionsSync();
        unsubscribeAccountingRealtime = subscribeAccountingEntriesRealtime(() => {
          setAccountingEntriesForNotif(loadLocalAccountingEntries());
        });
        void syncAllAttendanceWithSupabase()
          .then((attRes) => {
            if (attRes.records) setGlobalAttendanceRecords(attRes.records);
          })
          .catch(() => {});
      });
    }

    return () => {
      effectDisposed = true;
      waveTimers.forEach((tid) => window.clearTimeout(tid));
      if (patientBatchTimer !== null) {
        window.clearTimeout(patientBatchTimer);
        patientBatchTimer = null;
      }
      cancelledPatientsEffect = true;
      cancelledStaffEffect = true;
      cancelledMitraEffect = true;
      cancelledMitraOrderEffect = true;
      cancelledFeeConfigEffect = true;
      cancelledFeeLedgerEffect = true;
      cancelledPromoDiscountEffect = true;
      cancelledRmeEffect = true;
      cancelledMorbidityEffect = true;
      cancelledTransactionEffect = true;
      cancelledStockCardEffect = true;
      cancelledLabEffect = true;
      cancelledOpnameEffect = true;
      cancelledScheduleEffect = true;
      cancelledMedicineEffect = true;
      cancelledSupplierEffect = true;
      cancelledBranchEffect = true;
      cancelledShiftEffect = true;
      cancelledPurchaseInvoiceEffect = true;
      cancelledPurchaseOrderEffect = true;
      cancelledDisposalEffect = true;
      cancelledPurchaseReturnEffect = true;
      cancelledMarketingEffect = true;
      cancelledPrescriptionEffect = true;

      if (disconnectPortalOrdersWs) {
        disconnectPortalOrdersWs();
        disconnectPortalOrdersWs = null;
      }

      const activeClient = getSupabaseClient();
      if (activeClient) {
        if (patientChannel) activeClient.removeChannel(patientChannel);
        if (rmeChannel) activeClient.removeChannel(rmeChannel);
        if (transactionChannel) activeClient.removeChannel(transactionChannel);
        if (stockCardChannel) activeClient.removeChannel(stockCardChannel);
        if (labChannel) activeClient.removeChannel(labChannel);
        if (opnameChannel) activeClient.removeChannel(opnameChannel);
        if (opnameChannelRef.current && opnameChannelRef.current !== opnameChannel) {
          activeClient.removeChannel(opnameChannelRef.current);
        }
        opnameChannelRef.current = null;
        if (medicineChannel) activeClient.removeChannel(medicineChannel);
        if (medicineChannelRef.current && medicineChannelRef.current !== medicineChannel) {
          activeClient.removeChannel(medicineChannelRef.current);
        }
        medicineChannelRef.current = null;
        if (branchTransferChannel) activeClient.removeChannel(branchTransferChannel);
        if (cashierShiftChannel) activeClient.removeChannel(cashierShiftChannel);
        if (purchaseInvoiceChannel) activeClient.removeChannel(purchaseInvoiceChannel);
        if (purchaseOrderChannel) activeClient.removeChannel(purchaseOrderChannel);
        if (
          purchaseOrderChannelRef.current &&
          purchaseOrderChannelRef.current !== purchaseOrderChannel
        ) {
          activeClient.removeChannel(purchaseOrderChannelRef.current);
        }
        purchaseOrderChannelRef.current = null;
        if (disposalChannel) activeClient.removeChannel(disposalChannel);
        if (disposalChannelRef.current && disposalChannelRef.current !== disposalChannel) {
          activeClient.removeChannel(disposalChannelRef.current);
        }
        disposalChannelRef.current = null;
        if (purchaseReturnChannel) activeClient.removeChannel(purchaseReturnChannel);
        if (
          purchaseReturnChannelRef.current &&
          purchaseReturnChannelRef.current !== purchaseReturnChannel
        ) {
          activeClient.removeChannel(purchaseReturnChannelRef.current);
        }
        purchaseReturnChannelRef.current = null;
        if (marketingChannel) activeClient.removeChannel(marketingChannel);
        if (
          marketingChannelRef.current &&
          marketingChannelRef.current !== marketingChannel
        ) {
          activeClient.removeChannel(marketingChannelRef.current);
        }
        marketingChannelRef.current = null;
        if (prescriptionChannel) activeClient.removeChannel(prescriptionChannel);
        if (feeLedgerChannel) activeClient.removeChannel(feeLedgerChannel);
      }
      if (unsubscribeAccountingRealtime) {
        unsubscribeAccountingRealtime();
        unsubscribeAccountingRealtime = null;
      }
    };
  }, [isDemoActive, isLoggedIn, isMobileMode, showMitraPortal, showPublicPortal, showStaffRegistration, isOperationalHoursLocked]);

  // Cross-tab instant sync for staffList & rolePermissions (including ?view=registrasi-pegawai in another tab)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const staffStorageKey = getScopedStorageKey('latisha_staff');
    const rolePermStorageKey = getScopedStorageKey('latisha_role_permissions');
    const labRecordsStorageKey = getScopedStorageKey('latisha_lab_records');
    const queueStorageKey = getScopedStorageKey('latisha_queue');
    const rmeStorageKey = getScopedStorageKey('latisha_rme_records');
    const prescriptionsStorageKey = getScopedStorageKey('latisha_prescriptions');

    const applySyncedStaffList = (parsed: unknown) => {
      if (!Array.isArray(parsed) || parsed.length === 0) return;
      const pendingDeleteSet = new Set(getPendingDeleteIds('staff'));
      const valid = parsed
        .filter((st: Staff) => st?.id && !pendingDeleteSet.has(String(st.id).trim()))
        .map((st: Staff) => ensurePrimaryOwnerStaffRole(st).staff);
      if (valid.length > 0) setStaffList(valid);
    };

    const handleStaffStorageSync = (e: StorageEvent) => {
      if (e.key === staffStorageKey && e.newValue) {
        try {
          applySyncedStaffList(JSON.parse(e.newValue));
        } catch {}
      } else if (e.key === rolePermStorageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object') {
            setRolePermissions(normalizeRolePermissionsMap(parsed));
          }
        } catch {}
      } else if (e.key === labRecordsStorageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            const deletedLabSet = getDeletedIdsSet('lab_records');
            const validLab = parsed.filter(
              (r: LabTestRecord) => r?.id && !deletedLabSet.has(String(r.id).trim())
            );
            setLabRecords(validLab);
          }
        } catch {}
      } else if (e.key === queueStorageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setQueue(parsed);
          }
        } catch {}
      } else if (e.key === rmeStorageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            const deletedRmeSet = getDeletedIdsSet('rme_records');
            const validRme = parsed.filter(
              (r: RMERecord) => r?.id && !deletedRmeSet.has(String(r.id).trim())
            );
            setRmeRecords(validRme);
          }
        } catch {}
      } else if (e.key === prescriptionsStorageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            const deletedRxSet = getDeletedIdsSet('prescriptions');
            const validRx = parsed.filter(
              (p: EPrescription) => p?.id && !deletedRxSet.has(String(p.id).trim())
            );
            setPrescriptions(validRx);
          }
        } catch {}
      }
    };

    const handleLocalRolePermEvent = (ev: Event) => {
      const customEv = ev as CustomEvent<Record<string, string[]>>;
      if (customEv?.detail && typeof customEv.detail === 'object') {
        setRolePermissions(normalizeRolePermissionsMap(customEv.detail));
      }
    };

    let rbacChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        rbacChannel = new BroadcastChannel(getDemoBroadcastChannelName(RBAC_BROADCAST_CHANNEL_BASE));
        rbacChannel.onmessage = (event: MessageEvent) => {
          const msg = event?.data as { type?: string; payload?: unknown } | null;
          if (!msg) return;
          if (msg.type === 'role_permissions' && msg.payload && typeof msg.payload === 'object') {
            setRolePermissions(normalizeRolePermissionsMap(msg.payload as Record<string, string[]>));
          } else if (msg.type === 'staff_list') {
            applySyncedStaffList(msg.payload);
          }
        };
      } catch {}
    }

    // Fallback cloud sync saat window kembali aktif (cooldown 10 menit; update live sudah ditangani staffChannel Realtime)
    // Di halaman Login standby (!isLoggedIn && !showStaffRegistration), tidak melakukan fetch sama sekali (0 kuota).
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      if (!isLoggedIn && !showStaffRegistration) return;
      if (shouldBlockNonApjNetworkSync()) return;
      if (Date.now() - lastStaffCloudSyncAtRef.current < 600000) return;
      void refreshStaffFromCloud({ silent: true });
    };

    window.addEventListener('storage', handleStaffStorageSync);
    window.addEventListener(ROLE_PERMISSIONS_UPDATED_EVENT, handleLocalRolePermEvent);
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('storage', handleStaffStorageSync);
      window.removeEventListener(ROLE_PERMISSIONS_UPDATED_EVENT, handleLocalRolePermEvent);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      try {
        rbacChannel?.close();
      } catch {}
    };
  }, [isDemoActive, isLoggedIn, showStaffRegistration, refreshStaffFromCloud, shouldBlockNonApjNetworkSync]);

  // Resolve current logged-in staff account & effective RBAC permissions live from staffList
  const currentStaff: Staff | undefined = useMemo(
    () =>
      staffList.find((s) => s.id === activeStaffId) ||
      staffList.find((s) => userName.toLowerCase().includes(s.name.toLowerCase())) ||
      staffList[0],
    [staffList, activeStaffId, userName]
  );

  const currentStaffRoles: StaffRole[] = useMemo(
    () => getStaffActiveRoles(currentStaff, activeRole),
    [currentStaff, activeRole]
  );
  const allowedPermissions: string[] = useMemo(
    () => resolveStaffEffectivePermissions(currentStaff, activeRole, rolePermissions),
    [currentStaff, activeRole, rolePermissions]
  );
  const canVerifyStockOpname = useMemo(
    () => isOwnerAdminRole(activeRole) || allowedPermissions.includes('inv-stok-opname-verifikasi'),
    [activeRole, allowedPermissions]
  );

  // Sync activeRole, userName, and activeTab whenever staffList or rolePermissions are updated
  useEffect(() => {
    if (!currentStaff) return;

    // Keep userName in sync if currentStaff's name was edited in Pengaturan Sistem
    if (currentStaff.id === activeStaffId && currentStaff.name && userName !== currentStaff.name) {
      setUserName(currentStaff.name);
    }

    // Ensure activeRole is one of the employee's active checked roles
    const validRoles = getStaffActiveRoles(currentStaff, currentStaff.role);
    if (isPrimaryOwnerStaffRecord(currentStaff) && !isOwnerAdminRole(activeRole)) {
      setActiveRole(OWNER_ADMIN_ROLE);
    } else if (!validRoles.includes(activeRole)) {
      const nextRole = validRoles.some((r) => isOwnerAdminRole(r))
        ? 'APJ / Owner'
        : validRoles[0];
      if (nextRole && nextRole !== activeRole) {
        setActiveRole(nextRole);
      }
    }

    // Ensure activeTab is permitted for the current employee & role
    const effectivePerms = resolveStaffEffectivePermissions(
      currentStaff,
      validRoles.includes(activeRole) ? activeRole : validRoles[0],
      rolePermissions
    );
    if (!hasTabPermission(effectivePerms, activeTab)) {
      const fallbackTab = resolveFirstAccessibleTab(effectivePerms);
      if (fallbackTab !== activeTab) {
        setActiveTab(fallbackTab);
      }
    }
  }, [currentStaff, activeStaffId, activeRole, rolePermissions, activeTab, userName]);

  const addAuditLog = (module: string, detail: string) => {
    auditLogSequence += 1;
    const newLog: AuditLog = {
      id: `LOG-${Date.now().toString().slice(-6)}-${auditLogSequence.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      time: new Date().toLocaleTimeString('id-ID'),
      role: activeRole,
      user: userName,
      module,
      detail,
      branchId: currentBranch.id
    };
    setAuditLogs((prev) => [newLog, ...prev].slice(0, 500));
  };

  // Helper: normalisasi nama pasien & rekonsiliasi otomatis antrean Ruang Periksa vs Riwayat RME
  const normalizeQueuePatientName = useCallback((raw?: string): string => {
    return String(raw || '')
      .toLowerCase()
      .replace(/^(ny\.?|tn\.?|nn\.?|an\.?|sdr\.?|sdri\.?|by\.?|bp\.?|bpk\.?|ibu|bapak)\s+/i, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const parseQueueTimeToMinutes = useCallback((rawTime?: string): number | null => {
    const clean = String(rawTime || '').trim();
    const match = clean.match(/(\d{1,2})[:.](\d{2})/);
    if (!match) return null;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }, []);

  const isQueueMatchedByRmeRecord = useCallback(
    (q: PatientQueue, rec: RMERecord): boolean => {
      const qRm = String(q.rmId || '').trim().toLowerCase();
      const rRm = String(rec.rmId || '').trim().toLowerCase();
      const sameRm = Boolean(qRm && rRm && qRm !== '-' && rRm !== '-' && qRm === rRm);

      const qName = normalizeQueuePatientName(q.name);
      const rName = normalizeQueuePatientName(rec.patientName);
      const sameName = Boolean(qName && rName && qName === rName);

      const qNik = String(q.nik || '').replace(/\D/g, '');
      const rNik = String(rec.nik || '').replace(/\D/g, '');
      const sameNik = Boolean(qNik.length >= 12 && rNik.length >= 12 && qNik === rNik);

      if (!sameRm && !sameName && !sameNik) return false;

      // Entri antrean lama (belum memiliki checkinDate): jika sudah tercatat di Riwayat RME, langsung bersihkan
      const qDate = String(q.checkinDate || '').trim().slice(0, 10);
      const rDate = String(rec.date || '').trim().slice(0, 10);
      if (!qDate) {
        return true;
      }
      if (!rDate) return false;
      if (rDate > qDate) return true;
      if (rDate < qDate) return false;

      // Tanggal sama: cocokkan jam RME >= jam check-in (toleransi selisih jam perangkat 5 menit)
      const qMins = parseQueueTimeToMinutes(q.checkinTime);
      const rMins = parseQueueTimeToMinutes(rec.time);
      if (qMins === null || rMins === null) return true;
      return rMins >= qMins - 5;
    },
    [normalizeQueuePatientName, parseQueueTimeToMinutes]
  );

  const pruneCompletedQueueItems = useCallback(
    (list: PatientQueue[], rmeList: RMERecord[]): PatientQueue[] => {
      if (!Array.isArray(list) || list.length === 0) return [];
      return list.filter((q) => {
        if (!q || !q.nomor) return false;
        if (q.status === 'Selesai' || q.status === 'Batal') return false;
        if (rmeList.some((rec) => isQueueMatchedByRmeRecord(q, rec))) {
          return false;
        }
        return true;
      });
    },
    [isQueueMatchedByRmeRecord]
  );

  // Sinkronisasi Antrean Live (queue) & Metadata Kustom (Termin Hutang, Kategori Akuntansi) lintas akun via profil_fasilitas
  const queueRef = React.useRef<PatientQueue[]>(queue);
  queueRef.current = queue;
  const lastRemoteQueueJsonRef = React.useRef<string>('');
  const lastLocalQueueUpdatedAtRef = React.useRef<string>(
    getSavedPharmacyProfile().liveQueueUpdatedAt || ''
  );
  const queueTombstonesRef = React.useRef<QueueTombstoneMap>(
    pruneExpiredQueueTombstones(getSavedPharmacyProfile().liveQueueTombstones)
  );

  const flushQueueToCloudNow = useCallback(
    (nextQueue: PatientQueue[], removedItems: PatientQueue[] = []) => {
      const nowIso = new Date().toISOString();
      const currentPharm = getSavedPharmacyProfile();
      let nextTombstones = mergeQueueTombstones(
        queueTombstonesRef.current,
        currentPharm.liveQueueTombstones
      );
      if (removedItems.length > 0) {
        nextTombstones = recordQueueTombstones(nextTombstones, removedItems, nowIso);
      }
      queueTombstonesRef.current = nextTombstones;

      const serialized = JSON.stringify(nextQueue);
      lastRemoteQueueJsonRef.current = serialized;
      lastLocalQueueUpdatedAtRef.current = nowIso;
      try {
        demoSetItem('latisha_queue', serialized);
      } catch {}
      if (isDemoActive || isDemoMode() || !isLoggedIn) return;
      try {
        const updatedPharm = {
          ...currentPharm,
          liveQueue: nextQueue,
          liveQueueTombstones: nextTombstones,
          liveQueueUpdatedAt: nowIso
        };
        demoSetItem('latisha_pharmacy_profile', JSON.stringify(updatedPharm));
        syncFacilityProfilesToSupabase({
          pharmacy: updatedPharm,
          apj: getSavedAPJProfile(),
          dpj: getSavedDPJProfile(),
          rolePermissions
        });
      } catch {}
    },
    [isDemoActive, isLoggedIn, rolePermissions]
  );

  // Otomatis bersihkan pasien yang sudah memiliki catatan di Riwayat Rekam Medis dari daftar Ruang Periksa
  useEffect(() => {
    setQueue((prev) => {
      const cleaned = pruneCompletedQueueItems(prev, rmeRecords);
      if (cleaned.length === prev.length) return prev;
      const keptSet = new Set(cleaned);
      const removedItems = prev.filter((item) => !keptSet.has(item));
      flushQueueToCloudNow(cleaned, removedItems);
      return cleaned;
    });
  }, [rmeRecords, pruneCompletedQueueItems, flushQueueToCloudNow]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleRemoteQueueUpdate = (ev: Event) => {
      const customEv = ev as CustomEvent<
        PatientQueue[] | { queue?: PatientQueue[]; tombstones?: QueueTombstoneMap; updatedAt?: string }
      >;
      const incomingList = Array.isArray(customEv?.detail)
        ? customEv.detail
        : Array.isArray(customEv?.detail?.queue)
        ? customEv.detail.queue
        : null;
      const incomingTombstones =
        !Array.isArray(customEv?.detail) && customEv?.detail?.tombstones
          ? customEv.detail.tombstones
          : getSavedPharmacyProfile().liveQueueTombstones;
      const incomingTs =
        !Array.isArray(customEv?.detail) && typeof customEv?.detail?.updatedAt === 'string'
          ? customEv.detail.updatedAt
          : '';

      if (incomingList) {
        const merged = mergeLiveQueues({
          localQueue: queueRef.current,
          remoteQueue: incomingList,
          localTombstones: queueTombstonesRef.current,
          remoteTombstones: incomingTombstones,
          localUpdatedAt: lastLocalQueueUpdatedAtRef.current,
          remoteUpdatedAt: incomingTs
        });
        queueTombstonesRef.current = merged.tombstones;
        const cleaned = pruneCompletedQueueItems(merged.queue, rmeRecordsRef.current);
        const keptSet = new Set(cleaned);
        const prunedByRme = merged.queue.filter((item) => !keptSet.has(item));
        const serialized = JSON.stringify(cleaned);
        lastRemoteQueueJsonRef.current = serialized;
        if (merged.updatedAt) {
          lastLocalQueueUpdatedAtRef.current = merged.updatedAt;
        }
        setQueue(cleaned);
        if (prunedByRme.length > 0) {
          flushQueueToCloudNow(cleaned, prunedByRme);
        }
      }
    };
    const handleCustomMetadataPush = () => {
      if (isDemoActive || isDemoMode()) return;
      const latestPharm = getSavedPharmacyProfile();
      const cleanedQueue = pruneCompletedQueueItems(queueRef.current, rmeRecordsRef.current);
      const mergedTombstones = mergeQueueTombstones(
        queueTombstonesRef.current,
        latestPharm.liveQueueTombstones
      );
      queueTombstonesRef.current = mergedTombstones;
      syncFacilityProfilesToSupabase({
        pharmacy: {
          ...latestPharm,
          liveQueue: cleanedQueue,
          liveQueueTombstones: mergedTombstones,
          liveQueueUpdatedAt: new Date().toISOString()
        },
        apj: getSavedAPJProfile(),
        dpj: getSavedDPJProfile(),
        rolePermissions
      });
    };
    window.addEventListener('latisha_shared_queue_updated', handleRemoteQueueUpdate);
    window.addEventListener('latisha_custom_metadata_updated', handleCustomMetadataPush);
    return () => {
      window.removeEventListener('latisha_shared_queue_updated', handleRemoteQueueUpdate);
      window.removeEventListener('latisha_custom_metadata_updated', handleCustomMetadataPush);
    };
  }, [isDemoActive, rolePermissions, pruneCompletedQueueItems, flushQueueToCloudNow]);

  useEffect(() => {
    if (isDemoActive || isDemoMode() || !isLoggedIn) return;
    const serialized = JSON.stringify(queue);
    if (serialized === lastRemoteQueueJsonRef.current) return;
    lastRemoteQueueJsonRef.current = serialized;
    const nowIso = new Date().toISOString();
    lastLocalQueueUpdatedAtRef.current = nowIso;
    const timer = window.setTimeout(() => {
      if (isDemoActive || isDemoMode()) return;
      try {
        const currentPharm = getSavedPharmacyProfile();
        const mergedTombstones = mergeQueueTombstones(
          queueTombstonesRef.current,
          currentPharm.liveQueueTombstones
        );
        queueTombstonesRef.current = mergedTombstones;
        const updatedPharm = {
          ...currentPharm,
          liveQueue: queue,
          liveQueueTombstones: mergedTombstones,
          liveQueueUpdatedAt: nowIso
        };
        demoSetItem('latisha_pharmacy_profile', JSON.stringify(updatedPharm));
        syncFacilityProfilesToSupabase({
          pharmacy: updatedPharm,
          apj: getSavedAPJProfile(),
          dpj: getSavedDPJProfile(),
          rolePermissions
        });
      } catch {}
    }, 350);
    return () => window.clearTimeout(timer);
  }, [queue, isDemoActive, isLoggedIn, rolePermissions]);

  // Handler: Sinkronisasi Pembayaran Hutang, Piutang & Arus Kas Lintas Akun
  const handleSyncDebtReceivableCashFlowSupabase = useCallback(async () => {
    if (isDemoActive || isDemoMode()) return;
    try {
      const [dpRes, rpRes, cfRes] = await Promise.all([
        fetchDebtPaymentsFromSupabase(),
        fetchReceivablePaymentsFromSupabase(),
        fetchCashFlowsFromSupabase()
      ]);

      if (!dpRes.needsTableSetup && !dpRes.error && dpRes.data) {
        const deletedSet = getDeletedIdsSet('debt_payments');
        let localPayments: any[] = [];
        try {
          const raw = demoGetItem('latisha_debt_payments');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) localPayments = parsed;
          }
        } catch {}
        const map = new Map<string, any>();
        localPayments
          .filter((p) => p?.id && !isDemoDebtPaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          .forEach((p) => map.set(String(p.id).trim(), p));
        dpRes.data
          .filter((p) => p?.id && !isDemoDebtPaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          .forEach((p) => map.set(String(p.id).trim(), p));
        const merged = Array.from(map.values());
        demoSetItem('latisha_debt_payments', JSON.stringify(merged));
        if (merged.length > dpRes.data.length) {
          void seedDebtPaymentsToSupabase(merged).catch(() => {});
        }
      }

      if (!rpRes.needsTableSetup && !rpRes.error && rpRes.data) {
        const deletedSet = getDeletedIdsSet('receivable_payments');
        let localPayments: any[] = [];
        try {
          const raw = demoGetItem('latisha_receivable_payments');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) localPayments = parsed;
          }
        } catch {}
        const map = new Map<string, any>();
        localPayments
          .filter((p) => p?.id && !isDemoReceivablePaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          .forEach((p) => map.set(String(p.id).trim(), p));
        rpRes.data
          .filter((p) => p?.id && !isDemoReceivablePaymentId(p.id) && !deletedSet.has(String(p.id).trim()))
          .forEach((p) => map.set(String(p.id).trim(), p));
        const merged = Array.from(map.values());
        demoSetItem('latisha_receivable_payments', JSON.stringify(merged));
        if (merged.length > rpRes.data.length) {
          void seedReceivablePaymentsToSupabase(merged).catch(() => {});
        }
      }

      if (!cfRes.needsTableSetup && !cfRes.error && cfRes.data) {
        const deletedSet = getDeletedIdsSet('cash_flows');
        let localFlows: any[] = [];
        try {
          const raw = demoGetItem('latisha_cash_flows');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) localFlows = parsed;
          }
        } catch {}
        const map = new Map<string, any>();
        localFlows
          .filter((c) => c?.id && !isDemoCashFlowId(c.id) && !deletedSet.has(String(c.id).trim()))
          .forEach((c) => map.set(String(c.id).trim(), c));
        cfRes.data
          .filter((c) => c?.id && !isDemoCashFlowId(c.id) && !deletedSet.has(String(c.id).trim()))
          .forEach((c) => map.set(String(c.id).trim(), c));
        const merged = Array.from(map.values()).sort((a, b) =>
          String(b.date || '').localeCompare(String(a.date || ''))
        );
        demoSetItem('latisha_cash_flows', JSON.stringify(merged));
        if (merged.length > cfRes.data.length) {
          void seedCashFlowsToSupabase(merged).catch(() => {});
        }
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('latisha_debt_receivable_synced'));
      }
    } catch {}
  }, [isDemoActive]);

  // Handler: Sync Facility Profiles, Payment Methods, Live Queue & Role Permissions
  const handleSyncFacilityProfilesSupabase = useCallback(async () => {
    if (isDemoActive || isDemoMode()) return;
    try {
      const res = await fetchFacilityProfilesFromSupabase();
      if (res.data) {
        const applied = applyRemoteFacilityProfiles(res.data);
        if (applied.rolePermissions) {
          setRolePermissions(applied.rolePermissions);
        }
        if (Array.isArray(res.data.pharmacy?.liveQueue) || res.data.pharmacy?.liveQueueTombstones) {
          const incomingTs = res.data.pharmacy?.liveQueueUpdatedAt || '';
          const merged = mergeLiveQueues({
            localQueue: queueRef.current,
            remoteQueue: res.data.pharmacy?.liveQueue,
            localTombstones: queueTombstonesRef.current,
            remoteTombstones: res.data.pharmacy?.liveQueueTombstones,
            localUpdatedAt: lastLocalQueueUpdatedAtRef.current,
            remoteUpdatedAt: incomingTs
          });
          queueTombstonesRef.current = merged.tombstones;
          const cleanedRemote = pruneCompletedQueueItems(merged.queue, rmeRecordsRef.current);
          const keptSet = new Set(cleanedRemote);
          const prunedByRme = merged.queue.filter((item) => !keptSet.has(item));
          lastRemoteQueueJsonRef.current = JSON.stringify(cleanedRemote);
          if (merged.updatedAt) lastLocalQueueUpdatedAtRef.current = merged.updatedAt;
          setQueue(cleanedRemote);
          // Jika ada antrean selesai yang dibersihkan oleh RME, langsung sinkronkan ke cloud dengan tombstone
          if (prunedByRme.length > 0) {
            flushQueueToCloudNow(cleanedRemote, prunedByRme);
          }
        }
      }
    } catch {}
  }, [isDemoActive, pruneCompletedQueueItems, flushQueueToCloudNow]);

  // Handler: Sync Patients, Online Registrations & Prescriptions
  const handleSyncPatientsAndFrontOfficeSupabase = useCallback(async () => {
    if (isDemoActive || isDemoMode()) return;
    try {
      const [patRes, regRes, rxRes] = await Promise.all([
        fetchPatientsFromSupabase(),
        fetchOnlineRegistrationsFromServer(),
        fetchPrescriptionsFromSupabase()
      ]);
      if (patRes.data) {
        const deletedPatientSet = getDeletedIdsSet('patients');
        const remoteClean = patRes.data.filter(
          (p) => ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
        );
        if (remoteClean.length > 0) {
          setPatients((prev) =>
            mergePatientLists(
              prev.filter(
                (p) => ![p.id, p.dbId, p.noRm].some((k) => k && deletedPatientSet.has(String(k).trim()))
              ),
              remoteClean
            )
          );
        }
      }
      if (!regRes.error && regRes.data) {
        const deletedRegSet = getDeletedIdsSet('online_registrations');
        const remoteClean = regRes.data.filter(
          (r) => r.id && !deletedRegSet.has(String(r.id).trim())
        );
        setOnlineRegistrations((prev) => {
          const map = new Map<string, OnlineRegistration>();
          prev
            .filter((r) => r.id && !deletedRegSet.has(String(r.id).trim()))
            .forEach((r) => map.set(r.id, r));
          remoteClean.forEach((r) => map.set(r.id, r));
          return Array.from(map.values());
        });
      }
      if (!rxRes.needsTableSetup && rxRes.data) {
        const deletedRxSet = getDeletedIdsSet('prescriptions');
        const remoteClean = rxRes.data.filter(
          (rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedRxSet.has(String(rx.id).trim())
        );
        setPrescriptions((prev) => {
          const map = new Map<string, EPrescription>();
          prev
            .filter((rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedRxSet.has(String(rx.id).trim()))
            .forEach((rx) => map.set(rx.id, rx));
          remoteClean.forEach((rx) => map.set(rx.id, rx));
          return Array.from(map.values());
        });
      }
    } catch {}
  }, [isDemoActive]);

  // Handler: Sync Suppliers & Cashier Shifts
  const handleSyncSuppliersAndShiftsSupabase = useCallback(async () => {
    if (isDemoActive || isDemoMode()) return;
    try {
      const [supRes, shiftRes] = await Promise.all([
        fetchSuppliersFromSupabase({ forceRefresh: true }),
        fetchCashierShiftsFromSupabase({ forceRefresh: true })
      ]);
      if (!supRes.needsTableSetup && supRes.data) {
        const deletedSupSet = getDeletedIdsSet('suppliers');
        const remoteClean = supRes.data.filter(
          (s) => s.id && !isDemoSupplierId(s.id) && !deletedSupSet.has(String(s.id).trim())
        );
        setSuppliers((prev) => {
          const map = new Map<string, Supplier>();
          prev
            .filter((s) => s.id && !isDemoSupplierId(s.id) && !deletedSupSet.has(String(s.id).trim()))
            .forEach((s) => map.set(s.id, s));
          remoteClean.forEach((s) => map.set(s.id, s));
          const merged = Array.from(map.values());
          persistSuppliersNow(merged);
          return merged;
        });
      }
      if (!shiftRes.needsTableSetup && shiftRes.data) {
        const deletedShiftSet = getDeletedIdsSet('cashier_shifts');
        const remoteClean = shiftRes.data.filter(
          (sh) => sh.id && !String(sh.id).startsWith('DEMO-') && !deletedShiftSet.has(String(sh.id).trim())
        );
        setCashierShifts((prev) => {
          const map = new Map<string, CashierShiftSession>();
          prev
            .filter((sh) => sh.id && !String(sh.id).startsWith('DEMO-') && !deletedShiftSet.has(String(sh.id).trim()))
            .forEach((sh) => map.set(sh.id, sh));
          remoteClean.forEach((sh) => map.set(sh.id, sh));
          return Array.from(map.values()).sort((a, b) =>
            `${b.openDate || ''} ${b.openTime || ''}`.localeCompare(`${a.openDate || ''} ${a.openTime || ''}`)
          );
        });
      }
    } catch {}
  }, [isDemoActive, persistSuppliersNow]);

  // Handler: Sync Now (2-Way Real-Time Cloud Sync for ALL Domains Across All Employee Accounts)
  const handleSyncNow = async (): Promise<{
    success?: boolean;
    branchCount?: number;
    transferCount?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    setIsSyncing(true);
    addAuditLog('Sync Semua Akun', `Sinkronisasi menyeluruh seluruh data lintas akun pegawai (${currentBranch.name})`);

    if (isDemoActive || isDemoMode()) {
      setTimeout(() => {
        setIsSyncing(false);
        setBranches((prev) =>
          prev.map((b) => ({
            ...b,
            lastSyncTime: 'Baru saja (Demo)',
            syncStatus: 'Tersinkronisasi'
          }))
        );
      }, 600);
      return {
        success: true,
        isDemo: true,
        branchCount: branches.length,
        transferCount: transfers.length
      };
    }

    try {
      // Tombol Sinkronkan manual selalu melakukan rekonsiliasi penuh (reset delta cursor cache & cooldown tab)
      clearAllTableDeltaCaches();
      await clearAllSharedServerCaches();
      lastDomainSyncAtRef.current = {};

      const [brRes, trfRes] = await Promise.all([
        fetchBranchesFromSupabase({ forceRefresh: true }),
        fetchBranchTransfersFromSupabase({ forceRefresh: true }),
        handleSyncMedicinesSupabase(),
        handleSyncFacilityProfilesSupabase(),
        refreshStaffFromCloud({ silent: true }),
        handleSyncTransactionsSupabase(),
        handleSyncPatientsAndFrontOfficeSupabase(),
        handleSyncSuppliersAndShiftsSupabase(),
        handleSyncStockMutationsSupabase(),
        handleSyncOpnameRecordsSupabase(),
        handleSyncPurchaseInvoicesSupabase(),
        handleSyncPurchaseOrdersSupabase(),
        handleSyncPurchaseReturnsSupabase(),
        handleSyncDisposalHistorySupabase(),
        handleSyncRmeSupabase({ silentAudit: true }),
        handleSyncLabRecordsSupabase(),
        handleSyncMorbiditySupabase(),
        handleSyncMitraSupabase(),
        handleSyncPromoDiscountSupabase(),
        handleSyncFeeConfigSupabase(),
        handleSyncFeeLedgerSupabase(),
        handleSyncSchedulesSupabase(),
        handleSyncConsignmentSupabase(),
        handleSyncMarketingCampaignsSupabase(),
        handleSyncDebtReceivableCashFlowSupabase(),
        syncAllAccountingEntriesWithSupabase().then(() => emitAccountingEntriesUpdated()).catch(() => {}),
        syncAllAttendanceWithSupabase()
          .then((attRes) => {
            if (attRes.records) setGlobalAttendanceRecords(attRes.records);
          })
          .catch(() => {})
      ]);

      if (!brRes.error && !brRes.needsTableSetup && brRes.data !== null) {
        markBootDomainSynced('branches');
      }

      const needsSetup = Boolean(brRes.needsTableSetup || trfRes.needsTableSetup);
      setMultiCabangNeedsTableSetup(needsSetup);

      if (needsSetup) {
        setIsSyncing(false);
        return {
          success: false,
          needsTableSetup: true,
          error: brRes.error || trfRes.error || 'Tabel cabang / transfer_stok_cabang belum dibuat di Supabase.'
        };
      }

      const nowTimeLabel = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit'
      }) + ' WIB';

      const brMap = new Map<string, Branch>();
      branches
        .filter((b) => !isDemoBranchId(b.id))
        .forEach((b) =>
          brMap.set(b.id, {
            ...b,
            syncStatus: 'Tersinkronisasi',
            lastSyncTime: nowTimeLabel
          })
        );
      (brRes.data || []).forEach((b) =>
        brMap.set(b.id, {
          ...b,
          syncStatus: 'Tersinkronisasi',
          lastSyncTime: nowTimeLabel
        })
      );
      const mergedBranches = Array.from(brMap.values());
      if (mergedBranches.length > 0 && !mergedBranches.some((b) => b.isCentral)) {
        mergedBranches[0] = { ...mergedBranches[0], isCentral: true };
      }

      setBranches(mergedBranches);
      setCurrentBranch((curr) => mergedBranches.find((b) => b.id === curr.id) || mergedBranches[0] || curr);
      await seedBranchesToSupabase(mergedBranches);

      const trfMap = new Map<string, StockTransfer>();
      transfers
        .filter((t) => !isDemoTransferId(t.id))
        .forEach((t) => trfMap.set(t.id, t));
      (trfRes.data || []).forEach((t) => trfMap.set(t.id, t));
      const mergedTransfers = Array.from(trfMap.values()).sort((a, b) =>
        b.date.localeCompare(a.date)
      );

      setTransfers(mergedTransfers);
      if (mergedTransfers.length > 0) {
        await seedBranchTransfersToSupabase(mergedTransfers);
      }

      setIsSyncing(false);
      return {
        success: true,
        branchCount: mergedBranches.length,
        transferCount: mergedTransfers.length
      };
    } catch (err: any) {
      setIsSyncing(false);
      return {
        success: false,
        error: err?.message || String(err)
      };
    }
  };

  // Handler: Queue Status Update
  const handleUpdateQueueStatus = (nomor: string, newStatus: PatientQueue['status']) => {
    setQueue((prev) => {
      if (newStatus === 'Selesai' || newStatus === 'Batal') {
        const removedItems = prev.filter((q) => q.nomor === nomor);
        const nextQueue = prev.filter((q) => q.nomor !== nomor);
        if (removedItems.length > 0) {
          flushQueueToCloudNow(nextQueue, removedItems);
        }
        return nextQueue;
      }
      return prev.map((q) => (q.nomor === nomor ? { ...q, status: newStatus } : q));
    });
    addAuditLog('Live Antrean', `Status antrean ${nomor} diperbarui menjadi '${newStatus}'`);
  };

  const handleCallNext = () => {
    if (queue.length === 0) return;
    const current = queue.find((q) => q.status === 'Diperiksa') || queue[0];
    if (current) {
      handleUpdateQueueStatus(current.nomor, 'Selesai');
    }
  };

  // Handler: Save RME & Dispatch E-Prescription
  const handleSaveRME = (record: RMERecord, prescription?: EPrescription) => {
    setRmeRecords((prev) => {
      const next = [record, ...prev.filter((r) => r.id !== record.id)];
      persistRmeNow(next);
      return next;
    });
    // Otomatis bersihkan pasien yang sudah selesai diperiksa dari antrean Ruang Periksa & sinkronkan ke cloud dengan tombstone
    setQueue((prev) => {
      const removedItems = prev.filter((q) => isQueueMatchedByRmeRecord(q, record));
      const nextQueue = prev.filter((q) => !isQueueMatchedByRmeRecord(q, record));
      if (removedItems.length > 0) {
        flushQueueToCloudNow(nextQueue, removedItems);
      }
      return nextQueue;
    });
    if (prescription) {
      setPrescriptions((prev) => {
        const next = [prescription, ...prev.filter((p) => p.id !== prescription.id)];
        persistPrescriptionsNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('prescriptions', [prescription.id]);
        syncPrescriptionToSupabase(prescription)
          .then((res) => {
            if (res.success) confirmCloudSync('prescriptions', [prescription.id]);
          })
          .catch((err) => console.warn('Supabase prescription sync error:', err));
      }
    }
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('rme_records', [record.id]);
      syncRmeToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) setRmeNeedsTableSetup(true);
          if (res.success) {
            confirmCloudSync('rme_records', [record.id]);
            const matchedPat = patients.find(
              (p) =>
                p.noRm === record.rmId ||
                p.id === record.rmId ||
                (record.nik && p.nik === record.nik) ||
                p.name.toLowerCase() === record.patientName.toLowerCase()
            );
            enqueueClinicalSatuSehatBackground({
              rmeRecord: record,
              patient: matchedPat,
              prescription
            });
          }
        })
        .catch((err) => console.warn('Supabase RME sync error:', err));
    }
    addAuditLog('RME Dokter', `Pemeriksaan RME pasien ${record.patientName} (${record.rmId}) disimpan.`);
  };

  // Handler: Add Manual RME Record from Arsip e-RME with Two-Way Supabase Sync Feedback
  const handleAddManualRME = async (
    record: RMERecord,
    prescription?: EPrescription
  ): Promise<{
    success: boolean;
    syncedToCloud?: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    setRmeRecords((prev) => {
      const next = [record, ...prev.filter((r) => r.id !== record.id)];
      persistRmeNow(next);
      return next;
    });
    // Otomatis keluarkan pasien dari antrean Ruang Periksa jika RME manualnya sudah diinput
    setQueue((prev) => {
      const removedItems = prev.filter((q) => isQueueMatchedByRmeRecord(q, record));
      const nextQueue = prev.filter((q) => !isQueueMatchedByRmeRecord(q, record));
      if (removedItems.length > 0) {
        flushQueueToCloudNow(nextQueue, removedItems);
      }
      return nextQueue;
    });

    if (prescription) {
      setPrescriptions((prev) => {
        const next = [prescription, ...prev.filter((p) => p.id !== prescription.id)];
        persistPrescriptionsNow(next);
        return next;
      });
    }

    addAuditLog('RME Dokter', `Input RME manual pasien ${record.patientName} (${record.rmId}) disimpan.`);

    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true };
    }

    if (prescription) {
      markIdsPendingSync('prescriptions', [prescription.id]);
      syncPrescriptionToSupabase(prescription)
        .then((rxRes) => {
          if (rxRes.success) confirmCloudSync('prescriptions', [prescription.id]);
        })
        .catch((err) => console.warn('Supabase manual RME prescription sync error:', err));
    }

    markIdsPendingSync('rme_records', [record.id]);
    try {
      const res = await syncRmeToSupabase(record);
      if (res.needsTableSetup) {
        setRmeNeedsTableSetup(true);
      }
      if (res.success) {
        confirmCloudSync('rme_records', [record.id]);
        const matchedPat = patients.find(
          (p) =>
            p.noRm === record.rmId ||
            p.id === record.rmId ||
            (record.nik && p.nik === record.nik) ||
            p.name.toLowerCase() === record.patientName.toLowerCase()
        );
        enqueueClinicalSatuSehatBackground({
          rmeRecord: record,
          patient: matchedPat,
          prescription
        });
        return { success: true, syncedToCloud: true };
      }
      return {
        success: false,
        syncedToCloud: false,
        needsTableSetup: res.needsTableSetup,
        error: res.error
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn('Supabase manual RME sync error:', msg);
      return {
        success: false,
        syncedToCloud: false,
        error: msg
      };
    }
  };

  // Handler: Update RME Record & Auto-Sync Antrean E-Resep, POS Kasir, Faktur Penjualan & Ledger
  const handleUpdateRME = (updatedRecord: RMERecord): RmeUpdateSyncResult => {
    const cleanUpdatedId = String(updatedRecord?.id || '').trim();
    if (!cleanUpdatedId || getDeletedIdsSet('rme_records').has(cleanUpdatedId)) {
      return { updatedPosIds: [], updatedFakturIds: [] };
    }
    const prevRecord = rmeRecordsRef.current.find((rec) => rec.id === updatedRecord.id);

    const matchedPatient = findMatchingPatient(
      patients,
      updatedRecord.rmId,
      updatedRecord.patientName,
      updatedRecord.nik
    );
    const sanitizedAge = isValidHumanAge(updatedRecord.age) && Number(updatedRecord.age) > 0
      ? Math.round(Number(updatedRecord.age))
      : resolveSafePatientAge(matchedPatient, prevRecord?.age);
    const sanitizedNik = isPlaceholderNik(updatedRecord.nik)
      ? resolveValidNik(matchedPatient?.nik, updatedRecord.nik)
      : updatedRecord.nik;
    const sanitizedGender: 'Laki-laki' | 'Perempuan' =
      updatedRecord.gender === 'Perempuan' ||
      (!updatedRecord.gender && matchedPatient?.gender === 'Perempuan')
        ? 'Perempuan'
        : 'Laki-laki';

    const finalRecord: RMERecord = {
      ...updatedRecord,
      age: sanitizedAge,
      nik: sanitizedNik,
      gender: sanitizedGender
    };

    setRmeRecords((prev) => {
      const next = prev.map((rec) => (rec.id === finalRecord.id ? finalRecord : rec));
      persistRmeNow(next);
      return next;
    });

    const nextItems = finalRecord.prescription ? [...finalRecord.prescription] : [];
    const nextTimestamp = `${finalRecord.date} ${finalRecord.time}`.trim();

    let rxToSync: EPrescription | null = null;
    let rxIdToDelete: string | null = null;
    let linkedRxId: string | null = null;
    let processedPosTrxIdFromRx: string | null = null;

    const currentPrescriptions = prescriptionsRef.current;
    let matchedIdx = currentPrescriptions.findIndex((rx) => rx.rmeRecordId === finalRecord.id);
    if (matchedIdx === -1 && prevRecord) {
      const prevTs = `${prevRecord.date} ${prevRecord.time}`.trim();
      matchedIdx = currentPrescriptions.findIndex(
        (rx) => rx.rmId === prevRecord.rmId && rx.timestamp.trim() === prevTs
      );
    }
    if (matchedIdx === -1 && prevRecord) {
      matchedIdx = currentPrescriptions.findIndex(
        (rx) =>
          rx.rmId === prevRecord.rmId &&
          rx.timestamp.startsWith(prevRecord.date) &&
          rx.status === 'Pending Skrining'
      );
    }
    if (matchedIdx === -1 && prevRecord) {
      matchedIdx = currentPrescriptions.findIndex(
        (rx) => rx.rmId === prevRecord.rmId && rx.timestamp.startsWith(prevRecord.date)
      );
    }

    let deferredCloudRxCheck = false;

    if (matchedIdx !== -1) {
      const target = currentPrescriptions[matchedIdx];
      linkedRxId = target.id;
      processedPosTrxIdFromRx =
        target.screeningChecks?.posQueueMeta?.processedPosTrxId || null;

      if (nextItems.length === 0 && target.status === 'Pending Skrining') {
        rxIdToDelete = target.id;
        markIdsDeleted('prescriptions', [target.id]);
        setPrescriptions((prev) => {
          const next = prev.filter((rx) => rx.id !== target.id);
          persistPrescriptionsNow(next);
          return next;
        });
      } else {
        const revertedFromReject = target.status === 'Ditolak' && nextItems.length > 0;
        const updatedRx: EPrescription = {
          ...target,
          rmeRecordId: finalRecord.id,
          rmId: finalRecord.rmId,
          patientName: finalRecord.patientName,
          doctorName: finalRecord.doctorName,
          items: nextItems,
          assignedStaff: finalRecord.assignedStaff ? [...finalRecord.assignedStaff] : target.assignedStaff,
          timestamp: nextTimestamp || target.timestamp,
          branchId: finalRecord.branchId || target.branchId,
          status: revertedFromReject ? 'Pending Skrining' : target.status,
          screeningNotes: revertedFromReject
            ? 'Diperbarui dari Edit e-RME — menunggu skrining ulang apoteker.'
            : target.screeningNotes
        };
        rxToSync = updatedRx;
        if (activePrescriptionForPOS?.id === target.id) {
          setActivePrescriptionForPOS(updatedRx);
        }
        setPrescriptions((prev) => {
          const next = prev.map((rx) => (rx.id === target.id ? updatedRx : rx));
          persistPrescriptionsNow(next);
          return next;
        });
      }
    } else if (nextItems.length > 0) {
      // Pengamanan Anti-Duplikat: cek dulu apakah RME ini sudah memiliki transaksi E-Resep di POS lokal
      const normalizeDateKey = (raw?: string): string => {
        const s = String(raw || '').trim();
        if (!s) return '';
        const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
        const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
        if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
        return '';
      };
      const targetNameLow = String(prevRecord?.patientName || finalRecord.patientName || '').trim().toLowerCase();
      const targetRmLow = String(prevRecord?.rmId || finalRecord.rmId || '').trim().toLowerCase();
      const targetDateKey = normalizeDateKey(prevRecord?.date || finalRecord.date);

      const matchedPaidEresepTrx = transactionsRef.current.find((trx) => {
        if (trx.status === 'Dibatalkan' || trx.status === 'Diretur') return false;
        const rxItem = (trx.items || []).find(
          (it) => Boolean(it.prescriptionId) || String(it.id || '').startsWith('ERESEP-RX-')
        );
        if (!rxItem) return false;
        const trxDateKey = normalizeDateKey(trx.date);
        if (targetDateKey && trxDateKey && trxDateKey !== targetDateKey) return false;
        const trxRmLow = String(trx.rmId || '').trim().toLowerCase();
        const trxCustLow = String(trx.customerName || '').trim().toLowerCase();
        return Boolean(
          (targetRmLow && trxRmLow && trxRmLow === targetRmLow) ||
            (targetNameLow && trxCustLow && trxCustLow === targetNameLow)
        );
      });

      const paidRxItem = matchedPaidEresepTrx?.items.find(
        (it) => Boolean(it.prescriptionId) || String(it.id || '').startsWith('ERESEP-RX-')
      );
      const existingRxIdFromTrx =
        paidRxItem?.prescriptionId ||
        (paidRxItem?.id && String(paidRxItem.id).startsWith('ERESEP-')
          ? String(paidRxItem.id).replace(/^ERESEP-/, '')
          : null);

      if (existingRxIdFromTrx && matchedPaidEresepTrx) {
        // Resep untuk RME ini SUDAH selesai dibayar di POS — jangan buat duplikat Pending Skrining
        linkedRxId = existingRxIdFromTrx;
        processedPosTrxIdFromRx = matchedPaidEresepTrx.id;
      } else if (!isDemoActive && !isDemoMode()) {
        // Verifikasi ringan ke Supabase sebelum membuat E-Resep baru agar tidak menduplikasi resep dari perangkat lain
        deferredCloudRxCheck = true;
        const buildFallbackNewRx = (): EPrescription => ({
          id: `RX-${Date.now().toString().slice(-4)}`,
          rmeRecordId: finalRecord.id,
          rmId: finalRecord.rmId,
          patientName: finalRecord.patientName,
          doctorName: finalRecord.doctorName,
          items: nextItems,
          status: 'Pending Skrining',
          timestamp: nextTimestamp || new Date().toLocaleString('id-ID'),
          assignedStaff: finalRecord.assignedStaff ? [...finalRecord.assignedStaff] : [],
          screeningChecks: {
            admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
            farmasetik: { bentukSediaan: true, dosis: true, stabilitas: true, kompatibilitas: true },
            klinis: { tepatDosis: true, tepatWaktu: true, kontraIndikasi: true, interaksi: true }
          },
          branchId: finalRecord.branchId || 'BR-01'
        });

        const prevHadPrescription = Boolean(prevRecord?.prescription && prevRecord.prescription.length > 0);
        void (async () => {
          const cloudRes = await fetchExistingPrescriptionForRmeFromSupabase(
            finalRecord.id,
            finalRecord.rmId,
            finalRecord.date
          ).catch(() => ({ data: null, error: 'lookup_failed' }));

          if (cloudRes.data) {
            const existingCloudRx = cloudRes.data;
            const revertedFromReject = existingCloudRx.status === 'Ditolak' && nextItems.length > 0;
            const syncedExistingRx: EPrescription = {
              ...existingCloudRx,
              rmeRecordId: finalRecord.id,
              rmId: finalRecord.rmId,
              patientName: finalRecord.patientName,
              doctorName: finalRecord.doctorName,
              items: nextItems,
              assignedStaff: finalRecord.assignedStaff
                ? [...finalRecord.assignedStaff]
                : existingCloudRx.assignedStaff,
              timestamp: nextTimestamp || existingCloudRx.timestamp,
              branchId: finalRecord.branchId || existingCloudRx.branchId,
              status: revertedFromReject ? 'Pending Skrining' : existingCloudRx.status,
              screeningNotes: revertedFromReject
                ? 'Diperbarui dari Edit e-RME — menunggu skrining ulang apoteker.'
                : existingCloudRx.screeningNotes
            };
            setPrescriptions((prev) => {
              const exists = prev.some((rx) => rx.id === syncedExistingRx.id);
              const next = exists
                ? prev.map((rx) => (rx.id === syncedExistingRx.id ? syncedExistingRx : rx))
                : [syncedExistingRx, ...prev];
              persistPrescriptionsNow(next);
              return next;
            });
            markIdsPendingSync('prescriptions', [syncedExistingRx.id]);
            syncPrescriptionToSupabase(syncedExistingRx)
              .then((res) => {
                if (res.success) confirmCloudSync('prescriptions', [syncedExistingRx.id]);
              })
              .catch((err) => console.warn('Supabase prescription update error:', err));
            return;
          }

          // Jika lookup Supabase gagal (offline) dan RME sebelumnya sudah pernah punya resep,
          // jangan membuat duplikat Pending Skrining secara membabi-buta.
          if (cloudRes.error && prevHadPrescription) {
            return;
          }

          const newRx = buildFallbackNewRx();
          setPrescriptions((prev) => {
            if (prev.some((rx) => rx.rmeRecordId === finalRecord.id)) return prev;
            const next = [newRx, ...prev];
            persistPrescriptionsNow(next);
            return next;
          });
          markIdsPendingSync('prescriptions', [newRx.id]);
          syncPrescriptionToSupabase(newRx)
            .then((res) => {
              if (res.success) confirmCloudSync('prescriptions', [newRx.id]);
            })
            .catch((err) => console.warn('Supabase new prescription from RME edit sync error:', err));
        })();
      } else {
        // Mode Demo / Sandbox lokal
        const newRx: EPrescription = {
          id: `RX-${Date.now().toString().slice(-4)}`,
          rmeRecordId: finalRecord.id,
          rmId: finalRecord.rmId,
          patientName: finalRecord.patientName,
          doctorName: finalRecord.doctorName,
          items: nextItems,
          status: 'Pending Skrining',
          timestamp: nextTimestamp || new Date().toLocaleString('id-ID'),
          assignedStaff: finalRecord.assignedStaff ? [...finalRecord.assignedStaff] : [],
          screeningChecks: {
            admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
            farmasetik: { bentukSediaan: true, dosis: true, stabilitas: true, kompatibilitas: true },
            klinis: { tepatDosis: true, tepatWaktu: true, kontraIndikasi: true, interaksi: true }
          },
          branchId: finalRecord.branchId || 'BR-01'
        };
        rxToSync = newRx;
        linkedRxId = newRx.id;
        setPrescriptions((prev) => {
          const next = [newRx, ...prev];
          persistPrescriptionsNow(next);
          return next;
        });
      }
    }

    if (rxIdToDelete) {
      if (isDemoActive || isDemoMode()) {
        confirmCloudDeletes('prescriptions', [rxIdToDelete]);
      } else {
        deletePrescriptionFromSupabase(rxIdToDelete)
          .then((res) => {
            if (res.success) confirmCloudDeletes('prescriptions', [rxIdToDelete!]);
          })
          .catch((err) => console.warn('Supabase prescription delete error:', err));
      }
    } else if (rxToSync && !deferredCloudRxCheck) {
      if (!isDemoActive && !isDemoMode()) {
        const syncId = rxToSync.id;
        markIdsPendingSync('prescriptions', [syncId]);
        syncPrescriptionToSupabase(rxToSync)
          .then((res) => {
            if (res.success) confirmCloudSync('prescriptions', [syncId]);
          })
          .catch((err) => console.warn('Supabase prescription update error:', err));
      }
    }

    // Otomatis perbaharui format etiket lama di penyimpanan jika RME atau E-Resep diperbaharui
    syncStoredMedicationLabelWithPrescription({
      rxIds: [finalRecord.id, `CRX/${finalRecord.id}`, linkedRxId || ''].filter(Boolean),
      rmId: finalRecord.rmId,
      patientName: finalRecord.patientName,
      patientAge: finalRecord.age ? String(finalRecord.age) : undefined,
      patientGender: finalRecord.gender,
      doctorName: finalRecord.doctorName,
      date: finalRecord.date,
      prescription: nextItems,
      medicines
    });

    // Auto-sync Riwayat Penjualan terkait (baik POS Kasir maupun Faktur Penjualan)
    const normalizeTrxYmd = (rawDate?: string): string => {
      if (!rawDate) return '';
      const trimmed = rawDate.trim();
      const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (iso) {
        return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
      }
      const dmy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
      }
      return trimmed.split(' ')[0].split('T')[0];
    };

    const normText = (s?: string): string =>
      String(s || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    const replaceTrxDatePreservingTime = (existingDate: string, newYmd: string): string => {
      if (!newYmd) return existingDate;
      const commaIdx = existingDate.indexOf(',');
      if (commaIdx !== -1 && /^\d{1,2}\/\d{1,2}\/\d{4}/.test(existingDate)) {
        const [y, m, d] = newYmd.split('-');
        return `${Number(d)}/${Number(m)}/${y}${existingDate.slice(commaIdx)}`;
      }
      return newYmd;
    };

    const prevRmNorm = normText(prevRecord?.rmId);
    const prevNameNorm = normText(prevRecord?.patientName);
    const prevDoctorNorm = normText(prevRecord?.doctorName);
    const prevDateYmd = normalizeTrxYmd(prevRecord?.date);
    const nextDateYmd = normalizeTrxYmd(finalRecord.date);
    const isGenericPrevName =
      !prevNameNorm ||
      prevNameNorm === 'reguler' ||
      prevNameNorm === 'pelanggan umum' ||
      prevNameNorm === 'umum' ||
      prevNameNorm === '-';

    const patientChanged =
      Boolean(prevRecord) &&
      (normText(prevRecord?.patientName) !== normText(finalRecord.patientName) ||
        normText(prevRecord?.rmId) !== normText(finalRecord.rmId));
    const doctorChanged =
      Boolean(prevRecord) &&
      normText(prevRecord?.doctorName) !== normText(finalRecord.doctorName);
    const dateChanged = Boolean(prevDateYmd && nextDateYmd && prevDateYmd !== nextDateYmd);

    const updatedTransactionsMap = new Map<string, Transaction>();
    const updatedPosIds: string[] = [];
    const updatedFakturIds: string[] = [];
    let workingRmeCorrectionMeds = medicinesRef.current;
    const rmeCorrectedMedsMap = new Map<string, Medicine>();
    const rmeCorrectionMutations: StockMutation[] = [];
    const rmeCorrectedSaleTrxIds = new Set<string>();

    transactionsRef.current.forEach((trx) => {
      if (String(trx.type || '').toUpperCase() === 'PIUTANG_AWAL') return;
      const trxTypeUpper = String(trx.type || 'REGULER').trim().toUpperCase();
      const trxRmNorm = normText(trx.rmId);
      const trxCustNorm = normText(trx.customerName);
      const trxDescLower = (trx.description || '').toLowerCase();
      const trxYmd = normalizeTrxYmd(trx.date);

      const matchesProcessedId = Boolean(processedPosTrxIdFromRx && trx.id === processedPosTrxIdFromRx);
      const matchesRxRef = Boolean(
        linkedRxId &&
          (trxDescLower.includes(`#${linkedRxId.toLowerCase()}`) ||
            (trx.items || []).some((it) => it.prescriptionId === linkedRxId))
      );
      const matchesRmeRef =
        trxDescLower.includes(`#${finalRecord.id.toLowerCase()}`) ||
        trxDescLower.includes(finalRecord.id.toLowerCase());
      const matchesRmAndDate = Boolean(
        prevRmNorm &&
          trxRmNorm === prevRmNorm &&
          (!prevDateYmd || !trxYmd || trxYmd === prevDateYmd)
      );
      const matchesSameDayFallback = Boolean(
        !trxRmNorm &&
          prevNameNorm &&
          !isGenericPrevName &&
          trxCustNorm === prevNameNorm &&
          prevDateYmd &&
          trxYmd === prevDateYmd &&
          (trxTypeUpper === 'KLINIK' ||
            trxTypeUpper === 'FAKTUR_PENJUALAN' ||
            trxTypeUpper === 'MITRA' ||
            trxDescLower.includes('resep') ||
            (prevDoctorNorm && normText(trx.doctorName) === prevDoctorNorm))
      );

      if (
        !matchesProcessedId &&
        !matchesRxRef &&
        !matchesRmeRef &&
        !matchesRmAndDate &&
        !matchesSameDayFallback
      ) {
        return;
      }

      const nextCustomerName = finalRecord.patientName || trx.customerName;
      const nextRmId = finalRecord.rmId || trx.rmId;
      const nextAddress =
        matchedPatient?.address && (patientChanged || !trx.customerAddress)
          ? matchedPatient.address
          : trx.customerAddress;
      const nextPhone =
        matchedPatient?.phone && (patientChanged || !trx.customerPhone)
          ? matchedPatient.phone
          : trx.customerPhone;
      const nextDoctorName =
        doctorChanged || !trx.doctorName || trx.doctorName === 'Internal'
          ? finalRecord.doctorName || trx.doctorName
          : trx.doctorName;
      const nextDate =
        dateChanged && trxYmd === prevDateYmd
          ? replaceTrxDatePreservingTime(trx.date, nextDateYmd)
          : trx.date;

      let nextDescription = trx.description || '';
      if (prevRecord?.patientName && prevRecord.patientName !== nextCustomerName) {
        const escapedPrevName = prevRecord.patientName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        nextDescription = nextDescription.replace(
          new RegExp(escapedPrevName, 'gi'),
          nextCustomerName
        );
      }
      if (prevRecord?.rmId && nextRmId && prevRecord.rmId !== nextRmId) {
        const escapedPrevRm = prevRecord.rmId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        nextDescription = nextDescription.replace(new RegExp(escapedPrevRm, 'gi'), nextRmId);
      }

      const assignedStaffChanged =
        JSON.stringify(prevRecord?.assignedStaff || []) !==
        JSON.stringify(finalRecord.assignedStaff || []);

      // Jika APJ/Owner mengoreksi obat pada resep RME yang sudah memiliki transaksi POS/Penjualan selesai,
      // otomatis sesuaikan item transaksi, stok Master Obat, Batch FEFO, Kartu Stok/Mutasi & Penjualan per Item
      const isActiveCompletedSale =
        (trx.status || 'Selesai') === 'Selesai' && isOwnerAdminRole(activeRole);
      const rxSyncCandidate = isActiveCompletedSale
        ? buildCorrectedSalesItemsFromRmePrescription({
            trx,
            prevPrescription: prevRecord?.prescription || [],
            nextPrescription: finalRecord.prescription || [],
            medicines: workingRmeCorrectionMeds
          })
        : { nextItems: trx.items || [], changed: false };

      const hasChange =
        trx.customerName !== nextCustomerName ||
        (trx.rmId || '') !== (nextRmId || '') ||
        (trx.customerAddress || '') !== (nextAddress || '') ||
        (trx.customerPhone || '') !== (nextPhone || '') ||
        (trx.doctorName || '') !== (nextDoctorName || '') ||
        trx.date !== nextDate ||
        (trx.description || '') !== nextDescription ||
        assignedStaffChanged ||
        rxSyncCandidate.changed;

      if (!hasChange) return;

      let workingTrxBase: Transaction = {
        ...trx,
        rmId: nextRmId || undefined,
        customerName: nextCustomerName,
        customerAddress: nextAddress,
        customerPhone: nextPhone,
        doctorName: nextDoctorName,
        date: nextDate,
        description: nextDescription
      };

      if (rxSyncCandidate.changed) {
        const allowNegPos = Boolean(getSavedPharmacyProfile().allowPosZeroOrNegativeStock);
        const corrRes = reconcileSalesTransactionCorrection({
          prevTrx: workingTrxBase,
          nextItems: rxSyncCandidate.nextItems,
          currentMedicines: workingRmeCorrectionMeds,
          reason: `Koreksi obat resep e-RME #${finalRecord.id} oleh APJ/Owner`,
          petugas: userName || 'APJ / Owner',
          branchId: currentBranch.id,
          allowNegativeStock: allowNegPos
        });
        workingTrxBase = corrRes.updatedTransaction;
        workingRmeCorrectionMeds = corrRes.nextMedicines;
        corrRes.modifiedMedicines.forEach((m) => rmeCorrectedMedsMap.set(m.id, m));
        if (corrRes.newMutations.length > 0) {
          rmeCorrectionMutations.push(...corrRes.newMutations);
        }
        rmeCorrectedSaleTrxIds.add(trx.id);
      }

      const syncedTrxItems =
        assignedStaffChanged && Array.isArray(workingTrxBase.items)
          ? workingTrxBase.items.map((it) =>
              isJasaCartItem(it)
                ? syncJasaCartItemWithAssignedStaff(
                    it,
                    finalRecord.assignedStaff || [],
                    staffList
                  ).item
                : it
            )
          : workingTrxBase.items;

      const updatedTrx: Transaction = {
        ...workingTrxBase,
        ...(assignedStaffChanged
          ? {
              assignedStaff: finalRecord.assignedStaff,
              items: syncedTrxItems
            }
          : {})
      };

      updatedTransactionsMap.set(trx.id, updatedTrx);
      if (trxTypeUpper === 'FAKTUR_PENJUALAN') {
        updatedFakturIds.push(trx.id);
      } else {
        updatedPosIds.push(trx.id);
      }
    });

    if (rmeCorrectedMedsMap.size > 0) {
      medicinesRef.current = workingRmeCorrectionMeds;
      setMedicines(workingRmeCorrectionMeds);
    }
    if (rmeCorrectionMutations.length > 0) {
      setStockMutations((prev) => {
        const next = [...rmeCorrectionMutations, ...prev];
        persistStockMutationsNow(next);
        return next;
      });
    }

    if (updatedTransactionsMap.size > 0) {
      const nextTransactions = transactionsRef.current.map(
        (t) => updatedTransactionsMap.get(t.id) || t
      );
      setTransactions(() => {
        persistTransactionsNow(nextTransactions);
        return nextTransactions;
      });

      const changedTrxIds = Array.from(updatedTransactionsMap.keys());
      const nowIso = new Date().toISOString();

      // Sinkronkan customer_name / transaction_date / Petugas Bertugas & pembagian jasa pada ledger fee petugas terkait (O(1) hanya transaksi terdampak)
      const updatedFeeRowMap = new Map<string, StaffFeeLedgerEntry>();
      const prevFeeLedger = feeLedgerRef.current || [];
      const prevFeeById = new Map<string, StaffFeeLedgerEntry>(prevFeeLedger.map((e) => [e.id, e]));
      const assignedStaffUpdated =
        JSON.stringify(prevRecord?.assignedStaff || []) !==
        JSON.stringify(finalRecord.assignedStaff || []);
      const affectedTransactions = Array.from(updatedTransactionsMap.values());

      const baseLedger = assignedStaffUpdated
        ? prevFeeLedger.filter((entry) => {
            if (!updatedTransactionsMap.has(entry.transaction_id)) return true;
            // Hapus entri fee lama yang belum dibayar agar direkonsiliasi ulang sesuai Petugas Bertugas terbaru
            return entry.status_pembayaran === 'dibayar';
          })
        : prevFeeLedger;

      let feeLedgerChanged = assignedStaffUpdated && baseLedger.length !== prevFeeLedger.length;
      const patchedLedger = baseLedger.map((entry) => {
        const syncedTrx = updatedTransactionsMap.get(entry.transaction_id);
        if (!syncedTrx) return entry;
        const nextLedgerDate = normalizeTrxYmd(syncedTrx.date) || entry.transaction_date;
        if (
          entry.customer_name === syncedTrx.customerName &&
          entry.transaction_date === nextLedgerDate
        ) {
          return entry;
        }
        feeLedgerChanged = true;
        const patched: StaffFeeLedgerEntry = {
          ...entry,
          customer_name: syncedTrx.customerName,
          transaction_date: nextLedgerDate,
          updated_at: nowIso
        };
        updatedFeeRowMap.set(patched.id, patched);
        return patched;
      });

      const reconciledFeeLedger = assignedStaffUpdated
        ? reconcileFeeLedgerWithTransactions(
            patchedLedger,
            affectedTransactions,
            feeConfig,
            staffList
          )
        : patchedLedger;

      if (assignedStaffUpdated) {
        reconciledFeeLedger.forEach((entry) => {
          if (!updatedTransactionsMap.has(entry.transaction_id)) return;
          const prevEntry = prevFeeById.get(entry.id);
          const isMateriallyChanged =
            !prevEntry ||
            prevEntry.petugas_id !== entry.petugas_id ||
            prevEntry.nama_petugas !== entry.nama_petugas ||
            prevEntry.role_petugas !== entry.role_petugas ||
            prevEntry.total_fee_item !== entry.total_fee_item ||
            prevEntry.subtotal_layanan !== entry.subtotal_layanan ||
            prevEntry.customer_name !== entry.customer_name ||
            prevEntry.transaction_date !== entry.transaction_date;
          if (isMateriallyChanged) {
            feeLedgerChanged = true;
            updatedFeeRowMap.set(entry.id, entry);
          }
        });
      }

      if (feeLedgerChanged) {
        persistFeeLedgerNow(reconciledFeeLedger);
        setFeeLedger(reconciledFeeLedger);
      }
      const updatedFeeRows = Array.from(updatedFeeRowMap.values());

      // Sinkronkan customerName & koreksi item konsinyasi pada ledger konsinyasi terkait (jika ada)
      const updatedConsMap = new Map<string, ConsignmentSaleLedgerEntry>();
      let workingConsLedger = consignmentSalesLedgerRef.current || [];
      let consLedgerChanged = false;

      if (rmeCorrectedSaleTrxIds.size > 0) {
        rmeCorrectedSaleTrxIds.forEach((trxId) => {
          const correctedTrx = updatedTransactionsMap.get(trxId);
          if (!correctedTrx) return;
          const consRes = reconcileConsignmentLedgerForCorrectedTransaction({
            prevLedger: workingConsLedger,
            updatedTrx: correctedTrx,
            medicines: workingRmeCorrectionMeds,
            reason: `Koreksi obat resep e-RME #${finalRecord.id} oleh APJ/Owner`
          });
          if (consRes.changed) {
            workingConsLedger = consRes.nextLedger;
            consLedgerChanged = true;
            consRes.changedEntries.forEach((e) => updatedConsMap.set(e.id, e));
          }
        });
      }

      workingConsLedger = workingConsLedger.map((entry) => {
        const syncedTrx = updatedTransactionsMap.get(entry.transactionId);
        if (!syncedTrx) return entry;
        if (entry.customerName === syncedTrx.customerName) return entry;
        consLedgerChanged = true;
        const patched: ConsignmentSaleLedgerEntry = {
          ...entry,
          customerName: syncedTrx.customerName,
          updatedAt: nowIso
        };
        updatedConsMap.set(patched.id, patched);
        return patched;
      });

      if (consLedgerChanged) {
        saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, workingConsLedger);
        setConsignmentSalesLedger(workingConsLedger);
      }
      const updatedConsEntries = Array.from(updatedConsMap.values());

      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('transactions', changedTrxIds);
        updatedTransactionsMap.forEach((trx) => {
          syncTransactionToSupabase(trx)
            .then((res) => {
              if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
              if (res.success) confirmCloudSync('transactions', [trx.id]);
            })
            .catch((err) => console.warn('Supabase linked sales sync error:', err));
        });

        if (rmeCorrectedMedsMap.size > 0) {
          rmeCorrectedMedsMap.forEach((med) => {
            syncMedicineWithTracking(med).catch((err) =>
              console.warn('Supabase medicine sync after RME prescription correction error:', err)
            );
          });
        }
        if (rmeCorrectionMutations.length > 0) {
          const mutIds = rmeCorrectionMutations.map((m) => m.id).filter(Boolean);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(rmeCorrectionMutations)
            .then((res) => {
              if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase stock mutation sync after RME correction error:', err));
        }

        if (updatedFeeRows.length > 0) {
          upsertFeeLedgerEntriesToSupabase(updatedFeeRows)
            .then((res) => {
              if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
            })
            .catch((err) => console.warn('Supabase linked fee ledger sync error:', err));
        }
        if (updatedConsEntries.length > 0) {
          syncConsignmentLedgerEntriesToSupabase(updatedConsEntries).catch((err) =>
            console.warn('Supabase linked consignment sync error:', err)
          );
        }
      }
    }

    // Sinkronkan dokumen hasil pemeriksaan Lab (jika ada pada kunjungan & pasien yang sama)
    const updatedLabRecordsList: LabTestRecord[] = [];
    labRecordsRef.current.forEach((lab) => {
      const labRmNorm = normText(lab.rmId);
      const labNameNorm = normText(lab.patientName);
      const labDateYmd = normalizeTrxYmd(lab.date);
      const sameVisitByRm =
        Boolean(prevRmNorm) &&
        labRmNorm === prevRmNorm &&
        (!prevDateYmd || !labDateYmd || labDateYmd === prevDateYmd);
      const sameVisitByName =
        !labRmNorm &&
        Boolean(prevNameNorm) &&
        !isGenericPrevName &&
        labNameNorm === prevNameNorm &&
        Boolean(prevDateYmd && labDateYmd === prevDateYmd);

      if (!sameVisitByRm && !sameVisitByName) return;

      const nextLabDoctor =
        doctorChanged || !lab.doctorName || lab.doctorName === 'Internal'
          ? finalRecord.doctorName || lab.doctorName
          : lab.doctorName;
      const nextLabRm = finalRecord.rmId || lab.rmId;
      const nextLabPatient = finalRecord.patientName || lab.patientName;
      const nextLabDate = dateChanged && labDateYmd === prevDateYmd ? finalRecord.date : lab.date;

      if (
        (lab.doctorName || '') === (nextLabDoctor || '') &&
        (lab.rmId || '') === (nextLabRm || '') &&
        (lab.patientName || '') === (nextLabPatient || '') &&
        (lab.date || '') === (nextLabDate || '')
      ) {
        return;
      }

      updatedLabRecordsList.push({
        ...lab,
        rmId: nextLabRm,
        patientName: nextLabPatient,
        doctorName: nextLabDoctor,
        date: nextLabDate
      });
    });

    if (updatedLabRecordsList.length > 0) {
      const labMap = new Map(updatedLabRecordsList.map((l) => [l.id, l]));
      setLabRecords((prev) => {
        const next = prev.map((l) => labMap.get(l.id) || l);
        persistLabRecordsNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        const labIds = updatedLabRecordsList.map((l) => l.id);
        markIdsPendingSync('lab_records', labIds);
        updatedLabRecordsList.forEach((lab) => {
          syncLabRecordToSupabase(lab)
            .then((lRes) => {
              if (lRes.needsTableSetup) setLabRecordsNeedsTableSetup(true);
              if (lRes.success) confirmCloudSync('lab_records', [lab.id]);
            })
            .catch((err) => console.warn('Supabase linked lab sync error:', err));
        });
      }
    }

    // Perbaharui payload cetak RME aktif bila menunjuk ke RME yang baru diperbarui
    try {
      const savedActivePrintRme = demoGetItem('latisha_active_print_rme');
      if (savedActivePrintRme) {
        const parsedPrintRme = JSON.parse(savedActivePrintRme);
        if (parsedPrintRme?.id === finalRecord.id) {
          demoSetItem('latisha_active_print_rme', JSON.stringify(finalRecord));
        }
      }
    } catch {
      // ignore storage errors
    }

    // Sinkronkan antrean aktif jika pasien masih ada di antrean hari ini
    setQueue((prev) => {
      let changed = false;
      const next = prev.map((q) => {
        const matchesQueue =
          (prevRmNorm && normText(q.rmId) === prevRmNorm) ||
          (prevNameNorm && normText(q.name) === prevNameNorm && q.status !== 'Selesai');
        if (!matchesQueue) return q;
        changed = true;
        return {
          ...q,
          rmId: finalRecord.rmId || q.rmId,
          name: finalRecord.patientName || q.name,
          nik: finalRecord.nik || q.nik,
          age: finalRecord.age || q.age,
          gender: finalRecord.gender || q.gender
        };
      });
      return changed ? next : prev;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('rme_records', [finalRecord.id]);
      syncRmeToSupabase(finalRecord)
        .then((res) => {
          if (res.needsTableSetup) setRmeNeedsTableSetup(true);
          if (res.success) confirmCloudSync('rme_records', [finalRecord.id]);
        })
        .catch((err) => console.warn('Supabase RME update error:', err));
    }

    const syncedSummaryParts: string[] = [];
    if (updatedPosIds.length > 0) syncedSummaryParts.push(`POS Kasir (${updatedPosIds.join(', ')})`);
    if (updatedFakturIds.length > 0) syncedSummaryParts.push(`Faktur Penjualan (${updatedFakturIds.join(', ')})`);

    addAuditLog(
      'RME Dokter',
      `Catatan RME & penugasan pasien ${finalRecord.patientName} (${finalRecord.rmId}) diperbarui dan disinkronkan ke Antrean E-Resep${
        syncedSummaryParts.length > 0 ? ` serta Riwayat Penjualan [${syncedSummaryParts.join('; ')}]` : ''
      }.`
    );

    return { updatedPosIds, updatedFakturIds };
  };

  // Handler: Delete Single RME Record (Tombstone + Immediate Local Persist + Cloud Delete)
  const handleDeleteRME = async (
    id: string
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { success: true };

    const rxToRemove = prescriptionsRef.current.filter(
      (rx) => rx.rmeRecordId === cleanId && rx.status === 'Pending Skrining'
    );
    const rxIdsToDelete = rxToRemove.map((rx) => rx.id).filter(Boolean);
    if (rxIdsToDelete.length > 0) {
      markIdsDeleted('prescriptions', rxIdsToDelete);
    }

    // Record RME tombstone, evict delta cache & persist immediately before any async cloud call
    markIdsDeleted('rme_records', [cleanId]);
    deleteCachedTableIds(getSupabaseConfig().rmeTable || 'medical_records', [cleanId]);
    try {
      const savedActivePrintRme = demoGetItem('latisha_active_print_rme');
      if (savedActivePrintRme) {
        const parsedPrintRme = JSON.parse(savedActivePrintRme);
        if (String(parsedPrintRme?.id || '').trim() === cleanId) {
          demoRemoveItem('latisha_active_print_rme');
        }
      }
    } catch {}
    setRmeRecords((prev) => {
      const next = prev.filter((rec) => String(rec.id).trim() !== cleanId);
      persistRmeNow(next);
      return next;
    });

    setPrescriptions((prev) => {
      const next = prev.filter((rx) => !(rx.rmeRecordId === cleanId && rx.status === 'Pending Skrining'));
      if (next.length !== prev.length) {
        persistPrescriptionsNow(next);
      }
      return next;
    });

    addAuditLog('RME Dokter', `Catatan RME #${cleanId} berhasil dihapus dari riwayat.`);

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('rme_records', [cleanId]);
      if (rxIdsToDelete.length > 0) confirmCloudDeletes('prescriptions', rxIdsToDelete);
      return { success: true, isDemo: true };
    }

    if (rxIdsToDelete.length > 0) {
      deletePrescriptionsFromSupabase(rxIdsToDelete)
        .then((res) => {
          if (res.success) confirmCloudDeletes('prescriptions', rxIdsToDelete);
        })
        .catch(() => {});
    }

    const rmeDelRes = await deleteRmeFromSupabase(cleanId).catch(
      (err): { success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string } => ({
        success: false,
        error: err?.message || String(err)
      })
    );
    if (rmeDelRes.needsTableSetup) {
      setRmeNeedsTableSetup(true);
    }
    if (rmeDelRes.success) {
      confirmCloudDeletes('rme_records', [cleanId]);
    } else {
      console.warn('Supabase RME delete pending replay:', rmeDelRes.error);
    }
    return rmeDelRes;
  };

  // Handler: Bulk Delete RME Records (Tombstone + Immediate Local Persist + Batch Cloud Delete)
  const handleBulkDeleteRME = async (
    ids: string[]
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    const cleanIds = Array.from(
      new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) return { success: true };

    const idSet = new Set(cleanIds);
    const rxToRemove = prescriptionsRef.current.filter(
      (rx) => rx.rmeRecordId && idSet.has(String(rx.rmeRecordId).trim()) && rx.status === 'Pending Skrining'
    );
    const rxIdsToDelete = rxToRemove.map((rx) => rx.id).filter(Boolean);
    if (rxIdsToDelete.length > 0) {
      markIdsDeleted('prescriptions', rxIdsToDelete);
    }

    markIdsDeleted('rme_records', cleanIds);
    deleteCachedTableIds(getSupabaseConfig().rmeTable || 'medical_records', cleanIds);
    try {
      const savedActivePrintRme = demoGetItem('latisha_active_print_rme');
      if (savedActivePrintRme) {
        const parsedPrintRme = JSON.parse(savedActivePrintRme);
        if (idSet.has(String(parsedPrintRme?.id || '').trim())) {
          demoRemoveItem('latisha_active_print_rme');
        }
      }
    } catch {}
    setRmeRecords((prev) => {
      const next = prev.filter((rec) => !idSet.has(String(rec.id).trim()));
      persistRmeNow(next);
      return next;
    });

    setPrescriptions((prev) => {
      const next = prev.filter(
        (rx) => !(rx.rmeRecordId && idSet.has(String(rx.rmeRecordId).trim()) && rx.status === 'Pending Skrining')
      );
      if (next.length !== prev.length) {
        persistPrescriptionsNow(next);
      }
      return next;
    });

    addAuditLog('RME Dokter', `${cleanIds.length} catatan RME berhasil dihapus secara massal.`);

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('rme_records', cleanIds);
      if (rxIdsToDelete.length > 0) confirmCloudDeletes('prescriptions', rxIdsToDelete);
      return { success: true, isDemo: true };
    }

    if (rxIdsToDelete.length > 0) {
      deletePrescriptionsFromSupabase(rxIdsToDelete)
        .then((res) => {
          if (res.success) confirmCloudDeletes('prescriptions', rxIdsToDelete);
        })
        .catch(() => {});
    }

    const bulkDelRes = await deleteRmesFromSupabase(cleanIds).catch(
      (err): { success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string } => ({
        success: false,
        error: err?.message || String(err)
      })
    );
    if (bulkDelRes.needsTableSetup) {
      setRmeNeedsTableSetup(true);
    }
    if (bulkDelRes.success) {
      confirmCloudDeletes('rme_records', cleanIds);
    } else {
      console.warn('Supabase RME bulk delete pending replay:', bulkDelRes.error);
    }
    return bulkDelRes;
  };

  // Handler: Update Patient in Queue (e.g. vital signs, complaint, RME draft from Doctor SOAP Workspace)
  const handleUpdateQueuePatient = (nomor: string, updatedData: Partial<PatientQueue>) => {
    const nowIso = updatedData.updatedAtIso || new Date().toISOString();
    setQueue((prev) => {
      const nextQueue = prev.map((q) =>
        q.nomor === nomor ? { ...q, ...updatedData, updatedAtIso: nowIso } : q
      );
      flushQueueToCloudNow(nextQueue);
      return nextQueue;
    });
    addAuditLog('Antrean Pasien', `Data pemeriksaan antrean #${nomor} diperbarui oleh Dokter.`);
  };

  // Handlers: Cek Lab & Laboratorium (Tombstone-Safe Two-Way Sync)
  const handleAddLabRecord = (record: LabTestRecord) => {
    setLabRecords((prev) => {
      const next = [record, ...prev.filter((r) => r.id !== record.id)];
      persistLabRecordsNow(next);
      return next;
    });
    addAuditLog('Cek Lab', `Input dokumen hasil lab #${record.id} pasien ${record.patientName}`);
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('lab_records', [record.id]);
      syncLabRecordToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) setLabRecordsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('lab_records', [record.id]);
        })
        .catch((err) => console.warn('Supabase cek lab add sync error:', err));
    }
  };

  const executeLabFollowUpStockSync = async (
    targetRecords: LabTestRecord[]
  ): Promise<{
    success: boolean;
    syncedDocCount: number;
    totalMutationsCreated: number;
    summaryLines: string[];
    isDemo?: boolean;
    error?: string;
  }> => {
    const allowNegativeStock = Boolean(getSavedPharmacyProfile().allowPosZeroOrNegativeStock);
    const result = buildLabFollowUpMutations({
      records: targetRecords,
      currentMedicines: medicinesRef.current,
      currentStockMutations: stockMutationsRef.current,
      currentTransactions: transactionsRef.current,
      petugas: userName,
      branchId: currentBranch.id,
      allowNegativeStock
    });

    if (result.newMutations.length === 0) {
      return {
        success: true,
        syncedDocCount: 0,
        totalMutationsCreated: 0,
        summaryLines: [],
        isDemo: isDemoActive || isDemoMode()
      };
    }

    persistMedicinesNow(result.nextMedicines);
    setMedicines(result.nextMedicines);

    setStockMutations((prev) => {
      const next = [...result.newMutations, ...prev];
      persistStockMutationsNow(next);
      return next;
    });

    addAuditLog(
      'Cek Lab · Mutasi Susulan',
      `Catat ${result.newMutations.length} mutasi stok susulan untuk ${result.processedRecordIds.length} dokumen lab (${result.summaryLines.join('; ')})`
    );

    if (isDemoActive || isDemoMode()) {
      return {
        success: true,
        syncedDocCount: result.processedRecordIds.length,
        totalMutationsCreated: result.newMutations.length,
        summaryLines: result.summaryLines,
        isDemo: true
      };
    }

    for (const modMed of result.modifiedMedicines) {
      enqueueMedicineUpsert(modMed.id);
      updateMedicineStockAndBatchesInSupabase(modMed)
        .then((res) => {
          if (res.success) {
            dequeueMedicineUpsert(modMed.id);
            setMedicinesNeedsTableSetup(false);
          } else if (res.needsTableSetup) {
            setMedicinesNeedsTableSetup(true);
          }
        })
        .catch((err) => console.warn('Supabase medicine lab follow-up sync error:', err));
    }

    const mutIds = result.newMutations.map((m) => m.id).filter(Boolean);
    markIdsPendingSync('stock_mutations', mutIds);
    try {
      const mutRes = await seedStockMutationsToSupabase(result.newMutations);
      if (mutRes.needsTableSetup) setStockMutationsNeedsTableSetup(true);
      if (mutRes.success) {
        confirmCloudSync('stock_mutations', mutIds);
      }
      return {
        success: true,
        syncedDocCount: result.processedRecordIds.length,
        totalMutationsCreated: result.newMutations.length,
        summaryLines: result.summaryLines,
        isDemo: false
      };
    } catch (err: any) {
      return {
        success: true,
        syncedDocCount: result.processedRecordIds.length,
        totalMutationsCreated: result.newMutations.length,
        summaryLines: result.summaryLines,
        error: err?.message || String(err)
      };
    }
  };

  const handleUpdateLabRecord = (
    record: LabTestRecord
  ): { autoSyncedMutations?: number; autoSyncedSummary?: string[] } | void => {
    setLabRecords((prev) => {
      const next = prev.map((r) => (r.id === record.id ? record : r));
      persistLabRecordsNow(next);
      return next;
    });
    addAuditLog('Cek Lab', `Update dokumen hasil lab #${record.id} pasien ${record.patientName}`);
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('lab_records', [record.id]);
      syncLabRecordToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) setLabRecordsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('lab_records', [record.id]);
        })
        .catch((err) => console.warn('Supabase cek lab update sync error:', err));
    }

    const syncInfo = computeLabStockSyncStatus(
      record,
      medicinesRef.current,
      stockMutationsRef.current,
      transactionsRef.current
    );
    const hadPriorLabMutation = syncInfo.totalRecordedQty > 0;
    if (syncInfo.missingItems.length > 0 && (syncInfo.isPaidInPos || hadPriorLabMutation)) {
      const allowNegativeStock = Boolean(getSavedPharmacyProfile().allowPosZeroOrNegativeStock);
      const followUp = buildLabFollowUpMutations({
        records: [record],
        currentMedicines: medicinesRef.current,
        currentStockMutations: stockMutationsRef.current,
        currentTransactions: transactionsRef.current,
        petugas: userName,
        branchId: currentBranch.id,
        allowNegativeStock
      });
      if (followUp.newMutations.length > 0) {
        persistMedicinesNow(followUp.nextMedicines);
        setMedicines(followUp.nextMedicines);
        setStockMutations((prev) => {
          const next = [...followUp.newMutations, ...prev];
          persistStockMutationsNow(next);
          return next;
        });
        addAuditLog(
          'Cek Lab · Auto Mutasi Susulan',
          `Auto-sinkron ${followUp.newMutations.length} mutasi stok susulan saat edit #${record.id} (${followUp.summaryLines.join('; ')})`
        );
        if (!isDemoActive && !isDemoMode()) {
          for (const modMed of followUp.modifiedMedicines) {
            enqueueMedicineUpsert(modMed.id);
            updateMedicineStockAndBatchesInSupabase(modMed)
              .then((res) => {
                if (res.success) {
                  dequeueMedicineUpsert(modMed.id);
                  setMedicinesNeedsTableSetup(false);
                } else if (res.needsTableSetup) {
                  setMedicinesNeedsTableSetup(true);
                }
              })
              .catch((err) => console.warn('Supabase medicine lab auto-sync error:', err));
          }
          const mutIds = followUp.newMutations.map((m) => m.id).filter(Boolean);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(followUp.newMutations)
            .then((res) => {
              if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase stock mutation lab auto-sync error:', err));
        }
        return {
          autoSyncedMutations: followUp.newMutations.length,
          autoSyncedSummary: followUp.summaryLines
        };
      }
    }
  };

  const handleDeleteLabRecord = async (
    id: string
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { success: true };

    const found = labRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
    markIdsDeleted('lab_records', [cleanId]);
    setLabRecords((prev) => {
      const next = prev.filter((r) => String(r.id).trim() !== cleanId);
      persistLabRecordsNow(next);
      return next;
    });
    addAuditLog('Cek Lab', `Hapus dokumen lab #${cleanId} pasien ${found?.patientName || ''}`);

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('lab_records', [cleanId]);
      return { success: true, isDemo: true };
    }

    const res = await deleteLabRecordsFromSupabase([cleanId]).catch((err) => ({
      success: false,
      needsTableSetup: false,
      error: err?.message || String(err)
    }));
    if (res.needsTableSetup) setLabRecordsNeedsTableSetup(true);
    if (res.success) {
      confirmCloudDeletes('lab_records', [cleanId]);
    }
    return res;
  };

  // Handler: Finish Queue from Doctor's room (hapus nomor antrean & duplikat pasien terkait + catat tombstone, lalu langsung sinkron ke cloud)
  const handleFinishDoctorQueue = (nomor: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.nomor === nomor);
      const targetRm = String(target?.rmId || '').trim().toLowerCase();
      const targetName = normalizeQueuePatientName(target?.name);
      const isMatchingRemoved = (q: PatientQueue): boolean => {
        if (q.nomor === nomor) return true;
        if (target) {
          const qRm = String(q.rmId || '').trim().toLowerCase();
          const qName = normalizeQueuePatientName(q.name);
          if (targetRm && targetRm !== '-' && qRm === targetRm) return true;
          if (targetName && qName === targetName) return true;
        }
        return false;
      };
      const removedItems = prev.filter(isMatchingRemoved);
      const nextQueue = prev.filter((q) => !isMatchingRemoved(q));
      flushQueueToCloudNow(nextQueue, removedItems);
      return nextQueue;
    });
  };

  // Handler: Save Cashier Transaction (deduct FEFO stock + enrich real Batch/ED on mutations + sync to Supabase)
  const handleSaveTransaction = (trx: Transaction, mutations: StockMutation[]) => {
    const workingMedMap = new Map<string, Medicine>();
    medicinesRef.current.forEach((m) => {
      workingMedMap.set(m.id, {
        ...m,
        batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
      });
    });

    // Track explicit preferred batch per medicine from Faktur Penjualan items (if customized by user)
    const preferredByMedId = new Map<string, { batchNo?: string; expDate?: string }>();
    if (trx.type === 'FAKTUR_PENJUALAN') {
      trx.items.forEach((it) => {
        if (it.id && (it.batchNo || it.expDate)) {
          preferredByMedId.set(it.id, { batchNo: it.batchNo, expDate: it.expDate });
        }
      });
    }

    const allowNegativePosStock = Boolean(getSavedPharmacyProfile().allowPosZeroOrNegativeStock);

    const enrichedMutations: StockMutation[] = (mutations || []).map((mut) => {
      const med = workingMedMap.get(mut.medicineId);
      if (!med) return mut;

      const qtyOut = Math.max(0, Number(mut.outQty) || 0);
      if (qtyOut > 0) {
        const pref = preferredByMedId.get(mut.medicineId);
        const allocResult = allocateBatchesFEFO(
          med,
          qtyOut,
          pref?.batchNo || mut.batchNo,
          pref?.expDate || mut.expDate,
          allowNegativePosStock
        );
        // Update sequential working snapshot for multiple cart lines of same medicine
        workingMedMap.set(med.id, {
          ...med,
          stock: allocResult.stock,
          batchNo: allocResult.batchNo,
          expDate: allocResult.expDate,
          batches: allocResult.batches
        });

        const resolvedBatchNo =
          allocResult.allocations.length > 0
            ? allocResult.allocations.map((a) => a.batchNo || '-').join(', ')
            : mut.batchNo || med.batchNo || '-';
        const resolvedExpDate =
          allocResult.allocations.length > 0
            ? Array.from(new Set(allocResult.allocations.map((a) => a.expDate).filter(Boolean))).join(', ') ||
              mut.expDate ||
              med.expDate ||
              ''
            : mut.expDate || med.expDate || '';

        return {
          ...mut,
          balance: allocResult.stock,
          batchNo: resolvedBatchNo,
          expDate: resolvedExpDate,
          batchDetails:
            allocResult.allocations.length > 0
              ? allocResult.allocations
              : [
                  {
                    batchNo: resolvedBatchNo,
                    expDate: resolvedExpDate,
                    qty: qtyOut
                  }
                ]
        };
      }

      return {
        ...mut,
        batchNo: mut.batchNo || med.batchNo || '-',
        expDate: mut.expDate || med.expDate || ''
      };
    });

    // Sync real FEFO batch/ED back onto Transaction items so invoices/receipts & Kartu Stok match 100%
    const enrichedTrx: Transaction = {
      ...trx,
      items: trx.items.map((it) => {
        const med = workingMedMap.get(it.id);
        const unitFactor = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
        const expectedOut = Math.round((Number(it.qty) || 0) * unitFactor);
        const matchedMut =
          enrichedMutations.find(
            (m) => m.medicineId === it.id && (m.outQty === expectedOut || m.outQty === it.qty)
          ) || enrichedMutations.find((m) => m.medicineId === it.id);
        if (matchedMut && (matchedMut.batchNo || matchedMut.expDate)) {
          return {
            ...it,
            batchNo: matchedMut.batchNo || it.batchNo || '-',
            expDate: matchedMut.expDate || it.expDate || ''
          };
        }
        return it;
      })
    };

    setTransactions((prev) => {
      const next = [enrichedTrx, ...prev.filter((t) => t.id !== enrichedTrx.id)];
      persistTransactionsNow(next);
      return next;
    });
    setStockMutations((prev) => {
      const next = [...enrichedMutations, ...prev];
      persistStockMutationsNow(next);
      return next;
    });

    // Deduct stock from medicines (FEFO multi-batch aware: penjualan langsung + pemakaian produk Cek Lab)
    const deductionPlans: Array<{
      medId: string;
      preLocalMed: Medicine;
      totalOut: number;
      prefBatchNo?: string;
      prefExpDate?: string;
      localNextMed: Medicine;
    }> = [];

    const nextMedicinesAfterSale = medicinesRef.current.map((m) => {
      const directOut = enrichedTrx.items
        .filter((i) => i.id === m.id)
        .reduce(
          (sum, i) => sum + (Number(i.qty) || 0) * resolveMedicineUnitFactor(m, i.unit),
          0
        );
      const labOut = enrichedTrx.items.reduce((sum, i) => {
        if (!i.labConsumedProducts || i.labConsumedProducts.length === 0) return sum;
        const matchedLabQty = i.labConsumedProducts
          .filter((lp) => lp.medicineId === m.id)
          .reduce(
            (s, lp) =>
              s +
              (Number(lp.qty) || 0) *
                (Number(i.qty) || 1) *
                resolveMedicineUnitFactor(m, lp.unit),
            0
          );
        return sum + matchedLabQty;
      }, 0);
      const racikanOut = enrichedTrx.items.reduce((sum, i) => {
        if (!i.racikanConsumedProducts || i.racikanConsumedProducts.length === 0) return sum;
        const matchedRacikQty = i.racikanConsumedProducts
          .filter((rc) => rc.medicineId === m.id)
          .reduce(
            (s, rc) =>
              s +
              (Number(rc.qty) || 0) *
                (Number(i.qty) || 1) *
                resolveMedicineUnitFactor(m, rc.unit),
            0
          );
        return sum + matchedRacikQty;
      }, 0);
      const eresepOut = enrichedTrx.items.reduce((sum, i) => {
        if (!i.prescriptionConsumedProducts || i.prescriptionConsumedProducts.length === 0) return sum;
        const matchedEresepQty = i.prescriptionConsumedProducts
          .filter((pc) => pc.medicineId === m.id)
          .reduce((s, pc) => {
            const mult = resolveMedicineUnitFactor(m, pc.unit);
            return s + (Number(pc.qty) || 0) * (Number(i.qty) || 1) * mult;
          }, 0);
        return sum + matchedEresepQty;
      }, 0);
      const totalOut = directOut + labOut + racikanOut + eresepOut;
      if (totalOut > 0) {
        const pref = preferredByMedId.get(m.id);
        const updated = pref?.batchNo
          ? allocateBatchesFEFO(m, totalOut, pref.batchNo, pref.expDate, allowNegativePosStock)
          : deductBatchesFEFO(m, totalOut, allowNegativePosStock);
        const localNextMed: Medicine = {
          ...m,
          stock: updated.stock,
          batchNo: updated.batchNo,
          expDate: updated.expDate,
          batches: updated.batches
        };
        deductionPlans.push({
          medId: m.id,
          preLocalMed: m,
          totalOut,
          prefBatchNo: pref?.batchNo,
          prefExpDate: pref?.expDate,
          localNextMed
        });
        return localNextMed;
      }
      return m;
    });

    persistMedicinesNow(nextMedicinesAfterSale);
    setMedicines(nextMedicinesAfterSale);

    // Jika transaksi berasal dari E-Resep aktif (dari Antrian E-Resep POS), perbarui status resep ke 'Selesai di POS' dan sinkronkan ke Supabase
    if (activePrescriptionForPOS) {
      const completedRx: EPrescription = {
        ...activePrescriptionForPOS,
        status: 'Selesai di POS',
        screeningChecks: {
          ...(activePrescriptionForPOS.screeningChecks || {
            admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
            farmasetik: {
              bentukSediaan: true,
              dosis: true,
              stabilitas: true,
              kompatibilitas: true
            },
            klinis: {
              tepatDosis: true,
              tepatWaktu: true,
              kontraIndikasi: true,
              interaksi: true,
              duplikasi: true
            }
          }),
          posQueueMeta: {
            ...(activePrescriptionForPOS.screeningChecks?.posQueueMeta || {}),
            sentToPos: true,
            processedPosTrxId: enrichedTrx.id,
            processedPosAt: enrichedTrx.date
          }
        }
      };
      setPrescriptions((prev) => {
        const next = prev.map((p) => (p.id === completedRx.id ? completedRx : p));
        persistPrescriptionsNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('prescriptions', [completedRx.id]);
        syncPrescriptionToSupabase(completedRx)
          .then((res) => {
            if (res.success) confirmCloudSync('prescriptions', [completedRx.id]);
          })
          .catch((err) => console.warn('Supabase prescription POS completion sync error:', err));
      }
      setActivePrescriptionForPOS(null);
    }

    if (!isDemoActive && !isDemoMode()) {
      void (async () => {
        let finalTrxForCloud = enrichedTrx;
        let finalMutationsForCloud = enrichedMutations;
        let finalMedsForCloud = deductionPlans.map((p) => p.localNextMed);

        // Pengamanan Anti-Stale Overwrite: ambil snapshot stok & batch terkini khusus item terjual dari Supabase
        // agar checkout POS dari tab/perangkat lain tidak menimpa stok masuk/konsinyasi terbaru.
        if (deductionPlans.length > 0) {
          const soldMedIds = deductionPlans.map((p) => p.medId);
          const liveSnapRes = await fetchLiveMedicineStockSnapshotsFromSupabase(soldMedIds).catch(
            () => ({ snapshots: null })
          );

          if (liveSnapRes.snapshots && liveSnapRes.snapshots.size > 0) {
            const reconciledByMedId = new Map<string, Medicine>();
            const cloudBaseByMedId = new Map<string, Medicine>();
            let anyReconciledFromCloud = false;

            for (const plan of deductionPlans) {
              const cloudSnap = liveSnapRes.snapshots.get(plan.medId);
              if (!cloudSnap) continue;
              const localStockRounded = Math.round(Number(plan.preLocalMed.stock) || 0);
              const cloudStockRounded = Math.round(Number(cloudSnap.stock) || 0);
              const localBatchesSig = JSON.stringify(
                (plan.preLocalMed.batches || []).map((b) => ({
                  b: (b.batchNo || '').trim(),
                  e: (b.expDate || '').trim(),
                  s: Math.round(Number(b.stock) || 0)
                }))
              );
              const cloudBatchesSig = JSON.stringify(
                (cloudSnap.batches || []).map((b) => ({
                  b: (b.batchNo || '').trim(),
                  e: (b.expDate || '').trim(),
                  s: Math.round(Number(b.stock) || 0)
                }))
              );

              if (cloudStockRounded !== localStockRounded || cloudBatchesSig !== localBatchesSig) {
                anyReconciledFromCloud = true;
                const cloudBaseMed: Medicine = {
                  ...plan.preLocalMed,
                  stock: cloudSnap.stock,
                  batchNo: cloudSnap.batchNo || plan.preLocalMed.batchNo,
                  expDate: cloudSnap.expDate || plan.preLocalMed.expDate,
                  batches: cloudSnap.batches ?? plan.preLocalMed.batches
                };
                cloudBaseByMedId.set(plan.medId, cloudBaseMed);

                const updated = plan.prefBatchNo
                  ? allocateBatchesFEFO(
                      cloudBaseMed,
                      plan.totalOut,
                      plan.prefBatchNo,
                      plan.prefExpDate,
                      allowNegativePosStock
                    )
                  : deductBatchesFEFO(cloudBaseMed, plan.totalOut, allowNegativePosStock);

                reconciledByMedId.set(plan.medId, {
                  ...cloudBaseMed,
                  stock: updated.stock,
                  batchNo: updated.batchNo,
                  expDate: updated.expDate,
                  batches: updated.batches
                });
              }
            }

            if (anyReconciledFromCloud) {
              finalMedsForCloud = deductionPlans.map(
                (p) => reconciledByMedId.get(p.medId) || p.localNextMed
              );

              const cloudWorking = new Map<string, Medicine>(cloudBaseByMedId);
              finalMutationsForCloud = enrichedMutations.map((mut) => {
                const baseMed = cloudWorking.get(mut.medicineId);
                if (!baseMed) return mut;
                const qtyOut = Math.max(0, Number(mut.outQty) || 0);
                if (qtyOut <= 0) return mut;
                const pref = preferredByMedId.get(mut.medicineId);
                const allocResult = allocateBatchesFEFO(
                  baseMed,
                  qtyOut,
                  pref?.batchNo || mut.batchNo,
                  pref?.expDate || mut.expDate,
                  allowNegativePosStock
                );
                cloudWorking.set(mut.medicineId, {
                  ...baseMed,
                  stock: allocResult.stock,
                  batchNo: allocResult.batchNo,
                  expDate: allocResult.expDate,
                  batches: allocResult.batches
                });
                const resolvedBatchNo =
                  allocResult.allocations.length > 0
                    ? allocResult.allocations.map((a) => a.batchNo || '-').join(', ')
                    : mut.batchNo || baseMed.batchNo || '-';
                const resolvedExpDate =
                  allocResult.allocations.length > 0
                    ? Array.from(
                        new Set(allocResult.allocations.map((a) => a.expDate).filter(Boolean))
                      ).join(', ') ||
                      mut.expDate ||
                      baseMed.expDate ||
                      ''
                    : mut.expDate || baseMed.expDate || '';
                return {
                  ...mut,
                  balance: allocResult.stock,
                  batchNo: resolvedBatchNo,
                  expDate: resolvedExpDate,
                  batchDetails:
                    allocResult.allocations.length > 0
                      ? allocResult.allocations
                      : [{ batchNo: resolvedBatchNo, expDate: resolvedExpDate, qty: qtyOut }]
                };
              });

              finalTrxForCloud = {
                ...enrichedTrx,
                items: enrichedTrx.items.map((it) => {
                  if (!reconciledByMedId.has(it.id)) return it;
                  const matchedMut = finalMutationsForCloud.find((m) => m.medicineId === it.id);
                  if (!matchedMut) return it;
                  return {
                    ...it,
                    batchNo: matchedMut.batchNo || it.batchNo || '-',
                    expDate: matchedMut.expDate || it.expDate || ''
                  };
                })
              };

              setMedicines((prev) => {
                const next = prev.map((m) => reconciledByMedId.get(m.id) || m);
                persistMedicinesNow(next);
                return next;
              });
              if (finalMutationsForCloud.length > 0) {
                const reconciledMutMap = new Map(finalMutationsForCloud.map((m) => [m.id, m]));
                setStockMutations((prev) => {
                  const next = prev.map((m) => reconciledMutMap.get(m.id) || m);
                  persistStockMutationsNow(next);
                  return next;
                });
              }
              setTransactions((prev) => {
                const next = prev.map((t) => (t.id === finalTrxForCloud.id ? finalTrxForCloud : t));
                persistTransactionsNow(next);
                return next;
              });
            }
          }
        }

        for (const medToSync of finalMedsForCloud) {
          enqueueMedicineUpsert(medToSync.id);
          updateMedicineStockAndBatchesInSupabase(medToSync)
            .then((res) => {
              if (res.success) {
                dequeueMedicineUpsert(medToSync.id);
                setMedicinesNeedsTableSetup(false);
              } else if (res.needsTableSetup) {
                setMedicinesNeedsTableSetup(true);
              }
            })
            .catch((err) => console.warn('Supabase medicine stock deduct sync error:', err));
        }

        markIdsPendingSync('transactions', [finalTrxForCloud.id]);
        syncTransactionToSupabase(finalTrxForCloud)
          .then((res) => {
            if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
            if (res.success) {
              confirmCloudSync('transactions', [finalTrxForCloud.id]);
            }
            if (res.success && !res.needsTableSetup) {
              const matchedPat = patients.find(
                (p) =>
                  p.name.toLowerCase() === (finalTrxForCloud.customerName || '').toLowerCase() ||
                  p.noRm === finalTrxForCloud.customerName ||
                  p.id === finalTrxForCloud.customerName
              );
              enqueueDispenseSatuSehatBackground({
                transaction: finalTrxForCloud,
                patient: matchedPat
              });
            }
          })
          .catch((err) => console.warn('Supabase sales transaction sync error:', err));

        if (finalMutationsForCloud.length > 0) {
          const mutIds = finalMutationsForCloud.map((m) => m.id).filter(Boolean);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(finalMutationsForCloud)
            .then((res) => {
              if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase sales stock mutation sync error:', err));
        }
      })();
    }

    // Auto-record Ledger Fee Petugas POS (log_fee_petugas)
    const newLedgerEntries = buildFeeLedgerEntriesForTransaction(enrichedTrx, feeConfig, effectiveStaffList);
    if (newLedgerEntries.length > 0) {
      const ledgerIds = newLedgerEntries.map((e) => e.id).filter(Boolean);
      setFeeLedger((prev) => {
        const newIds = new Set(ledgerIds);
        const next = [...newLedgerEntries, ...prev.filter((e) => !newIds.has(e.id))];
        persistFeeLedgerNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('fee_ledger', ledgerIds);
        upsertFeeLedgerEntriesToSupabase(newLedgerEntries)
          .then((res) => {
            if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
            if (res.success) confirmCloudSync('fee_ledger', ledgerIds);
          })
          .catch((err) => console.warn('Supabase fee ledger insert sync error:', err));
      }
    }

    // Auto-record Kewajiban & Komisi Penjualan Produk Konsinyasi (terpisah dari hutang PBF reguler)
    const newConsignmentLedgerEntries: ConsignmentSaleLedgerEntry[] = [];
    const todayIsoCons = new Date().toISOString().split('T')[0];
    const nowIsoCons = new Date().toISOString();
    (enrichedTrx.items || []).forEach((item, idx) => {
      if (!item?.id || item.id.startsWith('JASA-') || item.id.startsWith('LAB-FEE-')) return;
      const med = medicinesRef.current.find((m) => m.id === item.id);
      const isCons = (med && isConsignmentMedicine(med)) || item.ownershipType === 'KONSINYASI';
      if (!isCons) return;
      const qty = Math.max(0, Number(item.qty) || 0);
      if (qty <= 0) return;
      const grossLine = Math.max(0, Math.round(Number(item.subtotal) || (Number(item.price) || 0) * qty));
      const split = med
        ? computeConsignmentSaleSplit(med, qty, grossLine)
        : {
            setorUnit: Math.max(0, Math.round(Number(item.consignmentCostPerUnit) || Number(item.hpp) || 0)),
            setorTotal: Math.max(
              0,
              Math.round(
                Number(item.consignmentPayableTotal) ||
                  qty * (Number(item.consignmentCostPerUnit) || Number(item.hpp) || 0)
              )
            ),
            commissionTotal:
              grossLine -
              Math.max(
                0,
                Math.round(
                  Number(item.consignmentPayableTotal) ||
                    qty * (Number(item.consignmentCostPerUnit) || Number(item.hpp) || 0)
                )
              )
          };
      newConsignmentLedgerEntries.push({
        id: `KSNL-${enrichedTrx.id}-${idx + 1}-${Date.now().toString().slice(-4)}`,
        transactionId: enrichedTrx.id,
        transactionDate: todayIsoCons,
        customerName: enrichedTrx.customerName || 'Reguler',
        medicineId: item.id,
        medicineName: item.name,
        consignorId: med?.consignorId || item.consignorId || '',
        consignorName:
          (med?.consignorName || item.consignorName || med?.supplier || '').trim() ||
          'Penitip Belum Ditentukan',
        qty,
        unit: item.unit || med?.satuanKecil || med?.unit || 'Unit',
        batchNo: item.batchNo || med?.batchNo || '-',
        expDate: item.expDate || med?.expDate || '',
        sellPriceUnit: Math.round(Number(item.price) || (qty > 0 ? grossLine / qty : 0)),
        grossSaleTotal: grossLine,
        setorUnit: split.setorUnit,
        setorTotal: split.setorTotal,
        commissionTotal: split.commissionTotal,
        paymentStatus: 'Belum Lunas',
        paidAmount: 0,
        remainingAmount: split.setorTotal,
        settlementIds: [],
        transactionStatus: 'AKTIF',
        branchId: enrichedTrx.branchId || currentBranch.id,
        createdAt: nowIsoCons
      });
    });

    if (newConsignmentLedgerEntries.length > 0) {
      setConsignmentSalesLedger((prev) => {
        const next = [...newConsignmentLedgerEntries, ...prev];
        saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        syncConsignmentLedgerEntriesToSupabase(newConsignmentLedgerEntries)
          .then((res) => {
            if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase consignment ledger sync error:', err));
      }
      const totalSetorTrx = newConsignmentLedgerEntries.reduce((s, e) => s + e.setorTotal, 0);
      const totalCommTrx = newConsignmentLedgerEntries.reduce((s, e) => s + e.commissionTotal, 0);
      addAuditLog(
        'Konsinyasi',
        `Penjualan POS #${enrichedTrx.id}: ${newConsignmentLedgerEntries.length} item konsinyasi terjual (Kewajiban Setor: Rp ${totalSetorTrx.toLocaleString('id-ID')}, Komisi Apotek: Rp ${totalCommTrx.toLocaleString('id-ID')}).`
      );
    }

    addAuditLog('POS Kasir', `Transaksi #${enrichedTrx.id} senilai Rp ${enrichedTrx.total.toLocaleString('id-ID')} terbayar.`);
    evaluateAndEnqueueRestrictedAlarm(enrichedTrx);
  };

  // Handlers: Cashier Shift & Session Management (Buka & Tutup Kasir + Approval Selisih)
  const handleOpenCashierShift = (newShift: CashierShiftSession) => {
    const resolvedShift = isLegacyOrOvertimeShiftName(newShift.shiftName)
      ? {
          ...newShift,
          shiftName: resolveCashierShiftScheduleMeta(newShift, effectiveStaffList, schedules)
            .resolvedShiftName
        }
      : newShift;
    setCashierShifts((prev) => {
      const next = [resolvedShift, ...prev];
      persistCashierShiftsNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      setClearAllPending('cashier_shifts', false);
      markIdsPendingSync('cashier_shifts', [resolvedShift.id]);
      syncCashierShiftToSupabase(resolvedShift)
        .then((res) => {
          if (res.needsTableSetup) setCashierShiftsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('cashier_shifts', [resolvedShift.id]);
        })
        .catch((err) => console.warn('Supabase open cashier shift sync error:', err));
    }
    addAuditLog(
      'Buka Shift Kasir',
      `Buka Kasir #${resolvedShift.id} (${resolvedShift.shiftName}) oleh ${resolvedShift.cashierName}. Modal Awal (Cash Float): Rp ${resolvedShift.openingFloat.toLocaleString('id-ID')}. Catatan: ${resolvedShift.openingNotes || '-'}`
    );
  };

  const handleCloseCashierShift = (closedShift: CashierShiftSession) => {
    const existingTarget = cashierShiftsRef.current.find((s) => s.id === closedShift.id);
    if (existingTarget && isCashierShiftFinalApproved(existingTarget)) {
      // Shift ini sudah pernah final/approved; jangan pernah mengembalikannya ke Menunggu Approval
      return;
    }

    const safeClosedShift = applyApprovedShiftLock(closedShift).shift;
    if (safeClosedShift.status === 'Ditutup (Sesuai)') {
      recordApprovedCashierShift(safeClosedShift);
    }

    setCashierShifts((prev) => {
      const exists = prev.some((s) => s.id === safeClosedShift.id);
      const next = exists
        ? prev.map((s) => (s.id === safeClosedShift.id ? safeClosedShift : s))
        : [safeClosedShift, ...prev];
      persistCashierShiftsNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      setClearAllPending('cashier_shifts', false);
      markIdsPendingSync('cashier_shifts', [safeClosedShift.id]);
      syncCashierShiftToSupabase(safeClosedShift)
        .then((res) => {
          if (res.needsTableSetup) setCashierShiftsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('cashier_shifts', [safeClosedShift.id]);
        })
        .catch((err) => console.warn('Supabase close cashier shift sync error:', err));
    }

    const denomSummary = safeClosedShift.denominations
      .map((d) => `${d.label} x ${d.sheets} lbr = Rp ${d.subtotal.toLocaleString('id-ID')}`)
      .join(' | ');

    if (safeClosedShift.difference !== 0 && isCashierShiftPendingApproval(safeClosedShift)) {
      addAuditLog(
        'ALERT SELISIH KASIR (Menunggu Approval APJ / Owner)',
        `[PERINGATAN REAL-TIME KE APJ / OWNER] Tutup Kasir #${safeClosedShift.id} (${safeClosedShift.shiftName} - ${safeClosedShift.cashierName}) mengalami SELISIH ${safeClosedShift.differenceStatus.toUpperCase()} sebesar ${safeClosedShift.difference > 0 ? '+' : '-'}Rp ${Math.abs(safeClosedShift.difference).toLocaleString('id-ID')}. Kas Fisik Laci: Rp ${safeClosedShift.physicalCashInDrawer.toLocaleString('id-ID')} vs Kas Sistem Seharusnya: Rp ${safeClosedShift.expectedCashInDrawer.toLocaleString('id-ID')} (Modal: Rp ${safeClosedShift.openingFloat.toLocaleString('id-ID')} + Omset Tunai: Rp ${safeClosedShift.systemCashSales.toLocaleString('id-ID')}). Rincian Fisik: [${denomSummary}]. Status: Menunggu Approval Tutup Kasir.`
      );
    } else {
      addAuditLog(
        'Tutup Shift Kasir (Sesuai)',
        `Tutup Kasir #${safeClosedShift.id} (${safeClosedShift.shiftName} - ${safeClosedShift.cashierName}) SELESAI & SESUAI (Balance Rp 0). Total Kas Fisik Laci: Rp ${safeClosedShift.physicalCashInDrawer.toLocaleString('id-ID')} | Omset Tunai Sistem: Rp ${safeClosedShift.systemCashSales.toLocaleString('id-ID')} | Modal Awal: Rp ${safeClosedShift.openingFloat.toLocaleString('id-ID')}. Rincian Fisik: [${denomSummary}].`
      );
    }
  };

  const handleApproveRejectCashierShift = (
    shiftId: string,
    action: 'APPROVE' | 'REJECT',
    notes: string
  ) => {
    if (!isOwnerAdminRole(activeRole)) {
      return;
    }

    const targetShift = cashierShiftsRef.current.find((s) => s.id === shiftId);
    if (!targetShift) return;

    // Cegah approval / reject berulang pada transaksi tutup kasir yang sudah pernah di-approve
    if (isCashierShiftFinalApproved(targetShift)) {
      return;
    }

    const nowTime =
      new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';
    const nextStatus: CashierShiftSession['status'] =
      action === 'APPROVE' ? 'Ditutup (Approved APJ / Owner)' : 'Ditolak (Hitung Ulang)';

    const updatedShift: CashierShiftSession = {
      ...targetShift,
      status: nextStatus,
      approvedBy: userName,
      approvalTime: nowTime,
      approvalNotes: notes
    };

    if (action === 'APPROVE') {
      // Kunci approval secara permanen di penyimpanan lokal agar tidak pernah muncul ulang saat sync/refresh
      recordApprovedCashierShift(updatedShift);
    }

    setCashierShifts((prev) => {
      const next = prev.map((s) => (s.id === shiftId ? updatedShift : s));
      persistCashierShiftsNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('cashier_shifts', [updatedShift.id]);
      syncCashierShiftToSupabase(updatedShift)
        .then((res) => {
          if (res.needsTableSetup) setCashierShiftsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('cashier_shifts', [updatedShift.id]);
        })
        .catch((err) => console.warn('Supabase approve/reject shift sync error:', err));
    }

    const denomSummary = targetShift.denominations
      .map((d) => `${d.label}:${d.sheets}`)
      .join(', ');

    addAuditLog(
      action === 'APPROVE'
        ? 'Approval Tutup Kasir (Disetujui APJ / Owner)'
        : 'Reject Tutup Kasir (Ditolak APJ / Owner)',
      `APJ / Owner (${userName}) telah ${
        action === 'APPROVE' ? 'MENYETUJUI (APPROVE)' : 'MENOLAK (REJECT / HITUNG ULANG)'
      } Tutup Kasir #${shiftId} (${targetShift.cashierName}) dengan selisih ${
        targetShift.difference > 0 ? '+' : '-'
      }Rp ${Math.abs(targetShift.difference).toLocaleString('id-ID')} (${
        targetShift.differenceStatus
      }). Rincian Fisik: [${denomSummary}]. Catatan APJ / Owner: ${notes}`
    );
  };

  const handleDeleteCashierShift = async (shiftId: string) => {
    markIdsDeleted('cashier_shifts', [shiftId]);
    removeApprovedCashierShiftRecord(shiftId);
    setCashierShifts((prev) => {
      const next = prev.filter((s) => s.id !== shiftId);
      persistCashierShiftsNow(next);
      return next;
    });
    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('cashier_shifts', [shiftId]);
      return { success: true, isDemo: true };
    }
    const res = await deleteCashierShiftFromSupabase(shiftId);
    if (res.needsTableSetup) setCashierShiftsNeedsTableSetup(true);
    if (res.success) {
      confirmCloudDeletes('cashier_shifts', [shiftId]);
    }
    addAuditLog('Riwayat Shift Kasir', `Menghapus catatan riwayat shift kasir #${shiftId}`);
    return res;
  };

  const handleClearCashierShiftHistory = async () => {
    const idsToDelete = cashierShiftsRef.current.map((s) => s.id).filter(Boolean);
    markIdsDeleted('cashier_shifts', idsToDelete);
    clearApprovedCashierShiftRecords();
    setClearAllPending('cashier_shifts', true);
    setCashierShifts([]);
    persistCashierShiftsNow([]);
    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('cashier_shifts', idsToDelete);
      setClearAllPending('cashier_shifts', false);
      return { success: true, isDemo: true };
    }
    const res = await clearCashierShiftsFromSupabase(idsToDelete);
    if (res.needsTableSetup) setCashierShiftsNeedsTableSetup(true);
    if (res.success) {
      confirmCloudDeletes('cashier_shifts', idsToDelete);
      setClearAllPending('cashier_shifts', false);
    }
    addAuditLog(
      'Riwayat Shift Kasir',
      `Mengosongkan seluruh riwayat shift kasir (${idsToDelete.length} data)`
    );
    return res;
  };

  const handleSyncCashierShiftsSupabase = async () => {
    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true, count: cashierShiftsRef.current.length };
    }

    // 1. Flush pending deletes / pending clear-all BEFORE fetching remote rows
    if (isClearAllPending('cashier_shifts')) {
      const pendingIds = getPendingDeleteIds('cashier_shifts');
      const clearRes = await clearCashierShiftsFromSupabase(pendingIds);
      if (clearRes.needsTableSetup) {
        setCashierShiftsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: clearRes.error };
      }
      if (clearRes.success) {
        confirmCloudDeletes('cashier_shifts', pendingIds);
        setClearAllPending('cashier_shifts', false);
      }
    } else {
      const pendingDeleteIds = getPendingDeleteIds('cashier_shifts');
      if (pendingDeleteIds.length > 0) {
        const delRes = await deleteCashierShiftsFromSupabase(pendingDeleteIds);
        if (delRes.needsTableSetup) {
          setCashierShiftsNeedsTableSetup(true);
          return { success: false, needsTableSetup: true, error: delRes.error };
        }
        if (delRes.success) {
          confirmCloudDeletes('cashier_shifts', pendingDeleteIds);
        }
      }
    }

    const res = await fetchCashierShiftsFromSupabase({ forceRefresh: true });
    setCashierShiftsNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error || 'Tabel riwayat_shift_kasir belum dibuat di Supabase.'
      };
    }
    if (res.error) {
      return { success: false, error: res.error };
    }

    const deletedSet = getDeletedIdsSet('cashier_shifts');
    const pendingSyncSet = getPendingSyncIdsSet('cashier_shifts');
    const remoteAll = res.data || [];

    const stubbornDeletedIds = remoteAll.filter((s) => deletedSet.has(s.id)).map((s) => s.id);
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deleteCashierShiftsFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('cashier_shifts', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (s) => s.id && !isDemoCashierShiftId(s.id) && !deletedSet.has(s.id)
    );
    const localValid = cashierShiftsRef.current
      .filter((s) => s.id && !isDemoCashierShiftId(s.id) && !deletedSet.has(s.id))
      .map((s) => applyApprovedShiftLock(s).shift);
    const localById = new Map<string, CashierShiftSession>();
    localValid.forEach((s) => localById.set(s.id, s));

    const map = new Map<string, CashierShiftSession>();
    const uploadMap = new Map<string, CashierShiftSession>();

    remoteClean.forEach((remoteShift) => {
      const existingLocal = localById.get(remoteShift.id);
      const { shift: mergedShift, needsCloudReconcile } = mergeCashierShiftPreservingApproval(
        remoteShift,
        existingLocal
      );
      map.set(mergedShift.id, mergedShift);
      if (needsCloudReconcile) {
        uploadMap.set(mergedShift.id, mergedShift);
      }
    });

    localValid.forEach((localShift) => {
      if (pendingSyncSet.has(localShift.id)) {
        const currentMerged = map.get(localShift.id);
        const preserved = currentMerged
          ? mergeCashierShiftPreservingApproval(localShift, currentMerged).shift
          : localShift;
        map.set(preserved.id, preserved);
        uploadMap.set(preserved.id, preserved);
      }
    });

    const localPendingUploads = Array.from(uploadMap.values());
    if (localPendingUploads.length > 0) {
      markIdsPendingSync(
        'cashier_shifts',
        localPendingUploads.map((s) => s.id)
      );
      const seedRes = await seedCashierShiftsToSupabase(localPendingUploads);
      if (seedRes.success) {
        confirmCloudSync(
          'cashier_shifts',
          localPendingUploads.map((s) => s.id)
        );
      }
    }

    const merged = Array.from(map.values()).sort(
      (a, b) => (Number(b.openTimestamp) || 0) - (Number(a.openTimestamp) || 0)
    );
    setCashierShifts(merged);
    persistCashierShiftsNow(merged);
    markInitialCloudSyncCompleted('cashier_shifts');

    addAuditLog(
      'Riwayat Shift Kasir',
      `Sinkronisasi 2-arah Riwayat Shift Kasir dengan Supabase (${merged.length} sesi).`
    );
    return { success: true, count: merged.length };
  };

  // Handler: Add / Publish Sales Invoice Transaction (also cleans up old draft ID if renamed before publish)
  const handleAddSalesInvoice = (
    trx: Transaction,
    mutations: StockMutation[],
    previousDraftId?: string
  ) => {
    const cleanPrevDraftId = String(previousDraftId || '').trim();
    if (cleanPrevDraftId && cleanPrevDraftId !== trx.id) {
      markIdsDeleted('transactions', [cleanPrevDraftId]);
      setTransactions((prev) => {
        const next = prev.filter((t) => t.id !== cleanPrevDraftId);
        persistTransactionsNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        deleteTransactionsFromSupabase([cleanPrevDraftId])
          .then((res) => {
            if (res.success) confirmCloudDeletes('transactions', [cleanPrevDraftId]);
          })
          .catch((err) => console.warn('Supabase old draft cleanup error:', err));
      }
    }
    handleSaveTransaction(trx, mutations);
    addAuditLog(
      'Faktur Penjualan',
      `Faktur penjualan #${trx.id} untuk ${trx.customerName} senilai Rp ${trx.total.toLocaleString('id-ID')} diterbitkan${
        cleanPrevDraftId ? ' (dari Draft)' : ''
      }.`
    );
  };

  // Handler: Save Draft Sales Invoice (Simpan Sementara — tidak memotong stok / tidak masuk omzet / masih bisa diedit)
  const handleSaveDraftSalesInvoice = (draftTrx: Transaction, previousDraftId?: string) => {
    const normalizedDraft: Transaction = {
      ...draftTrx,
      type: 'FAKTUR_PENJUALAN',
      status: 'Draft'
    };
    const cleanPrevId = String(previousDraftId || '').trim();
    const renamedOldId = cleanPrevId && cleanPrevId !== normalizedDraft.id ? cleanPrevId : '';

    if (renamedOldId) {
      markIdsDeleted('transactions', [renamedOldId]);
    }
    setTransactions((prev) => {
      const filtered = prev.filter(
        (t) => t.id !== normalizedDraft.id && (!renamedOldId || t.id !== renamedOldId)
      );
      const next = [normalizedDraft, ...filtered];
      persistTransactionsNow(next);
      return next;
    });

    addAuditLog(
      'Faktur Penjualan (Draft)',
      `Simpan sementara draft faktur #${normalizedDraft.id} (${normalizedDraft.customerName || 'Reguler'}) senilai Rp ${normalizedDraft.total.toLocaleString('id-ID')}.`
    );

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('transactions', [normalizedDraft.id]);
      syncTransactionToSupabase(normalizedDraft)
        .then((res) => {
          if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('transactions', [normalizedDraft.id]);
        })
        .catch((err) => console.warn('Supabase draft faktur sync error:', err));

      if (renamedOldId) {
        deleteTransactionsFromSupabase([renamedOldId])
          .then((res) => {
            if (res.success) confirmCloudDeletes('transactions', [renamedOldId]);
          })
          .catch((err) => console.warn('Supabase draft rename cleanup error:', err));
      }
    }
  };

  // Handler: Delete Draft Sales Invoice (tanpa menyentuh stok karena draft belum memotong stok)
  const handleDeleteDraftSalesInvoice = async (
    draftId: string
  ): Promise<{ success: boolean; message: string }> => {
    const cleanId = String(draftId || '').trim();
    const target = transactionsRef.current.find((t) => t.id === cleanId);
    if (!target) {
      return { success: false, message: 'Draft faktur penjualan tidak ditemukan.' };
    }
    if (target.status !== 'Draft') {
      return {
        success: false,
        message: 'Hanya faktur berstatus Draft yang dapat dihapus langsung tanpa retur/pembatalan.'
      };
    }

    markIdsDeleted('transactions', [cleanId]);
    setTransactions((prev) => {
      const next = prev.filter((t) => t.id !== cleanId);
      persistTransactionsNow(next);
      return next;
    });
    addAuditLog(
      'Faktur Penjualan (Draft)',
      `Hapus draft faktur sementara #${cleanId} (${target.customerName || 'Reguler'}).`
    );

    if (!isDemoActive && !isDemoMode()) {
      const res = await deleteTransactionsFromSupabase([cleanId]).catch((err) => ({
        success: false,
        error: err?.message || String(err)
      }));
      if (res.success) {
        confirmCloudDeletes('transactions', [cleanId]);
      }
    } else {
      confirmCloudDeletes('transactions', [cleanId]);
    }
    return {
      success: true,
      message: `Draft faktur #${cleanId} berhasil dihapus (stok tidak berubah).`
    };
  };

  // Handler: Ubah Tanggal Transaksi (Khusus APJ / Owner) — Sinkron ke Riwayat Penjualan, Riwayat Mutasi, Kartu Stok, Log Fee & Konsinyasi
  const handleChangeTransactionDate = (payload: {
    transactionId: string;
    newDateYmd: string;
    reason?: string;
  }): {
    success: boolean;
    message: string;
    updatedMutationCount?: number;
    updatedFeeCount?: number;
    updatedConsignmentCount?: number;
  } => {
    if (!isOwnerAdminRole(activeRole)) {
      return {
        success: false,
        message: 'Akses ditolak: fitur Ubah Tanggal Transaksi hanya tersedia untuk APJ / Owner.'
      };
    }

    const cleanTrxId = String(payload.transactionId || '').trim();
    const newDateYmd = String(payload.newDateYmd || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateYmd)) {
      return {
        success: false,
        message: 'Format tanggal baru tidak valid (harus YYYY-MM-DD).'
      };
    }

    const prevTrx = transactionsRef.current.find((t) => t.id === cleanTrxId);
    if (!prevTrx) {
      return {
        success: false,
        message: `Transaksi #${cleanTrxId} tidak ditemukan.`
      };
    }

    const buildUpdatedTrxDate = (existingDate: string, targetYmd: string): string => {
      const trimmed = String(existingDate || '').trim();
      const [y, m, d] = targetYmd.split('-');
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx !== -1 && /^\d{1,2}\/\d{1,2}\/\d{4}/.test(trimmed)) {
        return `${Number(d)}/${Number(m)}/${y}${trimmed.slice(commaIdx)}`;
      }
      if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) {
        return `${targetYmd}${trimmed.slice(10)}`;
      }
      return targetYmd;
    };

    const nextDateStr = buildUpdatedTrxDate(prevTrx.date, newDateYmd);

    // Recalculate dueDate for Faktur Penjualan if term days exist
    let nextDueDate = prevTrx.dueDate;
    if (prevTrx.type === 'FAKTUR_PENJUALAN' && prevTrx.dueDate) {
      const termMatch = String(prevTrx.term || '').match(/(\d+)/);
      const termDays = termMatch ? parseInt(termMatch[1], 10) : 0;
      const baseDate = new Date(`${newDateYmd}T00:00:00`);
      if (!isNaN(baseDate.getTime())) {
        baseDate.setDate(baseDate.getDate() + termDays);
        const yy = baseDate.getFullYear();
        const mm = String(baseDate.getMonth() + 1).padStart(2, '0');
        const dd = String(baseDate.getDate()).padStart(2, '0');
        nextDueDate = `${yy}-${mm}-${dd}`;
      }
    }

    const updatedTrx: Transaction = {
      ...prevTrx,
      date: nextDateStr,
      ...(nextDueDate ? { dueDate: nextDueDate } : {})
    };

    // 1. Update Transaction locally & persist
    setTransactions((prev) => {
      const next = prev.map((t) => (t.id === cleanTrxId ? updatedTrx : t));
      persistTransactionsNow(next);
      return next;
    });

    // Update cached print payloads if currently pointing to this transaction
    try {
      const activePrintTrx = demoGetItem('latisha_active_print_trx');
      if (activePrintTrx) {
        const parsed = JSON.parse(activePrintTrx);
        if (parsed?.id === cleanTrxId) {
          demoSetItem('latisha_active_print_trx', JSON.stringify(updatedTrx));
        }
      }
      const activePrintReceipt = demoGetItem('latisha_active_print_receipt');
      if (activePrintReceipt) {
        const parsed = JSON.parse(activePrintReceipt);
        if (parsed?.id === cleanTrxId) {
          demoSetItem('latisha_active_print_receipt', JSON.stringify(updatedTrx));
        }
      }
    } catch {
      // ignore storage errors
    }

    // 2. Synchronize Stock Mutations (Riwayat Mutasi & Kartu Stok) matching refNo === trx.id
    const updatedMutations: StockMutation[] = [];
    const nextStockMutations = (stockMutationsRef.current || []).map((mut) => {
      if (String(mut.refNo || '').trim() !== cleanTrxId) return mut;
      if (mut.date === newDateYmd) return mut;
      const patched: StockMutation = {
        ...mut,
        date: newDateYmd
      };
      updatedMutations.push(patched);
      return patched;
    });
    if (updatedMutations.length > 0) {
      persistStockMutationsNow(nextStockMutations);
      setStockMutations(nextStockMutations);
    }

    // 3. Synchronize Staff Fee Ledger (log_fee_petugas) matching transaction_id === trx.id
    const nowIso = new Date().toISOString();
    const updatedFeeRows: StaffFeeLedgerEntry[] = [];
    const nextFeeLedger = (feeLedgerRef.current || []).map((entry) => {
      if (String(entry.transaction_id || '').trim() !== cleanTrxId) return entry;
      if (entry.transaction_date === newDateYmd && entry.transaction_datetime === nextDateStr) {
        return entry;
      }
      const patched: StaffFeeLedgerEntry = {
        ...entry,
        transaction_date: newDateYmd,
        transaction_datetime: nextDateStr,
        updated_at: nowIso
      };
      updatedFeeRows.push(patched);
      return patched;
    });
    if (updatedFeeRows.length > 0) {
      persistFeeLedgerNow(nextFeeLedger);
      setFeeLedger(nextFeeLedger);
    }

    // 4. Synchronize Consignment Sales Ledger matching transactionId === trx.id
    const updatedConsRows: ConsignmentSaleLedgerEntry[] = [];
    const nextConsLedger = (consignmentSalesLedgerRef.current || []).map((entry) => {
      if (String(entry.transactionId || '').trim() !== cleanTrxId) return entry;
      if (entry.transactionDate === newDateYmd) return entry;
      const patched: ConsignmentSaleLedgerEntry = {
        ...entry,
        transactionDate: newDateYmd,
        updatedAt: nowIso
      };
      updatedConsRows.push(patched);
      return patched;
    });
    if (updatedConsRows.length > 0) {
      saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, nextConsLedger);
      setConsignmentSalesLedger(nextConsLedger);
    }

    // 5. Targeted Supabase Sync (only affected rows — hemat kuota)
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('transactions', [cleanTrxId]);
      syncTransactionToSupabase(updatedTrx)
        .then((res) => {
          if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('transactions', [cleanTrxId]);
        })
        .catch((err) => console.warn('Supabase change trx date sync error:', err));

      if (updatedMutations.length > 0) {
        const mutIds = updatedMutations.map((m) => m.id);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(updatedMutations)
          .then((res) => {
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase change mutation date sync error:', err));
      }

      if (updatedFeeRows.length > 0) {
        const feeIds = updatedFeeRows.map((f) => f.id);
        markIdsPendingSync('fee_ledger', feeIds);
        upsertFeeLedgerEntriesToSupabase(updatedFeeRows)
          .then((res) => {
            if (res.success) confirmCloudSync('fee_ledger', feeIds);
          })
          .catch((err) => console.warn('Supabase change fee ledger date sync error:', err));
      }

      if (updatedConsRows.length > 0) {
        syncConsignmentLedgerEntriesToSupabase(updatedConsRows)
          .then((res) => {
            if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase change consignment date sync error:', err));
      }
    }

    const reasonSuffix = payload.reason?.trim() ? ` | Alasan: ${payload.reason.trim()}` : '';
    addAuditLog(
      'Ubah Tanggal Transaksi (APJ/Owner)',
      `Transaksi #${cleanTrxId} diubah tanggalnya dari "${prevTrx.date}" menjadi "${nextDateStr}" (${updatedMutations.length} mutasi kartu stok, ${updatedFeeRows.length} log fee, ${updatedConsRows.length} konsinyasi ikut disinkronkan)${reasonSuffix}.`
    );

    return {
      success: true,
      updatedMutationCount: updatedMutations.length,
      updatedFeeCount: updatedFeeRows.length,
      updatedConsignmentCount: updatedConsRows.length,
      message: `Tanggal transaksi #${cleanTrxId} berhasil diubah ke ${newDateYmd}. Tersinkron otomatis ke ${updatedMutations.length} baris Riwayat Mutasi & Kartu Stok${
        updatedFeeRows.length > 0 ? `, ${updatedFeeRows.length} Log Fee` : ''
      }${updatedConsRows.length > 0 ? `, ${updatedConsRows.length} Konsinyasi` : ''} & Supabase.`
    };
  };

  // Handler: Update Transaction
  const handleUpdateTransaction = (updated: Transaction) => {
    setTransactions((prev) => {
      const next = prev.map((t) => (t.id === updated.id ? updated : t));
      persistTransactionsNow(next);
      return next;
    });
    try {
      const activePrintTrx = demoGetItem('latisha_active_print_trx');
      if (activePrintTrx) {
        const parsed = JSON.parse(activePrintTrx);
        if (parsed?.id === updated.id) {
          demoSetItem('latisha_active_print_trx', JSON.stringify(updated));
        }
      }
      const activePrintReceipt = demoGetItem('latisha_active_print_receipt');
      if (activePrintReceipt) {
        const parsed = JSON.parse(activePrintReceipt);
        if (parsed?.id === updated.id) {
          demoSetItem('latisha_active_print_receipt', JSON.stringify(updated));
        }
      }
    } catch {
      // ignore storage errors
    }
    if (updated.status === 'Dibatalkan' || updated.status === 'Diretur') {
      setRestrictedSaleAlarms((prev) => prev.filter((a) => a.trxId !== updated.id));
      const cancelReason = updated.cancelReason || updated.returnReason || updated.status;
      const nowIso = new Date().toISOString();
      setFeeLedger((prev) => {
        let changed = false;
        const next = prev.map((entry) => {
          if (entry.transaction_id !== updated.id) return entry;
          changed = true;
          return {
            ...entry,
            status_pembayaran: 'dibatalkan' as const,
            cancelled_reason: cancelReason,
            updated_at: nowIso
          };
        });
        if (changed) persistFeeLedgerNow(next);
        return changed ? next : prev;
      });
      if (!isDemoActive && !isDemoMode()) {
        cancelFeeLedgerByTransactionInSupabase(updated.id, cancelReason)
          .then((res) => {
            if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase fee ledger cancel sync error:', err));
      }

      // Batalkan kewajiban konsinyasi jika transaksi penjualan dibatalkan / diretur
      const affectedConsEntries: ConsignmentSaleLedgerEntry[] = [];
      setConsignmentSalesLedger((prev) => {
        let changed = false;
        const next = prev.map((entry) => {
          if (entry.transactionId !== updated.id) return entry;
          changed = true;
          const cancelledEntry: ConsignmentSaleLedgerEntry = {
            ...entry,
            transactionStatus: 'DIBATALKAN',
            remainingAmount: 0,
            updatedAt: nowIso
          };
          affectedConsEntries.push(cancelledEntry);
          return cancelledEntry;
        });
        if (changed) saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, next);
        return changed ? next : prev;
      });
      if (affectedConsEntries.length > 0 && !isDemoActive && !isDemoMode()) {
        syncConsignmentLedgerEntriesToSupabase(affectedConsEntries)
          .then((res) => {
            if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase consignment cancel sync error:', err));
      }
    } else if (updated.type) {
      // Sinkronkan trx_type pada feeLedger bila jalur transaksi (REGULER / KLINIK / MITRA) dikoreksi
      const nowIso = new Date().toISOString();
      const updatedFeeRows: StaffFeeLedgerEntry[] = [];
      setFeeLedger((prev) => {
        let changed = false;
        const next = prev.map((entry) => {
          if (entry.transaction_id !== updated.id) return entry;
          if (entry.trx_type === updated.type) return entry;
          changed = true;
          const patched: StaffFeeLedgerEntry = {
            ...entry,
            trx_type: updated.type,
            updated_at: nowIso
          };
          updatedFeeRows.push(patched);
          return patched;
        });
        if (changed) persistFeeLedgerNow(next);
        return changed ? next : prev;
      });
      if (updatedFeeRows.length > 0 && !isDemoActive && !isDemoMode()) {
        upsertFeeLedgerEntriesToSupabase(updatedFeeRows)
          .then((res) => {
            if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase fee ledger trx_type sync error:', err));
      }
    }
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('transactions', [updated.id]);
      syncTransactionToSupabase(updated)
        .then((res) => {
          if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('transactions', [updated.id]);
        })
        .catch((err) => console.warn('Supabase sales transaction update error:', err));
    }
    addAuditLog(
      'Riwayat Penjualan',
      `Transaksi #${updated.id} diperbarui (Jalur: ${updated.type || 'REGULER'}, Status: ${updated.status || 'Selesai'})`
    );
  };

  // Handler: Koreksi Obat pada Transaksi POS / Faktur Penjualan (Khusus APJ / Owner)
  // Otomatis menyesuaikan: Master Obat & Batch FEFO, Kartu Stok/Mutasi, Riwayat Penjualan, Penjualan per Item,
  // Arsip RME & Antrean E-Resep terkait, Rekap Konsinyasi, Keuangan & Piutang, serta sinkron minimal ke Supabase.
  const handleCorrectSalesTransactionItems = (payload: {
    transactionId: string;
    nextItems: CartItem[];
    reason: string;
    explicitSwaps: { oldMedicineId: string; oldName: string; newItem: CartItem }[];
  }): { success: boolean; message: string } => {
    if (!isOwnerAdminRole(activeRole)) {
      return {
        success: false,
        message: 'Hanya akun APJ / Owner yang memiliki kewenangan mengoreksi obat pada transaksi penjualan.'
      };
    }

    const prevTrx = transactionsRef.current.find((t) => t.id === payload.transactionId);
    if (!prevTrx) {
      return { success: false, message: 'Transaksi tidak ditemukan.' };
    }
    if ((prevTrx.status || 'Selesai') !== 'Selesai') {
      return {
        success: false,
        message: 'Hanya transaksi berstatus Selesai yang dapat dikoreksi item obatnya.'
      };
    }

    const allowNegativePosStock = Boolean(getSavedPharmacyProfile().allowPosZeroOrNegativeStock);
    const result = reconcileSalesTransactionCorrection({
      prevTrx,
      nextItems: payload.nextItems,
      currentMedicines: medicinesRef.current,
      reason: payload.reason,
      petugas: userName || 'APJ / Owner',
      branchId: currentBranch.id,
      allowNegativeStock: allowNegativePosStock,
      explicitSwaps: payload.explicitSwaps
    });

    if (!result.changed) {
      return { success: false, message: 'Tidak ada perubahan obat atau nominal yang perlu disimpan.' };
    }

    // 1. Update Master Obat & FEFO Batches
    if (result.modifiedMedicines.length > 0) {
      medicinesRef.current = result.nextMedicines;
      setMedicines(result.nextMedicines);
    }

    // 2. Append Delta Stock Mutations ke Kartu Stok
    if (result.newMutations.length > 0) {
      setStockMutations((prev) => {
        const next = [...result.newMutations, ...prev];
        persistStockMutationsNow(next);
        return next;
      });
    }

    // 3. Update Transaction (otomatis memperbarui Riwayat Penjualan, Penjualan per Item, Keuangan & Piutang)
    const nextTransactions = transactionsRef.current.map((t) =>
      t.id === result.updatedTransaction.id ? result.updatedTransaction : t
    );
    persistTransactionsNow(nextTransactions);
    setTransactions(nextTransactions);

    // Perbarui snapshot cetak aktif bila sedang menunjuk transaksi ini
    try {
      const activePrintTrx = demoGetItem('latisha_active_print_trx');
      if (activePrintTrx) {
        const parsed = JSON.parse(activePrintTrx);
        if (parsed?.id === result.updatedTransaction.id) {
          demoSetItem('latisha_active_print_trx', JSON.stringify(result.updatedTransaction));
        }
      }
      const activePrintReceipt = demoGetItem('latisha_active_print_receipt');
      if (activePrintReceipt) {
        const parsed = JSON.parse(activePrintReceipt);
        if (parsed?.id === result.updatedTransaction.id) {
          demoSetItem('latisha_active_print_receipt', JSON.stringify(result.updatedTransaction));
        }
      }
    } catch {
      // ignore storage errors
    }

    // 4. Reconcile Consignment Sales Ledger jika obat lama/baru adalah barang konsinyasi
    const consSync = reconcileConsignmentLedgerForCorrectedTransaction({
      prevLedger: consignmentSalesLedgerRef.current || [],
      updatedTrx: result.updatedTransaction,
      medicines: result.nextMedicines,
      reason: payload.reason
    });
    if (consSync.changed) {
      saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, consSync.nextLedger);
      setConsignmentSalesLedger(consSync.nextLedger);
    }

    // 5. Back-sync ke Arsip RME & Antrean E-Resep terkait (jika transaksi berasal dari RME/E-Resep)
    const descLower = (prevTrx.description || '').toLowerCase();
    const linkedPrescriptionsToSync: EPrescription[] = [];
    const linkedRmeIdsFromRx = new Set<string>();

    const nextPrescriptions = prescriptionsRef.current.map((rx) => {
      const isLinkedRx =
        rx.screeningChecks?.posQueueMeta?.processedPosTrxId === prevTrx.id ||
        descLower.includes(`#${rx.id.toLowerCase()}`) ||
        (prevTrx.items || []).some((it) => it.prescriptionId === rx.id);
      if (!isLinkedRx) return rx;
      if (rx.rmeRecordId) linkedRmeIdsFromRx.add(rx.rmeRecordId);

      const rxPatch = syncPrescriptionItemsFromSalesCorrection({
        items: rx.items || [],
        swappedPairs: result.swappedPairs,
        removedMedicineIds: result.removedMedicineIds,
        finalCartItems: result.updatedTransaction.items,
        medicines: result.nextMedicines
      });
      if (!rxPatch.changed) return rx;

      const updatedRx: EPrescription = {
        ...rx,
        items: rxPatch.nextPrescription
      };
      linkedPrescriptionsToSync.push(updatedRx);
      return updatedRx;
    });

    if (linkedPrescriptionsToSync.length > 0) {
      persistPrescriptionsNow(nextPrescriptions);
      setPrescriptions(nextPrescriptions);
    }

    const linkedRmesToSync: RMERecord[] = [];
    const nextRmes = rmeRecordsRef.current.map((rec) => {
      const isLinkedRme =
        linkedRmeIdsFromRx.has(rec.id) ||
        descLower.includes(rec.id.toLowerCase()) ||
        Boolean(
          prevTrx.rmId &&
            rec.rmId &&
            rec.rmId.trim().toLowerCase() === prevTrx.rmId.trim().toLowerCase() &&
            String(prevTrx.date || '').includes(rec.date)
        );
      if (!isLinkedRme) return rec;

      const rmePatch = syncPrescriptionItemsFromSalesCorrection({
        items: rec.prescription || [],
        swappedPairs: result.swappedPairs,
        removedMedicineIds: result.removedMedicineIds,
        finalCartItems: result.updatedTransaction.items,
        medicines: result.nextMedicines
      });
      if (!rmePatch.changed) return rec;

      const updatedRme: RMERecord = {
        ...rec,
        prescription: rmePatch.nextPrescription
      };
      linkedRmesToSync.push(updatedRme);
      return updatedRme;
    });

    if (linkedRmesToSync.length > 0) {
      persistRmeNow(nextRmes);
      setRmeRecords(nextRmes);
    }

    // 6. Sinkronisasi minimal ke Supabase (hanya record yang benar-benar berubah — hemat kuota)
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('transactions', [result.updatedTransaction.id]);
      syncTransactionToSupabase(result.updatedTransaction)
        .then((res) => {
          if (res.needsTableSetup) setTransactionsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('transactions', [result.updatedTransaction.id]);
        })
        .catch((err) => console.warn('Supabase sales correction sync error:', err));

      result.modifiedMedicines.forEach((med) => {
        syncMedicineWithTracking(med).catch((err) =>
          console.warn('Supabase medicine sync after sales correction error:', err)
        );
      });

      if (result.newMutations.length > 0) {
        const mutIds = result.newMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(result.newMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase sales correction mutation sync error:', err));
      }

      if (consSync.changedEntries.length > 0) {
        syncConsignmentLedgerEntriesToSupabase(consSync.changedEntries).catch((err) =>
          console.warn('Supabase sales correction consignment sync error:', err)
        );
      }

      linkedPrescriptionsToSync.forEach((rx) => {
        markIdsPendingSync('prescriptions', [rx.id]);
        syncPrescriptionToSupabase(rx)
          .then((res) => {
            if (res.success) confirmCloudSync('prescriptions', [rx.id]);
          })
          .catch((err) => console.warn('Supabase linked prescription back-sync error:', err));
      });

      linkedRmesToSync.forEach((rec) => {
        markIdsPendingSync('rme_records', [rec.id]);
        syncRmeToSupabase(rec)
          .then((res) => {
            if (res.success) confirmCloudSync('rme_records', [rec.id]);
          })
          .catch((err) => console.warn('Supabase linked RME back-sync error:', err));
      });
    }

    const stockSummaryText = result.stockChanges
      .map((s) => `${s.medicineName} (${s.deltaBaseQty > 0 ? `+${s.deltaBaseQty}` : s.deltaBaseQty} ${s.unitLabel})`)
      .join(', ');

    addAuditLog(
      'Koreksi APJ Penjualan',
      `Koreksi obat transaksi #${prevTrx.id} (${prevTrx.customerName || 'Reguler'}): ${payload.reason}. Penyesuaian stok: ${stockSummaryText || 'nominal/item diperbarui'}. Total: Rp ${prevTrx.total.toLocaleString('id-ID')} -> Rp ${result.updatedTransaction.total.toLocaleString('id-ID')}.`
    );

    const syncedModules = [
      'Riwayat Penjualan',
      'Penjualan per Item',
      result.modifiedMedicines.length > 0 ? `${result.modifiedMedicines.length} Stok Obat & Batch` : '',
      result.newMutations.length > 0 ? `${result.newMutations.length} Mutasi Kartu Stok` : '',
      linkedRmesToSync.length > 0 ? 'Arsip RME & E-Resep' : '',
      consSync.changed ? 'Konsinyasi' : ''
    ].filter(Boolean);

    return {
      success: true,
      message: `Koreksi APJ transaksi #${prevTrx.id} berhasil disimpan! Otomatis disesuaikan: ${syncedModules.join(', ')}.`
    };
  };

  // ============================================================================
  // MODULAR CONSIGNMENT (KONSINYASI / BARANG TITIPAN) HANDLERS & SUPABASE SYNC
  // ============================================================================
  useEffect(() => {
    setConsignmentReceipts(loadLocalConsignmentList<ConsignmentReceipt>(CONSIGNMENT_STORAGE_KEYS.RECEIPTS));
    setConsignmentSalesLedger(loadLocalConsignmentList<ConsignmentSaleLedgerEntry>(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER));
    setConsignmentSettlements(loadLocalConsignmentList<ConsignmentSettlementRecord>(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS));
    setConsignmentReturns(loadLocalConsignmentList<ConsignmentReturnRecord>(CONSIGNMENT_STORAGE_KEYS.RETURNS));

    const canSyncConsignmentCloud =
      !isDemoActive &&
      !isDemoMode() &&
      isLoggedIn &&
      !isOperationalHoursLocked &&
      !showPublicPortal &&
      !showMitraPortal &&
      !showStaffRegistration &&
      !isMobileMode;

    if (canSyncConsignmentCloud) {
      syncAllConsignmentWithSupabase({
        receipts: loadLocalConsignmentList<ConsignmentReceipt>(CONSIGNMENT_STORAGE_KEYS.RECEIPTS),
        salesLedger: loadLocalConsignmentList<ConsignmentSaleLedgerEntry>(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER),
        settlements: loadLocalConsignmentList<ConsignmentSettlementRecord>(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS),
        returns: loadLocalConsignmentList<ConsignmentReturnRecord>(CONSIGNMENT_STORAGE_KEYS.RETURNS)
      })
        .then((res) => {
          if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
          if (!res.isDemo) {
            setConsignmentReceipts(res.receipts);
            setConsignmentSalesLedger(res.salesLedger);
            setConsignmentSettlements(res.settlements);
            setConsignmentReturns(res.returns);
            saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RECEIPTS, res.receipts);
            saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, res.salesLedger);
            saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS, res.settlements);
            saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RETURNS, res.returns);
          }
        })
        .catch((err) => console.warn('Initial consignment Supabase sync error:', err));
    }
  }, [
    isDemoActive,
    isLoggedIn,
    isOperationalHoursLocked,
    showPublicPortal,
    showMitraPortal,
    showStaffRegistration,
    isMobileMode
  ]);

  const handleSaveConsignmentReceipt = async (receipt: ConsignmentReceipt) => {
    // 1. Update stock FEFO & tag medicine as KONSINYASI (tidak menambah hutang PBF reguler)
    const nowTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const newMutations: StockMutation[] = [];
    const updatedMedsToSync: Medicine[] = [];

    const workingMeds: Medicine[] = medicinesRef.current.map((m) => ({
      ...m,
      batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
    }));
    const medIndexById = new Map<string, number>();
    workingMeds.forEach((m, idx) => medIndexById.set(m.id, idx));

    const preLocalConsignmentMeds = new Map<string, Medicine>();
    receipt.items.forEach((item, idx) => {
      const mIdx = medIndexById.get(item.medicineId);
      if (mIdx === undefined) return;
      const med = workingMeds[mIdx];
      if (!preLocalConsignmentMeds.has(med.id)) {
        preLocalConsignmentMeds.set(med.id, {
          ...med,
          batches: med.batches ? med.batches.map((b) => ({ ...b })) : undefined
        });
      }
      const added = addBatchStock(med, item.batchNo, item.expDate, item.qtyKecil);
      const nextMed: Medicine = {
        ...med,
        stock: added.stock,
        batchNo: added.batchNo,
        expDate: added.expDate,
        batches: added.batches,
        ownershipType: 'KONSINYASI',
        consignorId: receipt.consignorId || med.consignorId || '',
        consignorName: receipt.consignorName || med.consignorName || '',
        consignorType: receipt.consignorType || med.consignorType || 'SUPPLIER',
        consignmentCostPerUnit:
          item.setorPricePerKecil > 0
            ? item.setorPricePerKecil
            : med.consignmentCostPerUnit || med.hpp || 0,
        consignmentCommissionPercent:
          item.commissionPercent !== undefined
            ? item.commissionPercent
            : med.consignmentCommissionPercent || 0
      };
      workingMeds[mIdx] = nextMed;
      updatedMedsToSync.push(nextMed);
      saveLocalMedicineConsignmentMeta(nextMed.id, {
        ownershipType: 'KONSINYASI',
        consignorId: nextMed.consignorId,
        consignorName: nextMed.consignorName,
        consignorType: nextMed.consignorType,
        consignmentCostPerUnit: nextMed.consignmentCostPerUnit,
        consignmentCommissionPercent: nextMed.consignmentCommissionPercent
      });

      newMutations.push({
        id: `MUT-KSN-IN-${Date.now()}-${idx + 1}`,
        date: receipt.date,
        time: nowTime,
        medicineId: nextMed.id,
        medicineName: nextMed.name,
        type: 'MASUK_KONSINYASI',
        refNo: receipt.notaNo,
        inQty: item.qtyKecil,
        outQty: 0,
        balance: added.stock,
        batchNo: item.batchNo,
        expDate: item.expDate,
        batchDetails: [{ batchNo: item.batchNo, expDate: item.expDate, qty: item.qtyKecil }],
        petugas: receipt.petugas || userName,
        ket: `Titipan Konsinyasi dari ${receipt.consignorName} (${item.qtyInput} ${item.unitInput}) • Setor Rp ${item.setorPricePerKecil.toLocaleString('id-ID')}/unit`,
        hpp: item.setorPricePerKecil,
        branchId: receipt.branchId || currentBranch.id
      });
    });

    persistMedicinesNow(workingMeds);
    setMedicines(workingMeds);

    if (newMutations.length > 0) {
      setStockMutations((prev) => {
        const next = [...newMutations, ...prev];
        persistStockMutationsNow(next);
        return next;
      });
    }

    const nextReceipts = [receipt, ...consignmentReceiptsRef.current];
    setConsignmentReceipts(nextReceipts);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RECEIPTS, nextReceipts);

    if (!isDemoActive && !isDemoMode()) {
      void (async () => {
        let finalMedsToSync = updatedMedsToSync;
        let finalMutationsToSync = newMutations;

        const targetMedIds = Array.from(preLocalConsignmentMeds.keys());
        if (targetMedIds.length > 0) {
          const liveSnapRes = await fetchLiveMedicineStockSnapshotsFromSupabase(targetMedIds).catch(
            () => ({ snapshots: null })
          );
          if (liveSnapRes.snapshots && liveSnapRes.snapshots.size > 0) {
            const cloudWorking = new Map<string, Medicine>();
            let anyDiff = false;
            for (const [medId, preMed] of preLocalConsignmentMeds.entries()) {
              const cloudSnap = liveSnapRes.snapshots.get(medId);
              if (!cloudSnap) continue;
              const localStock = Math.round(Number(preMed.stock) || 0);
              const cloudStock = Math.round(Number(cloudSnap.stock) || 0);
              const localSig = JSON.stringify(preMed.batches || []);
              const cloudSig = JSON.stringify(cloudSnap.batches || []);
              if (cloudStock !== localStock || cloudSig !== localSig) {
                anyDiff = true;
                cloudWorking.set(medId, {
                  ...preMed,
                  stock: cloudSnap.stock,
                  batchNo: cloudSnap.batchNo || preMed.batchNo,
                  expDate: cloudSnap.expDate || preMed.expDate,
                  batches: cloudSnap.batches ?? preMed.batches
                });
              }
            }

            if (anyDiff) {
              const reconciledMedsMap = new Map<string, Medicine>();
              finalMutationsToSync = newMutations.map((mut, idx) => {
                const item = receipt.items[idx];
                const baseCloud = cloudWorking.get(mut.medicineId);
                if (!baseCloud || !item) return mut;
                const addedCloud = addBatchStock(baseCloud, item.batchNo, item.expDate, item.qtyKecil);
                const template = updatedMedsToSync.find((m) => m.id === mut.medicineId) || baseCloud;
                const nextCloudMed: Medicine = {
                  ...template,
                  stock: addedCloud.stock,
                  batchNo: addedCloud.batchNo,
                  expDate: addedCloud.expDate,
                  batches: addedCloud.batches
                };
                cloudWorking.set(mut.medicineId, nextCloudMed);
                reconciledMedsMap.set(mut.medicineId, nextCloudMed);
                return { ...mut, balance: addedCloud.stock };
              });

              if (reconciledMedsMap.size > 0) {
                finalMedsToSync = updatedMedsToSync.map(
                  (m) => reconciledMedsMap.get(m.id) || m
                );
                setMedicines((prev) => {
                  const next = prev.map((m) => reconciledMedsMap.get(m.id) || m);
                  persistMedicinesNow(next);
                  return next;
                });
                const mutById = new Map(finalMutationsToSync.map((m) => [m.id, m]));
                setStockMutations((prev) => {
                  const next = prev.map((m) => mutById.get(m.id) || m);
                  persistStockMutationsNow(next);
                  return next;
                });
              }
            }
          }
        }

        if (finalMedsToSync.length > 0) {
          finalMedsToSync.forEach((m) => enqueueMedicineUpsert(m.id));
          seedMedicinesToSupabase(finalMedsToSync)
            .then((res) => {
              if (res.success) {
                finalMedsToSync.forEach((m) => dequeueMedicineUpsert(m.id));
              }
            })
            .catch((err) => console.warn('Supabase consignment med stock update error:', err));
        }
        if (finalMutationsToSync.length > 0) {
          const mutIds = finalMutationsToSync.map((m) => m.id);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(finalMutationsToSync)
            .then((res) => {
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase consignment stock mutation sync error:', err));
        }
        syncConsignmentReceiptToSupabase(receipt)
          .then((res) => {
            if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase consignment receipt sync error:', err));
      })();
    }

    addAuditLog(
      'Konsinyasi',
      `Terima barang titipan Nota #${receipt.notaNo} dari ${receipt.consignorName} (${receipt.items.length} SKU / ${receipt.totalQtyKecil} unit, nilai setor Rp ${receipt.totalSetorValue.toLocaleString('id-ID')}).`
    );
  };

  const handleSettleConsignment = async (payload: ConsignmentSettlementPayload) => {
    const nowIso = new Date().toISOString();
    const settlementNo = `KSN-PAY-${payload.paymentDate.replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;
    const settlementId = `KSNSET-${Date.now()}`;
    const targetIdSet = new Set(payload.ledgerEntryIds);

    let remainingBudget = Math.max(0, Math.round(Number(payload.amount) || 0));
    const updatedLedgerEntries: ConsignmentSaleLedgerEntry[] = [];
    const appliedLedgerIds: string[] = [];

    const nextLedger = consignmentSalesLedgerRef.current.map((entry) => {
      if (!targetIdSet.has(entry.id) || entry.transactionStatus === 'DIBATALKAN' || remainingBudget <= 0) {
        return entry;
      }
      const due = Math.max(0, Number(entry.remainingAmount) || 0);
      if (due <= 0) return entry;
      const alloc = Math.min(due, remainingBudget);
      remainingBudget -= alloc;
      const nextPaid = (Number(entry.paidAmount) || 0) + alloc;
      const nextRem = Math.max(0, due - alloc);
      const nextStatus: ConsignmentSaleLedgerEntry['paymentStatus'] =
        nextRem <= 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';
      const updatedEntry: ConsignmentSaleLedgerEntry = {
        ...entry,
        paidAmount: nextPaid,
        remainingAmount: nextRem,
        paymentStatus: nextStatus,
        settlementIds: Array.from(new Set([...(entry.settlementIds || []), settlementId])),
        updatedAt: nowIso
      };
      updatedLedgerEntries.push(updatedEntry);
      appliedLedgerIds.push(entry.id);
      return updatedEntry;
    });

    const totalApplied = Math.max(0, Math.round(Number(payload.amount) || 0) - remainingBudget);
    if (totalApplied <= 0 || appliedLedgerIds.length === 0) return;

    const newSettlement: ConsignmentSettlementRecord = {
      id: settlementId,
      settlementNo,
      paymentDate: payload.paymentDate,
      consignorId: payload.consignorId || '',
      consignorName: payload.consignorName,
      amount: totalApplied,
      paymentMethod: payload.paymentMethod,
      referenceNo: payload.referenceNo,
      notes: payload.notes,
      ledgerEntryIds: appliedLedgerIds,
      petugas: payload.petugas || userName,
      branchId: currentBranch.id,
      createdAt: nowIso
    };

    setConsignmentSalesLedger(nextLedger);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, nextLedger);

    const nextSettlements = [newSettlement, ...consignmentSettlementsRef.current];
    setConsignmentSettlements(nextSettlements);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS, nextSettlements);

    // Catat arus kas keluar pada Buku Kas ('latisha_cash_flow') dengan kategori 'Pelunasan Konsinyasi'
    const cashFlowEntry: CashFlowRecord = {
      id: `CF-KSN-${Date.now()}`,
      date: payload.paymentDate,
      time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      type: 'OUT',
      category: 'Pelunasan Konsinyasi',
      referenceId: settlementId,
      referenceNo: settlementNo,
      partyName: payload.consignorName,
      amount: totalApplied,
      paymentMethod: payload.paymentMethod,
      description: `Pelunasan Konsinyasi #${settlementNo} (${appliedLedgerIds.length} item terjual)${
        payload.referenceNo ? ` · Ref: ${payload.referenceNo}` : ''
      }${payload.notes ? ` · ${payload.notes}` : ''}`,
      petugas: payload.petugas || userName,
      createdAt: nowIso
    };

    try {
      const rawCf = demoGetItem('latisha_cash_flow');
      const existingCf: CashFlowRecord[] = rawCf ? JSON.parse(rawCf) : [];
      const nextCf = [cashFlowEntry, ...(Array.isArray(existingCf) ? existingCf : [])];
      demoSetItem('latisha_cash_flow', JSON.stringify(nextCf));
      window.dispatchEvent(new Event('latisha-cashflow-updated'));
    } catch {}

    if (!isDemoActive && !isDemoMode()) {
      syncConsignmentLedgerEntriesToSupabase(updatedLedgerEntries)
        .then((res) => {
          if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
        })
        .catch((err) => console.warn('Supabase consignment ledger update error:', err));
      syncConsignmentSettlementToSupabase(newSettlement)
        .then((res) => {
          if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
        })
        .catch((err) => console.warn('Supabase consignment settlement sync error:', err));
      syncCashFlowToSupabase(cashFlowEntry).catch((err) =>
        console.warn('Supabase consignment cashflow sync error:', err)
      );
    }

    addAuditLog(
      'Konsinyasi',
      `Pelunasan konsinyasi #${settlementNo} ke ${payload.consignorName} sebesar Rp ${totalApplied.toLocaleString('id-ID')} (${payload.paymentMethod}) untuk ${appliedLedgerIds.length} item terjual.`
    );
  };

  const handleProcessConsignmentReturn = async (record: ConsignmentReturnRecord) => {
    const newMutations: StockMutation[] = [];
    const updatedMedsToSync: Medicine[] = [];

    const workingMeds: Medicine[] = medicinesRef.current.map((m) => ({
      ...m,
      batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
    }));
    const medIndexById = new Map<string, number>();
    workingMeds.forEach((m, idx) => medIndexById.set(m.id, idx));

    record.items.forEach((item, idx) => {
      const mIdx = medIndexById.get(item.medicineId);
      if (mIdx === undefined) return;
      const med = workingMeds[mIdx];
      const deducted = deductMedicineStockByBatch(med, item.qtyKecil, {
        batchId: item.batchId,
        batchNo: item.batchNo,
        expDate: item.expDate
      });
      const nextMed: Medicine = {
        ...med,
        stock: deducted.stock,
        batchNo: deducted.batchNo,
        expDate: deducted.expDate,
        batches: deducted.batches
      };
      workingMeds[mIdx] = nextMed;
      updatedMedsToSync.push(nextMed);

      newMutations.push({
        id: `MUT-KSN-RET-${Date.now()}-${idx + 1}`,
        date: record.date,
        time: record.time || new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        medicineId: nextMed.id,
        medicineName: nextMed.name,
        type: 'RETUR_KONSINYASI',
        refNo: record.returnNo,
        inQty: 0,
        outQty: deducted.deductedQty,
        balance: deducted.stock,
        batchNo: item.batchNo,
        expDate: item.expDate,
        batchDetails:
          deducted.allocations.length > 0
            ? deducted.allocations
            : [{ batchNo: item.batchNo, expDate: item.expDate, qty: deducted.deductedQty }],
        petugas: record.petugas || userName,
        ket: `Retur Konsinyasi ke ${record.consignorName}: ${item.reason || record.reason}`,
        hpp: item.setorUnit,
        branchId: record.branchId || currentBranch.id
      });
    });

    persistMedicinesNow(workingMeds);
    setMedicines(workingMeds);

    if (newMutations.length > 0) {
      setStockMutations((prev) => {
        const next = [...newMutations, ...prev];
        persistStockMutationsNow(next);
        return next;
      });
    }

    const nextReturns = [record, ...consignmentReturnsRef.current];
    setConsignmentReturns(nextReturns);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RETURNS, nextReturns);

    if (!isDemoActive && !isDemoMode()) {
      if (updatedMedsToSync.length > 0) {
        updatedMedsToSync.forEach((m) => enqueueMedicineUpsert(m.id));
        seedMedicinesToSupabase(updatedMedsToSync)
          .then((res) => {
            if (res.success) {
              updatedMedsToSync.forEach((m) => dequeueMedicineUpsert(m.id));
            }
          })
          .catch((err) => console.warn('Supabase consignment return med sync error:', err));
      }
      if (newMutations.length > 0) {
        const mutIds = newMutations.map((m) => m.id);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(newMutations)
          .then((res) => {
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase consignment return mutation sync error:', err));
      }
      syncConsignmentReturnToSupabase(record)
        .then((res) => {
          if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
        })
        .catch((err) => console.warn('Supabase consignment return record sync error:', err));
    }

    addAuditLog(
      'Konsinyasi',
      `Retur konsinyasi #${record.returnNo} ke ${record.consignorName} (${record.items.length} SKU / ${record.totalQtyKecil} unit, alasan: ${record.reason}).`
    );
  };

  const handleUpdateMedicineOwnership = async (
    medicineId: string,
    payload: {
      ownershipType: MedicineOwnershipType;
      consignorId?: string;
      consignorName?: string;
      consignorType?: ConsignorPartyType;
      consignmentCostPerUnit?: number;
      consignmentCommissionPercent?: number;
      hpp?: number;
      sellPrice?: number;
      sellPriceKlinik?: number;
      sellPriceMitra?: number;
    }
  ) => {
    const existing = medicinesRef.current.find((m) => m.id === medicineId);
    if (!existing) return;

    const isConsign = payload.ownershipType === 'KONSINYASI';
    const pricingPatch: Partial<Medicine> = {};

    if (isConsign) {
      const nextHpp = Math.max(
        0,
        Math.round(
          payload.hpp !== undefined
            ? payload.hpp
            : payload.consignmentCostPerUnit !== undefined
            ? payload.consignmentCostPerUnit
            : existing.hpp || 0
        )
      );
      const ratio = Math.max(1, Number(existing.rasioKonversi) || 1);
      const nextHppBesar = Math.round(nextHpp * ratio);
      const intHna = nextHppBesar > 0 ? Math.round(nextHppBesar / 1.11) : 0;
      const nextHnaBesar =
        nextHppBesar <= 0
          ? 0
          : Math.round(intHna * 1.11) === nextHppBesar
          ? intHna
          : Math.round((nextHppBesar / 1.11) * 100) / 100;

      const nextSellReg = Math.max(
        0,
        Math.round(payload.sellPrice !== undefined ? payload.sellPrice : existing.sellPrice || 0)
      );
      const nextSellKlinik = Math.max(
        0,
        Math.round(
          payload.sellPriceKlinik !== undefined
            ? payload.sellPriceKlinik
            : payload.sellPrice !== undefined
            ? nextSellReg
            : existing.sellPriceKlinik || nextSellReg
        )
      );
      const nextSellMitra = Math.max(
        0,
        Math.round(
          payload.sellPriceMitra !== undefined
            ? payload.sellPriceMitra
            : payload.sellPrice !== undefined
            ? nextSellReg
            : existing.sellPriceMitra || nextSellReg
        )
      );

      const calcMarkup = (price: number) =>
        nextHpp > 0 ? Math.round(((price - nextHpp) / nextHpp) * 1000) / 10 : 0;

      pricingPatch.hpp = nextHpp;
      pricingPatch.hnaBesar = nextHnaBesar;
      pricingPatch.sellPrice = nextSellReg;
      pricingPatch.sellPriceKlinik = nextSellKlinik;
      pricingPatch.sellPriceMitra = nextSellMitra;
      pricingPatch.markupReguler = calcMarkup(nextSellReg);
      pricingPatch.markupKlinik = calcMarkup(nextSellKlinik);
      pricingPatch.markupMitra = calcMarkup(nextSellMitra);
    }

    const updatedMed: Medicine = {
      ...existing,
      ...pricingPatch,
      ownershipType: payload.ownershipType,
      consignorId: isConsign ? payload.consignorId || '' : '',
      consignorName: isConsign ? payload.consignorName || '' : '',
      consignorType: isConsign ? payload.consignorType || 'SUPPLIER' : undefined,
      consignmentCostPerUnit: isConsign
        ? pricingPatch.hpp ?? Math.max(0, Math.round(payload.consignmentCostPerUnit || 0))
        : 0,
      consignmentCommissionPercent: isConsign ? payload.consignmentCommissionPercent || 0 : 0
    };
    const nextMeds = medicinesRef.current.map((m) => (m.id === medicineId ? updatedMed : m));
    medicinesRef.current = nextMeds;
    setMedicines(nextMeds);
    if (hasMedicinePricingChanged(existing, updatedMed)) {
      syncPendingMitraOrdersRef.current?.(
        [updatedMed],
        new Set([updatedMed.id]),
        'Pengaturan Konsinyasi'
      );
    }
    saveLocalMedicineConsignmentMeta(updatedMed.id, {
      ownershipType: updatedMed.ownershipType || 'MILIK_SENDIRI',
      consignorId: updatedMed.consignorId,
      consignorName: updatedMed.consignorName,
      consignorType: updatedMed.consignorType,
      consignmentCostPerUnit: updatedMed.consignmentCostPerUnit,
      consignmentCommissionPercent: updatedMed.consignmentCommissionPercent
    });

    if (!isDemoActive && !isDemoMode()) {
      updateMedicineInSupabase(updatedMed).catch((err) =>
        console.warn('Supabase medicine ownership update error:', err)
      );
    }
    addAuditLog(
      'Konsinyasi',
      `Status kepemilikan "${updatedMed.name}" diubah menjadi ${updatedMed.ownershipType}${
        updatedMed.consignorName ? ` (Penitip: ${updatedMed.consignorName})` : ''
      }${
        isConsign
          ? ` • HPP/Setor: Rp ${Math.round(updatedMed.hpp || 0).toLocaleString(
              'id-ID'
            )}, Jual Reguler: Rp ${Math.round(updatedMed.sellPrice || 0).toLocaleString(
              'id-ID'
            )}, Klinik: Rp ${Math.round(updatedMed.sellPriceKlinik || 0).toLocaleString(
              'id-ID'
            )}, Mitra: Rp ${Math.round(updatedMed.sellPriceMitra || 0).toLocaleString('id-ID')}`
          : ''
      }.`
    );
  };

  const handleSyncConsignmentSupabase = async () => {
    const res = await syncAllConsignmentWithSupabase(
      {
        receipts: consignmentReceiptsRef.current,
        salesLedger: consignmentSalesLedgerRef.current,
        settlements: consignmentSettlementsRef.current,
        returns: consignmentReturnsRef.current
      },
      { forceRefresh: true }
    );
    if (res.isDemo) {
      return {
        success: true,
        message: 'Mode Demo Sandbox aktif: data konsinyasi tersimpan aman secara lokal.'
      };
    }
    setConsignmentNeedsTableSetup(Boolean(res.needsTableSetup));
    setConsignmentReceipts(res.receipts);
    setConsignmentSalesLedger(res.salesLedger);
    setConsignmentSettlements(res.settlements);
    setConsignmentReturns(res.returns);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RECEIPTS, res.receipts);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, res.salesLedger);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SETTLEMENTS, res.settlements);
    saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.RETURNS, res.returns);
    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        message:
          'Tabel konsinyasi belum dibuat di Supabase. Silakan jalankan skrip SQL idempotent di bawah ini pada SQL Editor Supabase.'
      };
    }
    if (!res.success) {
      return {
        success: false,
        message: `Sinkronisasi sebagian gagal: ${res.error || 'Periksa koneksi Supabase.'}`
      };
    }
    return {
      success: true,
      message: `Sinkronisasi 2-arah Supabase berhasil (${res.receipts.length} nota titipan, ${res.salesLedger.length} ledger terjual, ${res.settlements.length} pelunasan, ${res.returns.length} retur).`
    };
  };

  // Handler: Permanently Delete Transactions (Stock Reversal + Kartu Stok Sync + Local Tombstone + Cloud Delete + Ledger Sync)
  const handleDeleteTransactions = async (
    idsToDelete: string[],
    txSnapshots?: Transaction[]
  ) => {
    const cleanIds = Array.from(
      new Set((idsToDelete || []).map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      return { success: true, restoredMedicineCount: 0, restoredUnitsTotal: 0 };
    }

    const idSet = new Set(cleanIds);

    // Resolve full transaction payloads from live state + optional snapshots (covers server-paginated rows)
    const trxById = new Map<string, Transaction>();
    (txSnapshots || []).forEach((t) => {
      if (t?.id) trxById.set(String(t.id).trim(), t);
    });
    transactionsRef.current.forEach((t) => {
      if (t?.id) trxById.set(String(t.id).trim(), t);
    });

    const alreadyRestoredRefs = new Set<string>(
      stockMutationsRef.current
        .filter((m) => m.type === 'BATAL_JUAL' && m.refNo)
        .map((m) => String(m.refNo).trim())
    );

    const workingMeds: Medicine[] = medicinesRef.current.map((m) => ({
      ...m,
      batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
    }));
    const medIdxById = new Map<string, number>();
    workingMeds.forEach((m, idx) => medIdxById.set(m.id, idx));

    const modifiedMedIds = new Set<string>();
    const restockMutations: StockMutation[] = [];
    let restoredUnitsTotal = 0;
    const todayStr = new Date().toISOString().split('T')[0];
    const nowClock = new Date().toLocaleTimeString('id-ID');

    cleanIds.forEach((trxId) => {
      const trx = trxById.get(trxId);
      if (!trx || !Array.isArray(trx.items) || trx.items.length === 0) return;
      // Skip stock restoration if transaction is still Draft or was already cancelled/returned
      if (trx.status === 'Draft' || trx.status === 'Dibatalkan' || trx.status === 'Diretur') return;
      if (alreadyRestoredRefs.has(trxId)) return;

      const restoreOneItem = (
        medId: string,
        fallbackName: string,
        qtyToRestore: number,
        batchNo?: string,
        expDate?: string,
        extraNote?: string
      ) => {
        const cleanQty = Math.max(0, Math.round(Number(qtyToRestore) || 0));
        if (cleanQty <= 0) return;
        const mIdx = medIdxById.get(medId);
        if (mIdx === undefined) return;
        const med = workingMeds[mIdx];
        const bNo = (batchNo || med.batchNo || '-').trim() || '-';
        const eDate = (expDate || med.expDate || '').trim();
        const updated = addBatchStock(med, bNo, eDate, cleanQty);
        workingMeds[mIdx] = {
          ...med,
          stock: updated.stock,
          batchNo: updated.batchNo,
          expDate: updated.expDate,
          batches: updated.batches
        };
        modifiedMedIds.add(med.id);
        restoredUnitsTotal += cleanQty;
        restockMutations.push({
          id: `MUT-BJ-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: todayStr,
          time: nowClock,
          medicineId: med.id,
          medicineName: med.name || fallbackName,
          refNo: trx.id,
          type: 'BATAL_JUAL',
          inQty: cleanQty,
          outQty: 0,
          balance: updated.stock,
          ket:
            extraNote ||
            `Penghapusan / Pembatalan Penjualan #${trx.id} (${trx.customerName || 'Reguler'})`,
          petugas: userName,
          branchId: currentBranch.id,
          hpp: med.hpp,
          batchNo: bNo,
          expDate: eDate,
          batchDetails: [{ batchNo: bNo, expDate: eDate, qty: cleanQty }]
        });
      };

      trx.items.forEach((it) => {
        if (!it?.id) return;
        if (it.id.startsWith('LAB-FEE-')) {
          (it.labConsumedProducts || []).forEach((lp) => {
            if (!lp.medicineId) return;
            const qtyLab = Math.max(1, Number(lp.qty) || 1) * Math.max(1, Number(it.qty) || 1);
            restoreOneItem(
              lp.medicineId,
              lp.medicineName || 'Produk Lab',
              qtyLab,
              undefined,
              undefined,
              `Pengembalian Stok Produk Lab dari Hapus Penjualan #${trx.id}`
            );
          });
          return;
        }
        if (it.isRacikan || (it.racikanConsumedProducts && it.racikanConsumedProducts.length > 0)) {
          (it.racikanConsumedProducts || []).forEach((rc) => {
            if (!rc.medicineId) return;
            const qtyRacik = Math.max(0, Number(rc.qty) || 0) * Math.max(1, Number(it.qty) || 1);
            if (qtyRacik <= 0) return;
            restoreOneItem(
              rc.medicineId,
              rc.medicineName || 'Bahan Racikan',
              qtyRacik,
              undefined,
              undefined,
              `Pengembalian Stok Bahan Racikan "${it.name}" dari Hapus Penjualan #${trx.id}`
            );
          });
          return;
        }
        if (
          it.isEresepSummary ||
          it.id.startsWith('ERESEP-') ||
          (it.prescriptionConsumedProducts && it.prescriptionConsumedProducts.length > 0)
        ) {
          (it.prescriptionConsumedProducts || []).forEach((pc) => {
            if (!pc.medicineId) return;
            const matchedMed = workingMeds.find((wm) => wm.id === pc.medicineId);
            const mult = matchedMed ? resolveMedicineUnitFactor(matchedMed, pc.unit) : 1;
            const qtyRx = Math.max(0, Number(pc.qty) || 0) * Math.max(1, Number(it.qty) || 1) * mult;
            if (qtyRx <= 0) return;
            restoreOneItem(
              pc.medicineId,
              pc.medicineName || 'Obat E-Resep',
              qtyRx,
              undefined,
              undefined,
              `Pengembalian Stok Obat ${it.name} dari Hapus Penjualan #${trx.id}`
            );
          });
          return;
        }
        if (it.id.startsWith('JASA-')) return;
        const matchedDirectMed = workingMeds.find((wm) => wm.id === it.id);
        const directMult = matchedDirectMed ? resolveMedicineUnitFactor(matchedDirectMed, it.unit) : 1;
        restoreOneItem(it.id, it.name, (Number(it.qty) || 0) * directMult, it.batchNo, it.expDate);
      });
    });

    const updatedMedicinesToSync = workingMeds.filter((m) => modifiedMedIds.has(m.id));
    if (updatedMedicinesToSync.length > 0) {
      medicinesRef.current = workingMeds;
      setMedicines(workingMeds);
      if (!isDemoActive && !isDemoMode()) {
        updatedMedicinesToSync.forEach((med) => {
          syncMedicineWithTracking(med).catch((err) =>
            console.warn('Supabase medicine stock restore after sales delete error:', err)
          );
        });
      }
    }

    if (restockMutations.length > 0) {
      setStockMutations((prev) => [...restockMutations, ...prev]);
      if (!isDemoActive && !isDemoMode()) {
        const mutIds = restockMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(restockMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase sales delete restock mutation sync error:', err));
      }
    }

    // Batalkan kewajiban konsinyasi terkait transaksi yang dihapus
    const nowIso = new Date().toISOString();
    const affectedConsEntries: ConsignmentSaleLedgerEntry[] = [];
    setConsignmentSalesLedger((prev) => {
      let changed = false;
      const next = prev.map((entry) => {
        if (!idSet.has(String(entry.transactionId || '').trim())) return entry;
        changed = true;
        const cancelledEntry: ConsignmentSaleLedgerEntry = {
          ...entry,
          transactionStatus: 'DIBATALKAN',
          remainingAmount: 0,
          updatedAt: nowIso
        };
        affectedConsEntries.push(cancelledEntry);
        return cancelledEntry;
      });
      if (changed) saveLocalConsignmentList(CONSIGNMENT_STORAGE_KEYS.SALES_LEDGER, next);
      return changed ? next : prev;
    });
    if (affectedConsEntries.length > 0 && !isDemoActive && !isDemoMode()) {
      syncConsignmentLedgerEntriesToSupabase(affectedConsEntries)
        .then((res) => {
          if (res.needsTableSetup) setConsignmentNeedsTableSetup(true);
        })
        .catch((err) => console.warn('Supabase consignment cancel after delete sync error:', err));
    }

    markIdsDeleted('transactions', cleanIds);
    addPendingDeleteFeeLedgerTrxIds(cleanIds);
    const matchedLedgerIds = feeLedgerRef.current
      .filter((e) => e?.id && idSet.has(String(e.transaction_id || '').trim()))
      .map((e) => String(e.id).trim());
    if (matchedLedgerIds.length > 0) {
      markIdsDeleted('fee_ledger', matchedLedgerIds);
    }

    setTransactions((prev) => {
      const updated = prev.filter((t) => !idSet.has(String(t.id).trim()));
      persistTransactionsNow(updated);
      return updated;
    });
    setRestrictedSaleAlarms((prev) => prev.filter((a) => !idSet.has(String(a.trxId).trim())));
    setFeeLedger((prev) => {
      const next = prev.filter((e) => !idSet.has(String(e.transaction_id || '').trim()));
      if (next.length !== prev.length) {
        persistFeeLedgerNow(next);
      }
      return next.length !== prev.length ? next : prev;
    });

    addAuditLog(
      'Riwayat Penjualan',
      `Hapus permanen ${cleanIds.length} transaksi penjualan${
        updatedMedicinesToSync.length > 0
          ? ` (Stok ${updatedMedicinesToSync.length} obat / +${restoredUnitsTotal} unit dikembalikan ke sistem)`
          : ''
      }`
    );

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('transactions', cleanIds);
      confirmFeeLedgerTrxDeletes(cleanIds);
      if (matchedLedgerIds.length > 0) confirmCloudDeletes('fee_ledger', matchedLedgerIds);
      return {
        success: true,
        isDemo: true,
        restoredMedicineCount: updatedMedicinesToSync.length,
        restoredUnitsTotal
      };
    }

    const [trxRes, ledgerRes] = await Promise.all([
      deleteTransactionsFromSupabase(cleanIds).catch((err) => ({
        success: false,
        needsTableSetup: false,
        error: err?.message || String(err)
      })),
      deleteFeeLedgerByTransactionsInSupabase(cleanIds).catch((err) => ({
        success: false,
        needsTableSetup: false,
        error: err?.message || String(err)
      }))
    ]);

    if (trxRes.needsTableSetup) setTransactionsNeedsTableSetup(true);
    if (trxRes.success) {
      confirmCloudDeletes('transactions', cleanIds);
    }
    if (ledgerRes.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
    if (ledgerRes.success) {
      confirmFeeLedgerTrxDeletes(cleanIds);
      if (matchedLedgerIds.length > 0) confirmCloudDeletes('fee_ledger', matchedLedgerIds);
    }
    return {
      ...trxRes,
      restoredMedicineCount: updatedMedicinesToSync.length,
      restoredUnitsTotal
    };
  };

  // Handlers: Pesanan Penjualan Mitra
  const broadcastMitraOrderEvent = (msg: { type: 'ORDER_UPSERT'; order: MitraOrder } | { type: 'ORDER_DELETE'; id: string }) => {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_orders_channel'));
      bc.postMessage(msg);
      bc.close();
    } catch {}
  };

  syncPendingMitraOrdersRef.current = (
    sourceMeds: Medicine[],
    targetMedIds?: Set<string>,
    sourceLabel: string = 'Master Data Obat'
  ): number => {
    if (!Array.isArray(sourceMeds) || sourceMeds.length === 0) return 0;
    const trxFirst = reconcileMitraOrdersWithTransactions(
      mitraOrdersRef.current,
      transactionsRef.current
    );
    const { nextOrders, updatedOrders } = reconcilePendingOrdersWithMedicines(
      trxFirst.nextOrders,
      sourceMeds,
      targetMedIds
    );
    const allChangedOrders = [
      ...trxFirst.reconciledOrders.filter((r) => !updatedOrders.some((u) => u.id === r.id)),
      ...updatedOrders
    ];
    if (allChangedOrders.length === 0) return 0;

    setMitraOrders(nextOrders);
    persistMitraOrdersNow(nextOrders);

    const updatedIds = allChangedOrders.map((o) => o.id).filter(Boolean);
    if (!isDemoActive && !isDemoMode() && updatedIds.length > 0) {
      markIdsPendingSync('mitra_orders', updatedIds);
      allChangedOrders.forEach((ord) => {
        savePortalOrderToServer(ord)
          .then((res) => {
            if (res.success && res.cloudSynced !== false) confirmCloudSync('mitra_orders', [ord.id]);
          })
          .catch((err) => console.warn('Portal server pending PO price sync error:', err));
      });
    }

    allChangedOrders.forEach((ord) => {
      broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: ord });
    });

    if (updatedOrders.length > 0) {
      const codesSummary = updatedOrders.map((o) => o.orderCode || o.id).join(', ');
      addAuditLog(
        'Sinkronisasi Harga PO',
        `Harga jual pada ${updatedOrders.length} PO berstatus Pending (${codesSummary}) otomatis diperbarui mengikuti perubahan ${sourceLabel}.`
      );
    }
    return updatedOrders.length;
  };

  const handleSaveManualCustomerPO = async (
    order: MitraOrder,
    isEdit: boolean
  ): Promise<{ success: boolean; syncedToCloud: boolean; needsMigration?: boolean; error?: string }> => {
    const cleanOrder: MitraOrder = {
      ...order,
      branchId: order.branchId || currentBranch.id || 'BR-01',
      updatedAt: new Date().toISOString()
    };

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('mitra_orders', [cleanOrder.id]);
    }

    setMitraOrders((prev) => {
      const exists = prev.some((o) => o.id === cleanOrder.id);
      const next = exists
        ? prev.map((o) => (o.id === cleanOrder.id ? cleanOrder : o))
        : [cleanOrder, ...prev];
      persistMitraOrdersNow(next);
      return next;
    });

    broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: cleanOrder });
    addAuditLog(
      'PO Pelanggan',
      `${isEdit ? 'Perbarui' : 'Catat'} PO Pelanggan (${cleanOrder.orderRoom === 'REGULER' ? 'Reguler' : 'Mitra'}) ${cleanOrder.orderCode} a/n ${cleanOrder.mitraName} senilai Rp ${cleanOrder.totalAmount.toLocaleString('id-ID')}.`
    );

    if (isDemoActive || isDemoMode()) {
      return { success: true, syncedToCloud: true };
    }

    const syncRes = await savePortalOrderToServer(cleanOrder);
    if (syncRes.success) {
      if (syncRes.cloudSynced !== false) {
        confirmCloudSync('mitra_orders', [cleanOrder.id]);
      }
      return {
        success: true,
        syncedToCloud: syncRes.cloudSynced !== false
      };
    }

    return {
      success: true,
      syncedToCloud: false,
      error: syncRes.error || 'Tersimpan lokal & akan otomatis disinkronkan ke server internal saat koneksi pulih.'
    };
  };

  const handleUpdateMitraOrderStatus = (
    orderId: string,
    status: MitraOrderStatus,
    adminNotes?: string
  ) => {
    const target = mitraOrdersRef.current.find((ord) => ord.id === orderId);
    if (!target) return;
    const updatedOrder: MitraOrder = {
      ...target,
      status,
      adminNotes: adminNotes !== undefined ? adminNotes : target.adminNotes,
      updatedAt: new Date().toISOString()
    };

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('mitra_orders', [orderId]);
    }

    setMitraOrders((prev) => {
      const next = prev.map((ord) => (ord.id === orderId ? updatedOrder : ord));
      persistMitraOrdersNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      savePortalOrderToServer(updatedOrder)
        .then((res) => {
          if (res.success && res.cloudSynced !== false) confirmCloudSync('mitra_orders', [orderId]);
        })
        .catch((err) => console.warn('Portal server mitra order status sync error:', err));
    }
    broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: updatedOrder });
    addAuditLog(
      'Pesanan Mitra',
      `Status pesanan ${updatedOrder.orderCode} (${updatedOrder.mitraName}) diubah menjadi '${status}'.`
    );
  };

  const handleValidateMitraOrderPayment = (
    orderId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => {
    const target = mitraOrdersRef.current.find((ord) => ord.id === orderId);
    if (!target) return;
    const nowIso = new Date().toISOString();

    const updatedOrder: MitraOrder =
      decision === 'APPROVE'
        ? {
            ...target,
            paymentStatus: 'Lunas',
            paymentVerifiedAt: nowIso,
            paymentVerifiedBy: userName,
            paymentRejectionReason: undefined,
            status: target.status === 'Pending' ? 'Dikonfirmasi' : target.status,
            adminNotes:
              target.adminNotes || `Pembayaran Transfer Bank tervalidasi Lunas oleh ${userName}.`,
            updatedAt: nowIso
          }
        : {
            ...target,
            paymentStatus: 'Ditolak',
            paymentVerifiedAt: nowIso,
            paymentVerifiedBy: userName,
            paymentRejectionReason:
              (rejectionReason || '').trim() ||
              'Bukti transfer tidak valid / nominal belum masuk mutasi rekening.',
            updatedAt: nowIso
          };

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('mitra_orders', [orderId]);
    }

    setMitraOrders((prev) => {
      const next = prev.map((ord) => (ord.id === orderId ? updatedOrder : ord));
      persistMitraOrdersNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      savePortalOrderToServer(updatedOrder)
        .then((res) => {
          if (res.success && res.cloudSynced !== false) confirmCloudSync('mitra_orders', [orderId]);
        })
        .catch((err) => console.warn('Portal server mitra payment validation sync error:', err));
    }
    broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: updatedOrder });
    addAuditLog(
      'Validasi Pembayaran Mitra',
      decision === 'APPROVE'
        ? `Pembayaran pesanan ${updatedOrder.orderCode} (${updatedOrder.mitraName}) senilai Rp ${updatedOrder.totalAmount.toLocaleString('id-ID')} DISETUJUI (Lunas) oleh ${userName}.`
        : `Pembayaran pesanan ${updatedOrder.orderCode} (${updatedOrder.mitraName}) DITOLAK oleh ${userName}. Alasan: ${updatedOrder.paymentRejectionReason}`
    );
  };

  const handleDeleteMitraOrder = (orderId: string) => {
    const cleanId = String(orderId || '').trim();
    if (!cleanId) return;
    const found = mitraOrdersRef.current.find((o) => o.id === cleanId);
    markIdsDeleted('mitra_orders', [cleanId]);
    setMitraOrders((prev) => {
      const next = prev.filter((o) => o.id !== cleanId);
      persistMitraOrdersNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      deletePortalOrderFromServer(cleanId)
        .then((res) => {
          if (res.success) confirmCloudDeletes('mitra_orders', [cleanId]);
        })
        .catch((err) => console.warn('Portal server mitra order delete error:', err));
    } else {
      confirmCloudDeletes('mitra_orders', [cleanId]);
    }
    broadcastMitraOrderEvent({ type: 'ORDER_DELETE', id: cleanId });
    addAuditLog('Pesanan Mitra', `Hapus pesanan mitra ${found?.orderCode || cleanId}.`);
  };

  const handleConvertMitraOrderToPOS = (
    order: MitraOrder,
    options: ConvertMitraOrderOptions
  ): { success: boolean; trxId?: string; error?: string } => {
    if (order.status === 'Selesai' || order.status === 'Dibatalkan') {
      return { success: false, error: `Pesanan berstatus '${order.status}' tidak dapat dikonversi ulang.` };
    }

    // Anti-double-invoicing & anti-double-stock-deduction guard: cek apakah pesanan ini sudah punya faktur Selesai di Riwayat Penjualan
    const cleanOrderCode = String(order.orderCode || '').trim().toLowerCase();
    const existingLinkedTrx = transactionsRef.current.find((t) => {
      if (!t?.id) return false;
      if (t.status === 'Draft' || t.status === 'Dibatalkan' || t.status === 'Diretur') return false;
      if (order.convertedTrxId && t.id === order.convertedTrxId) return true;
      if (cleanOrderCode && String(t.description || '').toLowerCase().includes(cleanOrderCode)) {
        return true;
      }
      return false;
    });
    if (existingLinkedTrx) {
      const reconciledOrder: MitraOrder = {
        ...order,
        status: 'Selesai',
        paymentStatus:
          existingLinkedTrx.paymentStatus === 'Lunas' ? 'Lunas' : order.paymentStatus || 'Lunas',
        convertedTrxId: existingLinkedTrx.id,
        adminNotes: order.adminNotes?.includes(existingLinkedTrx.id)
          ? order.adminNotes
          : `${order.adminNotes ? `${order.adminNotes} | ` : ''}Faktur: ${existingLinkedTrx.id}`,
        updatedAt: new Date().toISOString()
      };
      setMitraOrders((prev) => {
        const next = prev.map((o) => (o.id === order.id ? reconciledOrder : o));
        persistMitraOrdersNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('mitra_orders', [order.id]);
        savePortalOrderToServer(reconciledOrder)
          .then((res) => {
            if (res.success && res.cloudSynced !== false) confirmCloudSync('mitra_orders', [order.id]);
          })
          .catch(() => {});
      }
      broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: reconciledOrder });
      return {
        success: false,
        error: `Pesanan ${order.orderCode} sudah tercatat difakturkan pada #${existingLinkedTrx.id} (stok sudah terpotong sebelumnya). Status pesanan otomatis disinkronkan menjadi Selesai agar tidak terjadi double pengurangan stok.`
      };
    }

    if ((order.paymentStatus || 'Menunggu Pembayaran') !== 'Lunas') {
      return {
        success: false,
        error:
          'Pesanan hanya dapat dikonversi ke Faktur Penjualan (POS) setelah bukti pembayaran divalidasi dan disetujui (Lunas) oleh Admin.'
      };
    }

    // Validate live stock sufficiency before deducting
    for (const item of order.items) {
      const med = medicines.find((m) => m.id === item.medicineId);
      if (!med) {
        return {
          success: false,
          error: `Produk "${item.name}" tidak ditemukan di Master Obat.`
        };
      }
      const isSmallUnit = item.unitMode === 'KECIL';
      const ratio = Math.max(1, Number(med.rasioKonversi) || Number(item.rasioKonversi) || 1);
      const needKecil = isSmallUnit
        ? Number(item.qtyTotalKecil) || Number(item.qtyBox) || 0
        : Number(item.qtyTotalKecil) || (Number(item.qtyBox) || 0) * ratio;
      if ((Number(med.stock) || 0) < needKecil) {
        return {
          success: false,
          error: `Stok "${med.name}" tidak mencukupi (Tersedia: ${med.stock} ${med.satuanKecil || 'Tab'}, Dibutuhkan: ${needKecil} ${item.satuanKecil}).`
        };
      }
    }

    const isRegulerOrder =
      order.orderRoom === 'REGULER' || String(order.orderCode || '').startsWith('REG-');
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayYMD = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const trxPrefix = isRegulerOrder ? 'POS' : 'FPJ';
    const trxId = `${trxPrefix}-${now.getFullYear()}${pad(now.getMonth() + 1)}-${String(Date.now()).slice(-4)}`;

    const termDays = options.term === '30 Hari' ? 30 : options.term === '14 Hari' ? 14 : 0;
    const dueObj = new Date(now.getTime() + termDays * 86400000);
    const dueDate = `${dueObj.getFullYear()}-${pad(dueObj.getMonth() + 1)}-${pad(dueObj.getDate())}`;

    const cartItems: CartItem[] = [];
    const mutations: StockMutation[] = [];
    let totalHppOrder = 0;

    order.items.forEach((item, idx) => {
      const med = medicines.find((m) => m.id === item.medicineId)!;
      const isSmallUnit = item.unitMode === 'KECIL';
      const ratio = Math.max(1, Number(med.rasioKonversi) || Number(item.rasioKonversi) || 1);
      const qtyBox = Math.max(1, Number(item.qtyBox) || 1);
      const qtyTotalKecil = isSmallUnit
        ? Math.max(1, Number(item.qtyTotalKecil) || qtyBox)
        : Math.max(1, Number(item.qtyTotalKecil) || qtyBox * ratio);
      const hppPerBox = Number(item.hppBox) || getMedicineHppBox(med);
      const hppPerSmall = Number(med.hpp) || Math.round(hppPerBox / ratio);
      const hppTotalItem = isSmallUnit
        ? hppPerSmall * qtyTotalKecil
        : hppPerBox * qtyBox;
      totalHppOrder += hppTotalItem;

      const fefoAlloc = allocateBatchesFEFO(med, qtyTotalKecil);
      const batchSummaryNo =
        fefoAlloc.allocations.length > 0
          ? fefoAlloc.allocations.map((a) => a.batchNo || '-').join(', ')
          : med.batchNo || '-';
      const batchSummaryExp =
        fefoAlloc.allocations.length > 0
          ? Array.from(new Set(fefoAlloc.allocations.map((a) => a.expDate).filter(Boolean))).join(', ') ||
            med.expDate ||
            ''
          : med.expDate || '';

      // Pertahankan satuan asli sesuai pilihan input Pesanan Penjualan (satuan terbesar atau satuan terkecil),
      // selama faktor konversi master_obat cocok agar pemotongan stok FEFO di handleSaveTransaction tetap presisi.
      const preferredLargeUnit = String(med.satuanBesar || item.satuanBesar || 'Box').trim();
      const preferredSmallUnit = String(med.satuanKecil || med.unit || item.satuanKecil || 'Tablet').trim();
      const resolvedLargeFactor = resolveMedicineUnitFactor(med, preferredLargeUnit);
      const useLargeUnitOnInvoice =
        !isSmallUnit &&
        preferredLargeUnit.length > 0 &&
        (ratio <= 1 || resolvedLargeFactor === ratio);

      const rawItemDiscount = Math.max(0, Number(item.discount) || 0);
      const itemDiscType: 'percent' | 'nominal' =
        item.discountType === 'nominal'
          ? 'nominal'
          : item.discountType === 'percent'
          ? 'percent'
          : rawItemDiscount > 100
          ? 'nominal'
          : 'percent';

      const invoiceQty = useLargeUnitOnInvoice ? qtyBox : qtyTotalKecil;
      const invoiceUnit = useLargeUnitOnInvoice ? preferredLargeUnit : preferredSmallUnit;
      const invoiceHpp = useLargeUnitOnInvoice ? hppPerBox : hppPerSmall;

      const rawOrderUnitPrice = Number(item.unitPriceBox) || 0;
      const invoicePrice = useLargeUnitOnInvoice
        ? rawOrderUnitPrice > 0
          ? rawOrderUnitPrice
          : Math.round((Number(item.subtotal) || 0) / Math.max(1, invoiceQty))
        : isSmallUnit && rawOrderUnitPrice > 0
        ? rawOrderUnitPrice
        : Math.round(
            (rawOrderUnitPrice > 0 ? rawOrderUnitPrice * qtyBox : Number(item.subtotal) || 0) /
              Math.max(1, invoiceQty)
          );

      const lineGross = invoicePrice * invoiceQty;
      const computedItemDiscNominal =
        rawItemDiscount > 0
          ? itemDiscType === 'nominal'
            ? Math.min(lineGross, Math.round(rawItemDiscount))
            : Math.round((lineGross * Math.min(100, rawItemDiscount)) / 100)
          : 0;
      const lineSubtotal =
        Number(item.subtotal) > 0 || lineGross === 0
          ? Number(item.subtotal)
          : Math.max(0, lineGross - computedItemDiscNominal);

      cartItems.push({
        id: med.id,
        name: med.name,
        kekuatan: med.kekuatan || item.kekuatan || '-',
        batchNo: batchSummaryNo,
        expDate: batchSummaryExp,
        qty: invoiceQty,
        unit: invoiceUnit,
        tuslah: 0,
        price: invoicePrice,
        discount: rawItemDiscount,
        discountType: itemDiscType === 'nominal' ? 'nominal' : 'persen',
        discountValue: rawItemDiscount,
        subtotal: lineSubtotal,
        hpp: invoiceHpp
      });

      mutations.push({
        id: `MUT-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
        date: todayYMD,
        time: now.toLocaleTimeString('id-ID'),
        medicineId: med.id,
        medicineName: med.name,
        refNo: trxId,
        type: 'PENJUALAN',
        inQty: 0,
        outQty: qtyTotalKecil,
        balance: Math.max(0, (Number(med.stock) || 0) - qtyTotalKecil),
        ket: isRegulerOrder
          ? `Konversi Order Portal Reguler ${order.orderCode} (${order.mitraName})`
          : `Konversi Order Mitra ${order.orderCode} (${order.mitraName})`,
        petugas: userName,
        branchId: currentBranch.id,
        batchNo: batchSummaryNo,
        expDate: batchSummaryExp,
        batchDetails:
          fefoAlloc.allocations.length > 0
            ? fefoAlloc.allocations
            : [{ batchNo: batchSummaryNo, expDate: batchSummaryExp, qty: qtyTotalKecil }]
      });
    });

    const grossItemsTotal = cartItems.reduce(
      (sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 0),
      0
    );
    const netItemsTotal = cartItems.reduce((sum, it) => sum + (Number(it.subtotal) || 0), 0);
    const perItemDiscountTotal = Math.max(0, grossItemsTotal - netItemsTotal);
    const explicitOrderDiscount = Math.max(0, Math.round(Number(order.discountAmount) || 0));
    const existingOrderPembulatan = Math.max(0, Math.round(Number(order.pembulatan) || 0));
    const orderBaseNet = Math.max(
      0,
      Math.round(Number(order.totalAmount) || 0) - existingOrderPembulatan
    );
    const inferredHeaderDiscount = Math.max(0, netItemsTotal - orderBaseNet);
    const headerOrderDiscount = Math.min(
      netItemsTotal,
      explicitOrderDiscount > 0 ? explicitOrderDiscount : inferredHeaderDiscount
    );
    const dpp = Math.max(0, netItemsTotal - headerOrderDiscount);
    const totalInvoiceDiscount = perItemDiscountTotal + headerOrderDiscount;
    const ppn = options.usePpn ? Math.round(dpp * 0.11) : 0;
    const totalBeforeRounding = dpp + ppn;
    // Pembulatan otomatis ke atas ke ribuan terdekat (selaras dengan POS Kasir & Pesanan Penjualan)
    const pembulatan =
      totalBeforeRounding > 0 && totalBeforeRounding % 1000 !== 0
        ? Math.ceil(totalBeforeRounding / 1000) * 1000 - totalBeforeRounding
        : 0;
    const grandTotal = totalBeforeRounding + pembulatan;
    const isPaid = options.term === 'Cash / COD';

    const newTrx: Transaction = {
      id: trxId,
      date: todayYMD,
      type: isRegulerOrder ? 'REGULER' : 'FAKTUR_PENJUALAN',
      kasir: userName,
      customerName: order.mitraName,
      customerAddress: order.mitraAddress || '-',
      customerPhone: order.mitraPhone || '-',
      dueDate,
      term: options.term,
      usePpn: options.usePpn,
      dpp,
      ppn,
      status: 'Selesai',
      subtotal: dpp,
      discount: totalInvoiceDiscount,
      pembulatan,
      chargeCC: 0,
      total: grandTotal,
      payAmount: isPaid ? grandTotal : 0,
      change: 0,
      hppTotal: totalHppOrder,
      profit: dpp - totalHppOrder,
      paymentMethod: options.paymentMethod,
      paymentStatus: isPaid ? 'Lunas' : 'Tempo',
      paidAmount: isPaid ? grandTotal : 0,
      remainingAmount: isPaid ? 0 : grandTotal,
      description:
        options.notes ||
        (isRegulerOrder
          ? `Order Portal Reguler/Umum (${order.orderCode}) - ${order.mitraName}`
          : `Faktur Penjualan Mitra (${order.orderCode}) - ${order.mitraName}`),
      items: cartItems,
      branchId: currentBranch.id
    };

    // Execute transaction, FEFO stock deduction & Supabase medicine stock sync
    handleSaveTransaction(newTrx, mutations);

    const completedOrder: MitraOrder = {
      ...order,
      status: 'Selesai',
      convertedTrxId: trxId,
      adminNotes: order.adminNotes
        ? `${order.adminNotes} | ${isRegulerOrder ? 'Struk POS' : 'Faktur'}: ${trxId}`
        : `Diterbitkan ${isRegulerOrder ? 'Struk POS' : 'Faktur'} ${trxId}`,
      updatedAt: now.toISOString()
    };

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('mitra_orders', [order.id]);
    }
    setMitraOrders((prev) => {
      const next = prev.map((o) => (o.id === order.id ? completedOrder : o));
      persistMitraOrdersNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      savePortalOrderToServer(completedOrder)
        .then((res) => {
          if (res.success && res.cloudSynced !== false) confirmCloudSync('mitra_orders', [order.id]);
        })
        .catch((err) => console.warn('Portal server mitra order complete sync error:', err));
    }
    broadcastMitraOrderEvent({ type: 'ORDER_UPSERT', order: completedOrder });

    addAuditLog(
      isRegulerOrder ? 'Order Portal Reguler' : 'Faktur Penjualan Mitra',
      `Pesanan ${isRegulerOrder ? 'Portal Reguler/Umum' : 'Mitra'} ${order.orderCode} (${order.mitraName}) dikonversi menjadi ${isRegulerOrder ? 'Transaksi POS' : 'Faktur'} #${trxId} senilai Rp ${grandTotal.toLocaleString('id-ID')} dan stok FEFO otomatis terpotong.`
    );

    return { success: true, trxId };
  };

  // Handler: Restock items from Cancel or Return (FEFO batch-aware, multi-line + lab items + real-time Supabase sync)
  const handleRestockFromCancelOrReturn = (
    items: CartItem[],
    reason: string,
    refNo: string,
    actionType: 'Batal' | 'Retur'
  ) => {
    const workingMeds: Medicine[] = medicinesRef.current.map((m) => ({
      ...m,
      batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
    }));
    const medIdxById = new Map<string, number>();
    workingMeds.forEach((m, idx) => medIdxById.set(m.id, idx));

    const modifiedMedIds = new Set<string>();
    const newMutations: StockMutation[] = [];
    const todayStr = new Date().toISOString().split('T')[0];
    const nowClock = new Date().toLocaleTimeString('id-ID');
    const mutType: StockMutation['type'] = actionType === 'Batal' ? 'BATAL_JUAL' : 'PENYESUAIAN';

    const restoreLine = (
      medId: string,
      fallbackName: string,
      qtyIn: number,
      batchNo?: string,
      expDate?: string,
      customKet?: string
    ) => {
      const cleanQty = Math.max(0, Math.round(Number(qtyIn) || 0));
      if (cleanQty <= 0) return;
      const mIdx = medIdxById.get(medId);
      if (mIdx === undefined) return;
      const med = workingMeds[mIdx];
      const bNo = (batchNo || med.batchNo || '-').trim() || '-';
      const eDate = (expDate || med.expDate || '').trim();
      const updated = addBatchStock(med, bNo, eDate, cleanQty);
      workingMeds[mIdx] = {
        ...med,
        stock: updated.stock,
        batchNo: updated.batchNo,
        expDate: updated.expDate,
        batches: updated.batches
      };
      modifiedMedIds.add(med.id);
      newMutations.push({
        id: `MUT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: todayStr,
        time: nowClock,
        medicineId: med.id,
        medicineName: med.name || fallbackName,
        refNo,
        type: mutType,
        inQty: cleanQty,
        outQty: 0,
        balance: updated.stock,
        ket:
          customKet ||
          `${actionType === 'Batal' ? 'Pembatalan' : 'Retur'} Penjualan #${refNo}: ${reason}`,
        petugas: userName,
        branchId: currentBranch.id,
        hpp: med.hpp,
        batchNo: bNo,
        expDate: eDate,
        batchDetails: [{ batchNo: bNo, expDate: eDate, qty: cleanQty }]
      });
    };

    (items || []).forEach((it) => {
      if (!it?.id) return;
      if (it.id.startsWith('LAB-FEE-')) {
        (it.labConsumedProducts || []).forEach((lp) => {
          if (!lp.medicineId) return;
          const qtyLab = Math.max(1, Number(lp.qty) || 1) * Math.max(1, Number(it.qty) || 1);
          restoreLine(
            lp.medicineId,
            lp.medicineName || 'Produk Lab',
            qtyLab,
            undefined,
            undefined,
            `${actionType === 'Batal' ? 'Pembatalan' : 'Retur'} Produk Lab #${refNo}: ${reason}`
          );
        });
        return;
      }
      if (it.isRacikan || (it.racikanConsumedProducts && it.racikanConsumedProducts.length > 0)) {
        (it.racikanConsumedProducts || []).forEach((rc) => {
          if (!rc.medicineId) return;
          const qtyRacik = Math.max(0, Number(rc.qty) || 0) * Math.max(1, Number(it.qty) || 1);
          if (qtyRacik <= 0) return;
          restoreLine(
            rc.medicineId,
            rc.medicineName || 'Bahan Racikan',
            qtyRacik,
            undefined,
            undefined,
            `${actionType === 'Batal' ? 'Pembatalan' : 'Retur'} Bahan Racikan "${it.name}" #${refNo}: ${reason}`
          );
        });
        return;
      }
      if (
        it.isEresepSummary ||
        it.id.startsWith('ERESEP-') ||
        (it.prescriptionConsumedProducts && it.prescriptionConsumedProducts.length > 0)
      ) {
        (it.prescriptionConsumedProducts || []).forEach((pc) => {
          if (!pc.medicineId) return;
          const matchedMed = workingMeds.find((wm) => wm.id === pc.medicineId);
          const mult = matchedMed ? resolveMedicineUnitFactor(matchedMed, pc.unit) : 1;
          const qtyRx = Math.max(0, Number(pc.qty) || 0) * Math.max(1, Number(it.qty) || 1) * mult;
          if (qtyRx <= 0) return;
          restoreLine(
            pc.medicineId,
            pc.medicineName || 'Obat E-Resep',
            qtyRx,
            undefined,
            undefined,
            `${actionType === 'Batal' ? 'Pembatalan' : 'Retur'} Obat ${it.name} #${refNo}: ${reason}`
          );
        });
        return;
      }
      if (it.id.startsWith('JASA-')) return;
      const matchedDirectMed = workingMeds.find((wm) => wm.id === it.id);
      const directMult = matchedDirectMed ? resolveMedicineUnitFactor(matchedDirectMed, it.unit) : 1;
      restoreLine(it.id, it.name, (Number(it.qty) || 0) * directMult, it.batchNo, it.expDate);
    });

    const updatedMedsToSync = workingMeds.filter((m) => modifiedMedIds.has(m.id));
    if (updatedMedsToSync.length > 0) {
      medicinesRef.current = workingMeds;
      setMedicines(workingMeds);
      if (!isDemoActive && !isDemoMode()) {
        updatedMedsToSync.forEach((med) => {
          syncMedicineWithTracking(med).catch((err) =>
            console.warn('Supabase medicine restock after cancel/return sync error:', err)
          );
        });
      }
    }

    if (newMutations.length > 0) {
      setStockMutations((prev) => [...newMutations, ...prev]);
      if (!isDemoActive && !isDemoMode()) {
        const mutIds = newMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(newMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase cancel/return stock mutation sync error:', err));
      }
    }
    addAuditLog(
      actionType === 'Batal' ? 'Batal Penjualan' : 'Retur Penjualan',
      `${actionType === 'Batal' ? 'Pembatalan' : 'Retur'} transaksi #${refNo}. Stok ${updatedMedsToSync.length} obat dikembalikan. Alasan: ${reason}`
    );
  };

  // Handler: Approve Prescription into POS E-Resep Queue (without directly creating POS transaction or auto-redirecting)
  const handleApprovePrescriptionToPOS = (rx: EPrescription) => {
    const nowFormatted = rx.screenedAt || new Date().toLocaleString('id-ID');
    const verifier = rx.screenedBy || userName;
    const updatedRx: EPrescription = {
      ...rx,
      status: 'Antrian POS',
      screeningNotes: rx.screeningNotes || 'Memenuhi standar administratif, farmasetik & klinis.',
      screenedBy: verifier,
      screenedAt: nowFormatted,
      screeningChecks: {
        ...(rx.screeningChecks || {
          admin: { namaDokter: true, sip: true, tglResep: true, paraf: true },
          farmasetik: {
            bentukSediaan: true,
            dosis: true,
            stabilitas: true,
            kompatibilitas: true
          },
          klinis: {
            tepatDosis: true,
            tepatWaktu: true,
            kontraIndikasi: true,
            interaksi: true,
            duplikasi: true
          }
        }),
        posQueueMeta: {
          ...(rx.screeningChecks?.posQueueMeta || {}),
          sentToPos: true,
          sentToPosAt: nowFormatted,
          sentToPosBy: verifier
        }
      }
    };
    setPrescriptions((prev) => {
      const next = prev.map((p) => (p.id === updatedRx.id ? updatedRx : p));
      persistPrescriptionsNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('prescriptions', [updatedRx.id]);
      syncPrescriptionToSupabase(updatedRx)
        .then((res) => {
          if (res.success) confirmCloudSync('prescriptions', [updatedRx.id]);
        })
        .catch((err) => console.warn('Supabase prescription approve sync error:', err));
    }
    addAuditLog(
      'Skrining Resep',
      `Resep #${rx.id} pasien ${rx.patientName} lolos skrining dan disimpan ke Antrian E-Resep POS Kasir (Supabase tersinkron).`
    );
  };

  // Handler: Cashier picks a prescription from Antrian E-Resep inside POS Kasir
  const handleSelectPrescriptionForPOS = (rx: EPrescription) => {
    setActivePrescriptionForPOS(rx);
  };

  // Handler: Reject Prescription
  const handleRejectPrescription = (rxId: string, reason: string, extra?: Partial<EPrescription>) => {
    const existing = prescriptions.find((p) => p.id === rxId);
    const updatedRx: EPrescription | null = existing
      ? {
          ...existing,
          ...(extra || {}),
          status: 'Ditolak',
          screeningNotes: `Ditolak: ${reason}`,
          screenedBy: extra?.screenedBy || userName,
          screenedAt: extra?.screenedAt || new Date().toLocaleString('id-ID')
        }
      : null;

    setPrescriptions((prev) => {
      const next = prev.map((p) =>
        p.id === rxId
          ? {
              ...p,
              ...(extra || {}),
              status: 'Ditolak',
              screeningNotes: `Ditolak: ${reason}`,
              screenedBy: extra?.screenedBy || userName,
              screenedAt: extra?.screenedAt || new Date().toLocaleString('id-ID')
            }
          : p
      );
      persistPrescriptionsNow(next);
      return next;
    });
    if (updatedRx && !isDemoActive && !isDemoMode()) {
      markIdsPendingSync('prescriptions', [updatedRx.id]);
      syncPrescriptionToSupabase(updatedRx)
        .then((res) => {
          if (res.success) confirmCloudSync('prescriptions', [updatedRx.id]);
        })
        .catch((err) => console.warn('Supabase prescription reject sync error:', err));
    }
    addAuditLog('Skrining Resep', `Resep #${rxId} ditolak apoteker. Alasan: ${reason}`);
  };

  // Handler: Permanently Delete Prescription Screening History (Local Tombstone + Synchronous Cache + Verified Cloud Delete)
  const handleDeletePrescriptionHistory = async (rxId: string) => {
    const cleanId = String(rxId || '').trim();
    if (!cleanId) return { success: false, error: 'ID resep tidak valid' };

    if (activePrescriptionForPOS?.id === cleanId) {
      setActivePrescriptionForPOS(null);
    }

    markIdsDeleted('prescriptions', [cleanId]);
    setPrescriptions((prev) => {
      const next = prev.filter((p) => String(p.id).trim() !== cleanId);
      persistPrescriptionsNow(next);
      return next;
    });

    addAuditLog('Skrining Resep', `Riwayat skrining resep #${cleanId} dihapus.`);

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('prescriptions', [cleanId]);
      return { success: true, isDemo: true };
    }

    const res = await deletePrescriptionsFromSupabase([cleanId]).catch((err) => ({
      success: false,
      needsTableSetup: false,
      error: err?.message || String(err)
    }));
    if (res.success) {
      confirmCloudDeletes('prescriptions', [cleanId]);
    }
    return res;
  };

  // Helper: Find linked non-external RME Record for a queued POS E-Resep
  const findLinkedRmeForPrescription = (rx: EPrescription): RMERecord | undefined => {
    if (!rx || rx.isExternalRx) return undefined;
    const records = rmeRecordsRef.current;
    if (rx.rmeRecordId) {
      const byId = records.find((rec) => rec.id === rx.rmeRecordId);
      if (byId) return byId;
    }
    const cleanTs = String(rx.timestamp || '').trim();
    if (cleanTs && rx.rmId) {
      const byTs = records.find(
        (rec) => rec.rmId === rx.rmId && `${rec.date} ${rec.time}`.trim() === cleanTs
      );
      if (byTs) return byTs;
      const datePart = cleanTs.split(' ')[0];
      if (datePart) {
        return records.find((rec) => rec.rmId === rx.rmId && rec.date === datePart);
      }
    }
    return undefined;
  };

  // Handler: Update E-Resep medicine items directly from POS Kasir Antrian E-Resep & sync related records
  const handleUpdatePrescriptionInPosQueue = async (updatedRx: EPrescription) => {
    const cleanId = String(updatedRx.id || '').trim();
    if (!cleanId) {
      return { success: false, error: 'ID E-Resep tidak valid.' };
    }

    const normalizedRx: EPrescription = {
      ...updatedRx,
      id: cleanId,
      items: (updatedRx.items || []).map((item) => ({ ...item }))
    };

    setPrescriptions((prev) => {
      const next = prev.map((p) => (String(p.id).trim() === cleanId ? normalizedRx : p));
      persistPrescriptionsNow(next);
      return next;
    });

    if (activePrescriptionForPOS?.id === cleanId) {
      setActivePrescriptionForPOS(normalizedRx);
    }

    const linkedRme = findLinkedRmeForPrescription(normalizedRx);
    if (linkedRme && !getDeletedIdsSet('rme_records').has(String(linkedRme.id).trim())) {
      const nextRme: RMERecord = {
        ...linkedRme,
        prescription: [...normalizedRx.items]
      };
      setRmeRecords((prev) => {
        const next = prev.map((rec) => (rec.id === nextRme.id ? nextRme : rec));
        persistRmeNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('rme_records', [nextRme.id]);
        syncRmeToSupabase(nextRme)
          .then((rRes) => {
            if (rRes.needsTableSetup) setRmeNeedsTableSetup(true);
            if (rRes.success) confirmCloudSync('rme_records', [nextRme.id]);
          })
          .catch((err) => console.warn('Supabase RME sync error after POS Rx edit:', err));
      }
    }

    syncStoredMedicationLabelWithPrescription({
      rxIds: [
        cleanId,
        linkedRme?.id || '',
        linkedRme ? `CRX/${linkedRme.id}` : ''
      ].filter(Boolean),
      rmId: normalizedRx.rmId,
      patientName: normalizedRx.patientName,
      patientAge: linkedRme?.age ? String(linkedRme.age) : undefined,
      patientGender: linkedRme?.gender,
      doctorName: normalizedRx.doctorName,
      date: linkedRme?.date,
      prescription: normalizedRx.items,
      medicines
    });

    addAuditLog(
      'Edit Antrian E-Resep POS',
      `Edit item obat E-Resep #${cleanId} pasien ${normalizedRx.patientName} menjadi ${normalizedRx.items.length} item obat${linkedRme ? ` (tersinkron ke e-RME #${linkedRme.id})` : ''}.`
    );

    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true };
    }

    markIdsPendingSync('prescriptions', [cleanId]);
    const res = await syncPrescriptionToSupabase(normalizedRx).catch((err) => ({
      success: false,
      needsTableSetup: false,
      error: err?.message || String(err)
    }));
    if (res.success) {
      confirmCloudSync('prescriptions', [cleanId]);
    }
    return res;
  };

  // Handler: Delete E-Resep from POS Kasir Antrian E-Resep & sync linked RME / active POS / labels / Supabase
  const handleDeletePrescriptionFromPosQueue = async (rxId: string) => {
    const cleanId = String(rxId || '').trim();
    if (!cleanId) return { success: false, error: 'ID E-Resep tidak valid.' };

    const targetRx = prescriptionsRef.current.find((p) => String(p.id).trim() === cleanId);
    const linkedRme = targetRx ? findLinkedRmeForPrescription(targetRx) : undefined;

    const res = await handleDeletePrescriptionHistory(cleanId);

    if (linkedRme && !getDeletedIdsSet('rme_records').has(String(linkedRme.id).trim())) {
      const nextRme: RMERecord = {
        ...linkedRme,
        prescription: []
      };
      setRmeRecords((prev) => {
        const next = prev.map((rec) => (rec.id === nextRme.id ? nextRme : rec));
        persistRmeNow(next);
        return next;
      });
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('rme_records', [nextRme.id]);
        syncRmeToSupabase(nextRme)
          .then((rRes) => {
            if (rRes.needsTableSetup) setRmeNeedsTableSetup(true);
            if (rRes.success) confirmCloudSync('rme_records', [nextRme.id]);
          })
          .catch((err) => console.warn('Supabase RME sync error after POS Rx delete:', err));
      }
    }

    if (targetRx || linkedRme) {
      syncStoredMedicationLabelWithPrescription({
        rxIds: [
          cleanId,
          linkedRme?.id || '',
          linkedRme ? `CRX/${linkedRme.id}` : ''
        ].filter(Boolean),
        rmId: linkedRme?.rmId || targetRx?.rmId,
        patientName: linkedRme?.patientName || targetRx?.patientName,
        patientAge: linkedRme?.age ? String(linkedRme.age) : undefined,
        patientGender: linkedRme?.gender,
        doctorName: linkedRme?.doctorName || targetRx?.doctorName,
        date: linkedRme?.date,
        prescription: [],
        medicines
      });
    }

    addAuditLog(
      'Hapus Antrian E-Resep POS',
      `E-Resep #${cleanId}${targetRx ? ` (${targetRx.patientName})` : ''} dihapus dari Antrian POS Kasir${linkedRme ? ` & item resep di e-RME #${linkedRme.id} disinkronkan` : ''}.`
    );

    return res;
  };

  // Handler: 2-Way Supabase Sync for Riwayat Skrining Resep (Flushes Pending Deletes + Respects Tombstones)
  const handleSyncPrescriptionsSupabase = async () => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        count: prescriptionsRef.current.length,
        error: 'Mode Demo aktif: Sinkronisasi cloud Supabase dinonaktifkan untuk melindungi database produksi.'
      };
    }

    // 1. Replay any pending cloud deletes FIRST so deleted rows never reappear
    const pendingDeleteIds = getPendingDeleteIds('prescriptions');
    if (pendingDeleteIds.length > 0) {
      const delRes = await deletePrescriptionsFromSupabase(pendingDeleteIds);
      if (delRes.needsTableSetup) {
        return {
          success: false,
          needsTableSetup: true,
          error: delRes.error || 'Tabel riwayat_skrining_resep belum disiapkan atau terkendala RLS di Supabase.'
        };
      }
      if (delRes.success) {
        confirmCloudDeletes('prescriptions', pendingDeleteIds);
      }
    }

    // 2. Pull remote rows from Supabase
    const res = await fetchPrescriptionsFromSupabase();
    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error || 'Tabel riwayat_skrining_resep belum disiapkan atau terkendala RLS di Supabase.'
      };
    }
    if (res.error) {
      return {
        success: false,
        error: res.error
      };
    }

    const deletedSet = getDeletedIdsSet('prescriptions');
    const pendingSyncSet = getPendingSyncIdsSet('prescriptions');
    const remoteAll = res.data || [];

    // 3. Clean up any remote rows that were locally deleted
    const stubbornDeletedIds = remoteAll
      .filter((rx) => rx.id && deletedSet.has(String(rx.id).trim()))
      .map((rx) => String(rx.id).trim());
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deletePrescriptionsFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('prescriptions', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedSet.has(String(rx.id).trim())
    );
    const remoteIds = new Set(remoteClean.map((rx) => String(rx.id).trim()));
    const syncedOnceBefore = hasCompletedInitialCloudSync('prescriptions');

    // 4. Only upload local records that are not deleted and are genuinely pending sync or not yet in remote before first cloud sync
    const localValid = prescriptionsRef.current.filter(
      (rx) => rx.id && !isDemoPrescriptionId(rx.id) && !deletedSet.has(String(rx.id).trim())
    );
    const localToUpload = localValid.filter((rx) => {
      const cleanId = String(rx.id).trim();
      if (pendingSyncSet.has(cleanId)) return true;
      if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
      return false;
    });

    let seedError: string | undefined;
    if (localToUpload.length > 0) {
      const seedRes = await seedPrescriptionsToSupabase(localToUpload);
      if (seedRes.needsTableSetup) {
        return {
          success: false,
          needsTableSetup: true,
          error: seedRes.error || 'Tabel riwayat_skrining_resep belum disiapkan di Supabase.'
        };
      }
      if (seedRes.success) {
        confirmCloudSync(
          'prescriptions',
          localToUpload.map((rx) => String(rx.id).trim())
        );
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    // 5. Authoritative merge: remote rows + local pending uploads (never deleted rows)
    const map = new Map<string, EPrescription>();
    remoteClean.forEach((rx) => map.set(String(rx.id).trim(), rx));
    localToUpload.forEach((rx) => {
      const cleanId = String(rx.id).trim();
      if (!map.has(cleanId) || pendingSyncSet.has(cleanId)) {
        map.set(cleanId, rx);
      }
    });

    const merged = Array.from(map.values());
    setPrescriptions(merged);
    persistPrescriptionsNow(merged);
    markInitialCloudSyncCompleted('prescriptions');

    addAuditLog(
      'Skrining Resep',
      `Sinkronisasi 2-arah Riwayat Skrining Resep dengan Supabase (${merged.length} data).`
    );

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return {
      success: true,
      count: merged.length,
      uploadedCount: localToUpload.length,
      deletedFlushedCount: pendingDeleteIds.length + stubbornDeletedIds.length
    };
  };

  // Helper: Compute accurate weighted-average HPP (+11% PPN), HNA, and tier selling prices on Purchase Invoice save
  const computeMedicinePricingFromPurchase = (
    m: Medicine,
    invItem: PurchaseInvoice['items'][number] | undefined,
    incomingQtyKecil: number,
    invoice: PurchaseInvoice,
    baseStockForAvg: number
  ) => {
    const ratio = Math.max(1, Number(m.rasioKonversi) || 1);

    // 1. Net price per invItem.unit after item discount (avoid double-applying invItem.disc on subtotal)
    const invItemQty = Math.max(1, Number(invItem?.qty) || 1);
    const itemGrossUnit = Number(invItem?.price) || 0;
    const itemDiscPct = Math.max(0, Math.min(100, Number(invItem?.disc) || 0));
    const priceAfterItemDisc = invItem
      ? Number(invItem.subtotal) > 0
        ? Number(invItem.subtotal) / invItemQty
        : itemGrossUnit * (1 - itemDiscPct / 100)
      : Number(m.hnaBesar) || 0;

    // Apportion any extra global invoice discount across line items proportionally
    const totalItemDiscs = invoice.items.reduce(
      (sum, it) =>
        sum + ((Number(it.qty) || 0) * (Number(it.price) || 0) * (Number(it.disc) || 0)) / 100,
      0
    );
    const subtotalAfterItemDiscs = invoice.items.reduce((sum, it) => {
      const qty = Number(it.qty) || 0;
      const price = Number(it.price) || 0;
      const disc = Math.max(0, Math.min(100, Number(it.disc) || 0));
      const sub = Number(it.subtotal) > 0 ? Number(it.subtotal) : qty * price * (1 - disc / 100);
      return sum + sub;
    }, 0);
    const extraGlobalDisc = Math.max(0, (Number(invoice.totalDiscountAmount) || 0) - totalItemDiscs);
    const globalDiscMultiplier =
      subtotalAfterItemDiscs > 0 && extraGlobalDisc > 0
        ? Math.max(0, (subtotalAfterItemDiscs - extraGlobalDisc) / subtotalAfterItemDiscs)
        : 1;
    const effectiveInvoiceUnitPrice = priceAfterItemDisc * globalDiscMultiplier;

    // 2. Convert invoice unit price to Satuan Besar (HNA Besar before PPN) for any multi-level unit
    const invUnitFactor = invItem ? resolveMedicineUnitFactor(m, invItem.unit) : ratio;
    const invoiceHnaBesar =
      invUnitFactor > 0
        ? (effectiveInvoiceUnitPrice * ratio) / invUnitFactor
        : effectiveInvoiceUnitPrice * ratio;

    // 3. Incoming cost (HPP Besar) includes 11% PPN if invoice uses PPN
    const incomingHppBesar =
      invoice.usePpn !== false ? invoiceHnaBesar * 1.11 : invoiceHnaBesar;

    // 4. Existing HPP Besar consistent with InventoryView (HNA + 11% PPN)
    const oldHnaBesar = Number(m.hnaBesar) || 0;
    const oldHppBesar =
      oldHnaBesar > 0
        ? Math.round(oldHnaBesar * 1.11)
        : Number(m.hpp) > 0
        ? Math.round(Number(m.hpp) * ratio)
        : 0;
    const oldHppKecil = Math.round(oldHppBesar / ratio);

    // 5. Weighted Average HPP (Satuan Besar & Satuan Kecil)
    const safeOldStock = Math.max(0, Number(baseStockForAvg) || 0);
    let weightedHppBesarExact = incomingHppBesar;
    if (safeOldStock > 0 && oldHppBesar > 0 && safeOldStock + incomingQtyKecil > 0) {
      weightedHppBesarExact =
        (safeOldStock * oldHppBesar + incomingQtyKecil * incomingHppBesar) /
        (safeOldStock + incomingQtyKecil);
    } else if (incomingHppBesar <= 0 && oldHppBesar > 0) {
      weightedHppBesarExact = oldHppBesar;
    }

    // Keep HNA Besar, HPP Besar, and HPP Kecil 100% synchronized with InventoryView (HPP = HNA + 11%)
    const newHnaBesar = Math.round(weightedHppBesarExact / 1.11);
    const newHppBesar = Math.round(newHnaBesar * 1.11);
    return computeTierPricesFromHppBesar(m, newHppBesar, newHnaBesar);
  };

  // Shared pricing helper: recalculates HNA Besar, HPP Kecil, and Tier Selling Prices = HPP + %Markup
  const computeTierPricesFromHppBesar = (
    m: Medicine,
    targetHppBesar: number,
    explicitHnaBesar?: number
  ) => {
    const ratio = Math.max(1, Number(m.rasioKonversi) || 1);
    const oldHnaBesar = Number(m.hnaBesar) || 0;
    const oldHppBesar =
      oldHnaBesar > 0
        ? Math.round(oldHnaBesar * 1.11)
        : Number(m.hpp) > 0
        ? Math.round(Number(m.hpp) * ratio)
        : 0;
    const oldHppKecil = Math.round(oldHppBesar / ratio);

    const safeTargetHppBesar = Math.max(0, Math.round(targetHppBesar));
    let newHnaBesar: number;
    if (
      explicitHnaBesar !== undefined &&
      explicitHnaBesar >= 0 &&
      Math.round(explicitHnaBesar * 1.11) === safeTargetHppBesar
    ) {
      newHnaBesar = Math.round(explicitHnaBesar * 100) / 100;
    } else {
      const intHna = Math.round(safeTargetHppBesar / 1.11);
      newHnaBesar =
        Math.round(intHna * 1.11) === safeTargetHppBesar
          ? intHna
          : Math.round((safeTargetHppBesar / 1.11) * 100) / 100;
    }
    const newHppBesar = Math.round(newHnaBesar * 1.11);
    const newHppKecil = Math.round(newHppBesar / ratio);

    // Resolve active markup percentages & compute accurate tier selling prices = newHppKecil * (1 + %markup/100)
    const resolveActiveMarkup = (
      savedMarkup: number | undefined,
      oldPriceKecil: number,
      defaultMarkup: number
    ): number => {
      if (typeof savedMarkup === 'number' && !isNaN(savedMarkup)) {
        if (savedMarkup === 0 && oldHppKecil > 0 && oldPriceKecil > oldHppKecil * 1.02) {
          return Math.round(((oldPriceKecil - oldHppKecil) / oldHppKecil) * 1000) / 10;
        }
        return savedMarkup;
      }
      if (oldHppKecil > 0 && oldPriceKecil > 0) {
        return Math.round(((oldPriceKecil - oldHppKecil) / oldHppKecil) * 1000) / 10;
      }
      return defaultMarkup;
    };

    const rawOldMitra = Number(m.sellPriceMitra) || 0;
    const oldMitraKecil =
      ratio > 1 &&
      oldHppBesar > 0 &&
      rawOldMitra >= oldHppBesar * 0.75 &&
      rawOldMitra > oldHppKecil * (1 + (m.markupMitra ?? 25) / 100) * ratio * 0.6
        ? Math.round(rawOldMitra / ratio)
        : rawOldMitra;

    const activeMarkupReg = resolveActiveMarkup(m.markupReguler, Number(m.sellPrice) || 0, 100);
    const activeMarkupKlinik = resolveActiveMarkup(
      m.markupKlinik,
      Number(m.sellPriceKlinik) || 0,
      100
    );
    const activeMarkupMitra = resolveActiveMarkup(m.markupMitra, oldMitraKecil, 25);

    const newSellPrice = Math.round(newHppKecil * (1 + activeMarkupReg / 100));
    const newSellPriceKlinik = Math.round(newHppKecil * (1 + activeMarkupKlinik / 100));
    const newSellPriceMitra = Math.round(newHppKecil * (1 + activeMarkupMitra / 100));

    return {
      hnaBesar: newHnaBesar,
      hpp: newHppKecil,
      sellPrice: newSellPrice,
      sellPriceKlinik: newSellPriceKlinik,
      sellPriceMitra: newSellPriceMitra,
      markupReguler: activeMarkupReg,
      markupKlinik: activeMarkupKlinik,
      markupMitra: activeMarkupMitra
    };
  };

  // Handler: Add Purchase Invoice (only increments stock when PROCESSED; DRAFT saves temporarily without stock impact)
  const handleAddPurchaseInvoice = (
    invoice: PurchaseInvoice,
    stockIncrements: { medId: string; qty: number }[]
  ) => {
    const isDraft = invoice.processingStatus === 'DRAFT';
    purchaseInvoicesMutationEpochRef.current += 1;
    const nextInvoices = [invoice, ...purchaseInvoicesRef.current.filter((i) => i.id !== invoice.id)];
    setPurchaseInvoices(nextInvoices);
    persistPurchaseInvoicesNow(nextInvoices);

    if (isDraft) {
      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('purchase_invoices', [invoice.id]);
        syncPurchaseInvoiceToSupabase(invoice)
          .then((res) => {
            if (res.success) confirmCloudSync('purchase_invoices', [invoice.id]);
          })
          .catch((err) => console.warn('Supabase purchase invoice draft sync error:', err));
      }
      addAuditLog('Faktur PBF', `Simpan sementara (Draft) faktur pembelian #${invoice.invoiceNo} dari ${invoice.pbfName}`);
      return;
    }

    const applyAddToMedicine = (m: Medicine): { med: Medicine; changed: boolean } => {
      const found = stockIncrements.find((inc) => inc.medId === m.id);
      if (!found) return { med: m, changed: false };
      const invItem = invoice.items.find(
        (it) => it.medicineId === m.id || it.name.toLowerCase() === m.name.toLowerCase()
      );
      const updated = addBatchStock(
        m,
        invItem?.batchNo || m.batchNo,
        invItem?.expDate || m.expDate,
        found.qty
      );
      const pricing = computeMedicinePricingFromPurchase(
        m,
        invItem,
        found.qty,
        invoice,
        m.stock || 0
      );
      return {
        changed: true,
        med: {
          ...m,
          stock: updated.stock,
          hnaBesar: pricing.hnaBesar,
          hpp: pricing.hpp,
          sellPrice: pricing.sellPrice,
          sellPriceKlinik: pricing.sellPriceKlinik,
          sellPriceMitra: pricing.sellPriceMitra,
          markupReguler: pricing.markupReguler,
          markupKlinik: pricing.markupKlinik,
          markupMitra: pricing.markupMitra,
          batchNo: updated.batchNo,
          expDate: updated.expDate,
          batches: updated.batches,
          rack: (invItem?.rack || '').trim() || m.rack
        }
      };
    };

    const prevMedsById = new Map(medicinesRef.current.map((m) => [m.id, m]));
    const currentMedsSnapshot = medicinesRef.current;
    const updatedMedicinesToSync = currentMedsSnapshot
      .map((m) => applyAddToMedicine(m))
      .filter((r) => r.changed)
      .map((r) => r.med);

    // Increment stocks & merge incoming batches/ED from Purchase Invoice & update weighted average HPP/HNA & selling prices
    setMedicines((prev) => {
      const next = prev.map((m) => applyAddToMedicine(m).med);
      medicinesRef.current = next;
      return next;
    });

    const changedPriceMeds = updatedMedicinesToSync.filter((m) =>
      hasMedicinePricingChanged(prevMedsById.get(m.id), m)
    );
    if (changedPriceMeds.length > 0) {
      syncPendingMitraOrdersRef.current?.(
        changedPriceMeds,
        new Set(changedPriceMeds.map((m) => m.id)),
        `Faktur Pembelian #${invoice.invoiceNo}`
      );
    }

    // Add mutations
    const newMutations: StockMutation[] = invoice.items.map((it) => {
      const med = currentMedsSnapshot.find((m) => m.id === it.medicineId);
      const multiplier = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
      const inQtyKecil = it.qty * multiplier;
      const bNo = (it.batchNo || med?.batchNo || '-').trim() || '-';
      const eDate = (it.expDate || med?.expDate || '').trim();
      return {
        id: `MUT-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
        date: invoice.date,
        time: new Date().toLocaleTimeString('id-ID'),
        medicineId: it.medicineId || '',
        medicineName: it.name,
        refNo: invoice.invoiceNo,
        type: 'PEMBELIAN',
        inQty: inQtyKecil,
        outQty: 0,
        balance: (med?.stock || 0) + inQtyKecil,
        ket: `Penerimaan Faktur PBF ${invoice.pbfName}`,
        petugas: invoice.receivedBy || userName,
        branchId: currentBranch.id,
        batchNo: bNo,
        expDate: eDate,
        batchDetails: [{ batchNo: bNo, expDate: eDate, qty: inQtyKecil }]
      };
    });

    setStockMutations((prev) => [...newMutations, ...prev]);
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('purchase_invoices', [invoice.id]);
      syncPurchaseInvoiceToSupabase(invoice)
        .then((res) => {
          if (res.success) confirmCloudSync('purchase_invoices', [invoice.id]);
        })
        .catch((err) => console.warn('Supabase purchase invoice add sync error:', err));
      updatedMedicinesToSync.forEach((med) => {
        syncMedicineWithTracking(med).catch((err) =>
          console.warn('Supabase medicine update after purchase sync error:', err)
        );
      });
      if (newMutations.length > 0) {
        const mutIds = newMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(newMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase purchase stock mutation sync error:', err));
      }
    }
    addAuditLog('Faktur PBF', `Proses faktur pembelian #${invoice.invoiceNo} dari ${invoice.pbfName} (Stok ditambahkan)`);
  };

  // Handler: Update Purchase Invoice (DRAFT editable by staff; PROCESSED/Lunas editable exclusively by APJ/Owner with full stock/batch/mutation/AP reconciliation)
  const handleUpdatePurchaseInvoice = (
    updated: PurchaseInvoice,
    stockIncrements: { medId: string; qty: number }[] = [],
    options?: { isApjCorrection?: boolean; correctionReason?: string }
  ) => {
    const existing = purchaseInvoicesRef.current.find((i) => i.id === updated.id);
    const isSuperAdminAction = isOwnerAdminRole(activeRole);
    const isProcessedExisting = Boolean(existing && existing.processingStatus !== 'DRAFT');

    if (isProcessedExisting || (existing && existing.status === 'Lunas')) {
      if (!isSuperAdminAction) {
        alert('Faktur yang sudah diproses atau berstatus Lunas hanya dapat dikoreksi oleh akun APJ / Owner!');
        return;
      }

      // APJ / Owner Processed Purchase Invoice Correction Mode (FEFO batch-aware delta reconciliation)
      const correctionReason =
        (options?.correctionReason || '').trim() ||
        'Koreksi salah pilih obat / data faktur pembelian oleh APJ/Owner';

      const prevMedsByIdForCorr = new Map(medicinesRef.current.map((m) => [m.id, m]));
      const corrResult = reconcileProcessedPurchaseInvoiceCorrection({
        existing: existing!,
        updated,
        currentMedicines: medicinesRef.current,
        computePricing: (baseMed, invItem, addedBaseQty, inv, prevStock) =>
          computeMedicinePricingFromPurchase(baseMed, invItem, addedBaseQty, inv, prevStock),
        reason: correctionReason,
        petugas: userName || 'APJ / Owner',
        branchId: currentBranch.id
      });

      if (corrResult.modifiedMedicines.length > 0) {
        medicinesRef.current = corrResult.nextMedicines;
        setMedicines(corrResult.nextMedicines);
      }

      const changedPriceMedsOnCorr = corrResult.modifiedMedicines.filter((m) =>
        hasMedicinePricingChanged(prevMedsByIdForCorr.get(m.id), m)
      );
      if (changedPriceMedsOnCorr.length > 0) {
        syncPendingMitraOrdersRef.current?.(
          changedPriceMedsOnCorr,
          new Set(changedPriceMedsOnCorr.map((m) => m.id)),
          `Koreksi APJ Faktur Pembelian #${corrResult.updatedInvoice.invoiceNo}`
        );
      }

      purchaseInvoicesMutationEpochRef.current += 1;
      const nextInvoices = purchaseInvoicesRef.current.map((i) =>
        i.id === corrResult.updatedInvoice.id ? corrResult.updatedInvoice : i
      );
      setPurchaseInvoices(nextInvoices);
      persistPurchaseInvoicesNow(nextInvoices);

      if (corrResult.newMutations.length > 0) {
        setStockMutations((prev) => {
          const next = [...corrResult.newMutations, ...prev];
          persistStockMutationsNow(next);
          return next;
        });
      }

      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('purchase_invoices', [corrResult.updatedInvoice.id]);
        syncPurchaseInvoiceToSupabase(corrResult.updatedInvoice)
          .then((res) => {
            if (res.success) confirmCloudSync('purchase_invoices', [corrResult.updatedInvoice.id]);
          })
          .catch((err) => console.warn('Supabase purchase invoice APJ correction sync error:', err));

        corrResult.modifiedMedicines.forEach((med) => {
          syncMedicineWithTracking(med).catch((err) =>
            console.warn('Supabase medicine sync after purchase APJ correction error:', err)
          );
        });

        if (corrResult.newMutations.length > 0) {
          const mutIds = corrResult.newMutations.map((m) => m.id).filter(Boolean);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(corrResult.newMutations)
            .then((res) => {
              if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
              if (res.needsBatchColumnMigration !== undefined) {
                setStockMutationsNeedsBatchMigration(Boolean(res.needsBatchColumnMigration));
              }
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase purchase APJ correction mutation sync error:', err));
        }
      }

      const deltaText = corrResult.stockChanges
        .map((s) => `${s.medicineName} (${s.deltaBaseQty > 0 ? `+${s.deltaBaseQty}` : s.deltaBaseQty} ${s.unitLabel})`)
        .join(', ');
      addAuditLog(
        'Koreksi APJ Pembelian',
        `Koreksi faktur PBF #${corrResult.updatedInvoice.invoiceNo} (${corrResult.updatedInvoice.pbfName}): ${correctionReason}. Penyesuaian stok: ${deltaText || 'harga/metadata diperbarui'}. Tagihan: Rp ${existing!.totalTagihan.toLocaleString('id-ID')} -> Rp ${corrResult.updatedInvoice.totalTagihan.toLocaleString('id-ID')}.`
      );
      return;
    }

    const isSavingAsDraft = updated.processingStatus === 'DRAFT';

    if (isSavingAsDraft) {
      purchaseInvoicesMutationEpochRef.current += 1;
      const nextInvoices = purchaseInvoicesRef.current.map((i) => (i.id === updated.id ? updated : i));
      setPurchaseInvoices(nextInvoices);
      persistPurchaseInvoicesNow(nextInvoices);

      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('purchase_invoices', [updated.id]);
        syncPurchaseInvoiceToSupabase(updated)
          .then((res) => {
            if (res.success) confirmCloudSync('purchase_invoices', [updated.id]);
          })
          .catch((err) => console.warn('Supabase purchase invoice draft update sync error:', err));
      }
      addAuditLog('Faktur PBF', `Update draft faktur pembelian #${updated.invoiceNo} (${updated.pbfName})`);
      return;
    }

    const applyUpdateToMedicine = (m: Medicine): { med: Medicine; changed: boolean } => {
      let baseMed = m;
      let changed = false;

      const wasPreviouslyProcessed = existing && existing.processingStatus !== 'DRAFT';
      if (wasPreviouslyProcessed) {
        const oldItem = existing.items.find(
          (it) =>
            it.medicineId === m.id || it.name.toLowerCase().trim() === m.name.toLowerCase().trim()
        );
        if (oldItem) {
          const multiplier = resolveMedicineUnitFactor(m, oldItem.unit);
          const qtyToRemove = oldItem.qty * multiplier;
          baseMed = {
            ...m,
            stock: Math.max(0, m.stock - qtyToRemove)
          };
          changed = true;
        }
      }

      const found = stockIncrements.find((inc) => inc.medId === m.id);
      if (found) {
        const invItem = updated.items.find(
          (it) =>
            it.medicineId === m.id || it.name.toLowerCase().trim() === m.name.toLowerCase().trim()
        );
        const updatedBatch = addBatchStock(
          baseMed,
          invItem?.batchNo || baseMed.batchNo,
          invItem?.expDate || baseMed.expDate,
          found.qty
        );

        const pricing = computeMedicinePricingFromPurchase(
          baseMed,
          invItem,
          found.qty,
          updated,
          baseMed.stock || 0
        );

        return {
          changed: true,
          med: {
            ...baseMed,
            stock: updatedBatch.stock,
            hnaBesar: pricing.hnaBesar,
            hpp: pricing.hpp,
            sellPrice: pricing.sellPrice,
            sellPriceKlinik: pricing.sellPriceKlinik,
            sellPriceMitra: pricing.sellPriceMitra,
            markupReguler: pricing.markupReguler,
            markupKlinik: pricing.markupKlinik,
            markupMitra: pricing.markupMitra,
            batchNo: updatedBatch.batchNo,
            expDate: updatedBatch.expDate,
            batches: updatedBatch.batches,
            rack: (invItem?.rack || '').trim() || baseMed.rack
          }
        };
      }

      return { med: baseMed, changed };
    };

    const prevMedsByIdForUpdate = new Map(medicinesRef.current.map((m) => [m.id, m]));
    const currentMedsForUpdate = medicinesRef.current;
    const updatedMedicinesToSync = currentMedsForUpdate
      .map((m) => applyUpdateToMedicine(m))
      .filter((r) => r.changed)
      .map((r) => r.med);

    setMedicines((prev) => {
      const next = prev.map((m) => applyUpdateToMedicine(m).med);
      medicinesRef.current = next;
      return next;
    });

    const changedPriceMedsOnUpdate = updatedMedicinesToSync.filter((m) =>
      hasMedicinePricingChanged(prevMedsByIdForUpdate.get(m.id), m)
    );
    if (changedPriceMedsOnUpdate.length > 0) {
      syncPendingMitraOrdersRef.current?.(
        changedPriceMedsOnUpdate,
        new Set(changedPriceMedsOnUpdate.map((m) => m.id)),
        `Proses Faktur Pembelian #${updated.invoiceNo}`
      );
    }

    purchaseInvoicesMutationEpochRef.current += 1;
    const nextInvoices = purchaseInvoicesRef.current.map((i) => (i.id === updated.id ? updated : i));
    setPurchaseInvoices(nextInvoices);
    persistPurchaseInvoicesNow(nextInvoices);

    // Record stock delta mutations when purchase invoice is processed
    const editMutations: StockMutation[] = [];
    const affectedMedIds = new Set<string>();
    const wasDraftBeforeUpdate = existing?.processingStatus === 'DRAFT';
    if (!wasDraftBeforeUpdate) {
      (existing?.items || []).forEach((it) => {
        if (it.medicineId) affectedMedIds.add(it.medicineId);
      });
    }
    updated.items.forEach((it) => {
      if (it.medicineId) affectedMedIds.add(it.medicineId);
    });

    affectedMedIds.forEach((medId) => {
      const med = currentMedsForUpdate.find((m) => m.id === medId);
      if (!med) return;
      const oldQty = wasDraftBeforeUpdate
        ? 0
        : (existing?.items || [])
            .filter((it) => it.medicineId === medId)
            .reduce((s, it) => s + (Number(it.qty) || 0) * resolveMedicineUnitFactor(med, it.unit), 0);
      const newItemsForMed = updated.items.filter((it) => it.medicineId === medId);
      const newQty = newItemsForMed.reduce(
        (s, it) => s + (Number(it.qty) || 0) * resolveMedicineUnitFactor(med, it.unit),
        0
      );
      const delta = newQty - oldQty;
      if (delta === 0) return;

      const updatedMedSnapshot = updatedMedicinesToSync.find((u) => u.id === medId);
      const primaryNewItem = newItemsForMed[0];
      const bNo = (primaryNewItem?.batchNo || updatedMedSnapshot?.batchNo || med.batchNo || '-').trim() || '-';
      const eDate = (primaryNewItem?.expDate || updatedMedSnapshot?.expDate || med.expDate || '').trim();
      const nextBal = updatedMedSnapshot?.stock ?? Math.max(0, (Number(med.stock) || 0) + delta);

      editMutations.push({
        id: `MUT-EDIT-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
        date: updated.date,
        time: new Date().toLocaleTimeString('id-ID'),
        medicineId: med.id,
        medicineName: primaryNewItem?.name || med.name,
        refNo: updated.invoiceNo,
        type: delta > 0 ? 'PEMBELIAN' : 'PENYESUAIAN',
        inQty: delta > 0 ? delta : 0,
        outQty: delta < 0 ? Math.abs(delta) : 0,
        balance: nextBal,
        ket: wasDraftBeforeUpdate
          ? `Proses Faktur PBF #${updated.invoiceNo} (${updated.pbfName})`
          : `Perubahan Faktur PBF #${updated.invoiceNo} (${updated.pbfName})`,
        petugas: updated.receivedBy || userName,
        branchId: currentBranch.id,
        batchNo: bNo,
        expDate: eDate,
        batchDetails: [{ batchNo: bNo, expDate: eDate, qty: Math.abs(delta) }]
      });
    });

    if (editMutations.length > 0) {
      setStockMutations((prev) => [...editMutations, ...prev]);
    }

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('purchase_invoices', [updated.id]);
      syncPurchaseInvoiceToSupabase(updated)
        .then((res) => {
          if (res.success) confirmCloudSync('purchase_invoices', [updated.id]);
        })
        .catch((err) => console.warn('Supabase purchase invoice update sync error:', err));
      updatedMedicinesToSync.forEach((med) => {
        syncMedicineWithTracking(med).catch((err) =>
          console.warn('Supabase medicine update after invoice edit error:', err)
        );
      });
      if (editMutations.length > 0) {
        const mutIds = editMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        seedStockMutationsToSupabase(editMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
            if (res.needsBatchColumnMigration !== undefined) {
              setStockMutationsNeedsBatchMigration(Boolean(res.needsBatchColumnMigration));
            }
            if (res.success) confirmCloudSync('stock_mutations', mutIds);
          })
          .catch((err) => console.warn('Supabase purchase invoice edit stock mutation sync error:', err));
      }
    }
    addAuditLog('Faktur PBF', `Update faktur pembelian #${updated.invoiceNo} (${updated.pbfName}) - Stok, HPP & Harga Jual diperbarui`);
  };

  // Handler: Delete Purchase Invoice (FEFO batch-aware stock reduction across all lines + Kartu Stok sync)
  const handleDeletePurchaseInvoice = (id: string) => {
    const inv = purchaseInvoicesRef.current.find((i) => i.id === id);
    if (!inv) return;
    if (inv.status === 'Lunas') {
      alert('Faktur dengan status Lunas tidak dapat dihapus!');
      return;
    }
    const isDraft = inv.processingStatus === 'DRAFT';
    if (confirm(`Apakah Anda yakin menghapus ${isDraft ? 'draft faktur' : 'data ini'} (No. Faktur: ${inv.invoiceNo})?`)) {
      purchaseInvoicesMutationEpochRef.current += 1;
      const nextInvoices = purchaseInvoicesRef.current.filter((i) => i.id !== id);
      setPurchaseInvoices(nextInvoices);
      persistPurchaseInvoicesNow(nextInvoices);

      if (isDraft) {
        markIdsDeleted('purchase_invoices', [id]);
        if (!isDemoActive && !isDemoMode()) {
          deletePurchaseInvoiceFromSupabase(id)
            .then((res) => {
              if (res.success) confirmCloudDeletes('purchase_invoices', [id]);
            })
            .catch((err) => console.warn('Supabase purchase invoice draft delete sync error:', err));
        } else {
          confirmCloudDeletes('purchase_invoices', [id]);
        }
        addAuditLog('Faktur PBF', `Hapus draft faktur pembelian #${inv.invoiceNo}`);
        alert(`Draft faktur pembelian #${inv.invoiceNo} berhasil dihapus.`);
        return;
      }

      // Reduce stock & FEFO batches sequentially for EVERY item line in the deleted invoice
      const workingMeds: Medicine[] = medicinesRef.current.map((m) => ({
        ...m,
        batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
      }));
      const medIdxById = new Map<string, number>();
      const medIdxByName = new Map<string, number>();
      workingMeds.forEach((m, idx) => {
        medIdxById.set(m.id, idx);
        if (m.name) medIdxByName.set(m.name.trim().toLowerCase(), idx);
      });

      const modifiedMedIds = new Set<string>();
      const deleteMutations: StockMutation[] = [];
      const todayStr = new Date().toISOString().split('T')[0];
      const nowClock = new Date().toLocaleTimeString('id-ID');

      (inv.items || []).forEach((it) => {
        let mIdx = it.medicineId ? medIdxById.get(it.medicineId) : undefined;
        if (mIdx === undefined && it.name) {
          mIdx = medIdxByName.get(it.name.trim().toLowerCase());
        }
        const med = mIdx !== undefined ? workingMeds[mIdx] : undefined;
        const multiplier = med ? resolveMedicineUnitFactor(med, it.unit) : 1;
        const qtyToRemove = Math.max(0, Math.round((Number(it.qty) || 0) * multiplier));
        const bNo = (it.batchNo || med?.batchNo || '-').trim() || '-';
        const eDate = (it.expDate || med?.expDate || '').trim();

        let nextBalance = Math.max(0, (med?.stock || 0) - qtyToRemove);
        let batchDetails = [{ batchNo: bNo, expDate: eDate, qty: qtyToRemove }];

        if (med && mIdx !== undefined && qtyToRemove > 0) {
          const allocated = allocateBatchesFEFO(med, qtyToRemove, bNo, eDate, false);
          workingMeds[mIdx] = {
            ...med,
            stock: allocated.stock,
            batchNo: allocated.batchNo,
            expDate: allocated.expDate,
            batches: allocated.batches
          };
          modifiedMedIds.add(med.id);
          nextBalance = allocated.stock;
          if (allocated.allocations.length > 0) {
            batchDetails = allocated.allocations;
          }
        }

        if (qtyToRemove > 0) {
          deleteMutations.push({
            id: `MUT-DEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            date: todayStr,
            time: nowClock,
            medicineId: med?.id || it.medicineId || '',
            medicineName: med?.name || it.name,
            refNo: inv.invoiceNo,
            type: 'BATAL_BELI',
            inQty: 0,
            outQty: qtyToRemove,
            balance: nextBalance,
            ket: `Pembatalan / Penghapusan Faktur PBF #${inv.invoiceNo} (${inv.pbfName})`,
            petugas: userName,
            branchId: currentBranch.id,
            hpp: med?.hpp,
            batchNo: bNo,
            expDate: eDate,
            batchDetails
          });
        }
      });

      const updatedMedicinesToSync = workingMeds.filter((m) => modifiedMedIds.has(m.id));
      if (updatedMedicinesToSync.length > 0) {
        medicinesRef.current = workingMeds;
        setMedicines(workingMeds);
      }

      if (deleteMutations.length > 0) {
        setStockMutations((prev) => [...deleteMutations, ...prev]);
      }

      markIdsDeleted('purchase_invoices', [id]);
      if (!isDemoActive && !isDemoMode()) {
        deletePurchaseInvoiceFromSupabase(id)
          .then((res) => {
            if (res.success) confirmCloudDeletes('purchase_invoices', [id]);
          })
          .catch((err) => console.warn('Supabase purchase invoice delete sync error:', err));
        updatedMedicinesToSync.forEach((med) => {
          syncMedicineWithTracking(med).catch((err) =>
            console.warn('Supabase medicine stock revert after invoice delete error:', err)
          );
        });
        if (deleteMutations.length > 0) {
          const mutIds = deleteMutations.map((m) => m.id).filter(Boolean);
          markIdsPendingSync('stock_mutations', mutIds);
          seedStockMutationsToSupabase(deleteMutations)
            .then((res) => {
              if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
              if (res.success) confirmCloudSync('stock_mutations', mutIds);
            })
            .catch((err) => console.warn('Supabase delete purchase stock mutation sync error:', err));
        }
      } else {
        confirmCloudDeletes('purchase_invoices', [id]);
      }
      addAuditLog(
        'Faktur PBF',
        `Hapus faktur pembelian #${inv.invoiceNo} (Stok & batch ${updatedMedicinesToSync.length} obat dikurangi otomatis)`
      );
      alert(`Faktur pembelian #${inv.invoiceNo} berhasil dihapus dan stok obat terkait (${updatedMedicinesToSync.length} produk) telah dikurangi otomatis.`);
    }
  };

  // Handler: Process Return Purchase
  const handleProcessReturn = (
    invoiceId: string,
    returnedItems: { medicineId: string; name?: string; qty: number; unit: string; batchNo?: string; expDate?: string; price?: number; subtotal?: number; reason?: string }[]
  ) => {
    const inv = purchaseInvoices.find((i) => i.id === invoiceId);
    if (!inv) return;
    if (inv.processingStatus === 'DRAFT') {
      alert('Faktur draft yang belum diproses stoknya tidak dapat diretur.');
      return;
    }

    // Reduce stock in medicines
    setMedicines((prev) =>
      prev.map((m) => {
        const found = returnedItems.find((r) => r.medicineId === m.id);
        if (found) {
          const multiplier = resolveMedicineUnitFactor(m, found.unit);
          return {
            ...m,
            stock: Math.max(0, m.stock - found.qty * multiplier)
          };
        }
        return m;
      })
    );

    // Record stock mutations
    const newMutations: StockMutation[] = returnedItems.map((rit) => {
      const med = medicines.find((m) => m.id === rit.medicineId);
      const currentStock = med?.stock || 0;
      const multiplier = med ? resolveMedicineUnitFactor(med, rit.unit) : 1;
      const dedQty = rit.qty * multiplier;
      const bNo = (rit.batchNo || med?.batchNo || '-').trim() || '-';
      const eDate = (rit.expDate || med?.expDate || '').trim();

      return {
        id: `MUT-RET-${Date.now()}-${Math.random().toString().slice(2, 6)}`,
        date: new Date().toISOString().split('T')[0],
        time: new Date().toLocaleTimeString('id-ID'),
        medicineId: rit.medicineId,
        medicineName: rit.name || med?.name || 'Obat',
        refNo: `RET-${inv.invoiceNo}`,
        type: 'RETUR PEMBELIAN',
        inQty: 0,
        outQty: dedQty,
        balance: Math.max(0, currentStock - dedQty),
        ket: `Retur ke PBF ${inv.pbfName}${rit.reason ? ' - Alasan: ' + rit.reason : ''}`,
        petugas: userName,
        branchId: currentBranch.id,
        batchNo: bNo,
        expDate: eDate,
        batchDetails: [{ batchNo: bNo, expDate: eDate, qty: dedQty }]
      };
    });

    setStockMutations((prev) => [...newMutations, ...prev]);
    if (!isDemoActive && !isDemoMode() && newMutations.length > 0) {
      const mutIds = newMutations.map((m) => m.id).filter(Boolean);
      markIdsPendingSync('stock_mutations', mutIds);
      seedStockMutationsToSupabase(newMutations)
        .then((res) => {
          if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('stock_mutations', mutIds);
        })
        .catch((err) => console.warn('Supabase purchase return stock mutation sync error:', err));
    }

    // Create PurchaseReturnRecord
    const detailedItems = returnedItems.map((rit) => {
      const med = medicines.find((m) => m.id === rit.medicineId);
      const price = rit.price || med?.hpp || 0;
      return {
        medicineId: rit.medicineId,
        name: rit.name || med?.name || 'Obat',
        qty: rit.qty,
        unit: rit.unit,
        batchNo: rit.batchNo || med?.batchNo || '-',
        expDate: rit.expDate || med?.expDate || '2028-12-31',
        price,
        subtotal: (rit as any).subtotal || (rit.qty * price),
        reason: rit.reason || (rit as any).alasan || '',
        alasan: rit.reason || (rit as any).alasan || ''
      };
    });

    const nowIso = new Date().toISOString();
    const totalVal = detailedItems.reduce((acc, it) => acc + it.subtotal, 0);
    const newReturnRecord: PurchaseReturnRecord = {
      id: `RET-${Date.now().toString().slice(-6)}`,
      invoiceId: inv.id,
      invoiceNo: inv.invoiceNo,
      pbfName: inv.pbfName,
      date: nowIso.split('T')[0],
      time: new Date().toLocaleTimeString('id-ID'),
      salesman: inv.salesman,
      items: detailedItems,
      totalReturValue: totalVal,
      petugas: userName,
      branchId: currentBranch.id,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    purchaseReturnsMutationEpochRef.current += 1;
    setPurchaseReturns((prev) => {
      const next = [newReturnRecord, ...prev];
      persistPurchaseReturnsNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('purchase_returns', [newReturnRecord.id]);
      syncPurchaseReturnToSupabase(newReturnRecord)
        .then((res) => {
          if (res.needsTableSetup) setPurchaseReturnsNeedsTableSetup(true);
          if (res.success) {
            setPurchaseReturnsNeedsTableSetup(false);
            confirmCloudSync('purchase_returns', [newReturnRecord.id]);
          }
        })
        .catch((err) => console.warn('Supabase purchase return sync error:', err));
    }
    addAuditLog('Retur PBF', `Proses retur faktur #${inv.invoiceNo} ke ${inv.pbfName} sebanyak ${returnedItems.length} item obat.`);
  };

  const handleDeletePurchaseReturn = (id: string) => {
    purchaseReturnsMutationEpochRef.current += 1;
    markIdsDeleted('purchase_returns', [id]);
    setPurchaseReturns((prev) => {
      const next = prev.filter((r) => r.id !== id);
      persistPurchaseReturnsNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      deletePurchaseReturnsFromSupabase([id])
        .then((res) => {
          if (res.needsTableSetup) setPurchaseReturnsNeedsTableSetup(true);
          if (res.success) confirmCloudDeletes('purchase_returns', [id]);
        })
        .catch((err) => console.warn('Supabase delete purchase return error:', err));
    }
    addAuditLog('Retur PBF', `Hapus arsip riwayat retur #${id}`);
  };

  // Handler: Pemusnahan produk ED / mendekati ED dari Submenu Kelola Produk (Terintegrasi 2-Arah Supabase)
  const handleProcessExpiryDisposal = async (payload: {
    baNumber: string;
    method: string;
    witness: string;
    reason: string;
    disposalLocation?: string;
    witness1Name?: string;
    witness1Nip?: string;
    witness1Role?: string;
    witness2Name?: string;
    witness2Nip?: string;
    witness2Role?: string;
    items: {
      medicineId: string;
      name: string;
      batchId?: string;
      batchNo: string;
      expDate: string;
      qty: number;
      unit: string;
      hpp: number;
      subtotal: number;
    }[];
  }): Promise<{
    success: boolean;
    record: ProductDisposalRecord;
    medicineSyncOk: boolean;
    stockCardSyncOk: boolean;
    disposalSyncOk: boolean;
    needsDisposalTableSetup?: boolean;
    error?: string;
  }> => {
    const now = new Date();
    const nowIso = now.toISOString();
    const today = nowIso.split('T')[0];
    const nowTime = now.toLocaleTimeString('id-ID');
    const baseMedicines = medicinesRef.current.length > 0 ? medicinesRef.current : medicines;
    const workingMedMap = new Map<string, Medicine>();
    baseMedicines.forEach((m) => {
      workingMedMap.set(m.id, {
        ...m,
        batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
      });
    });

    const newMutations: StockMutation[] = [];
    const touchedMedIds = new Set<string>();
    const recordedItems: typeof payload.items = [];

    payload.items.forEach((it) => {
      const qtyOut = Math.max(0, Math.round(Number(it.qty) || 0));
      if (qtyOut <= 0) return;
      const med = workingMedMap.get(it.medicineId);
      let nextBalance = 0;
      let actualDeducted = qtyOut;
      let mutationBatchDetails = [{ batchNo: it.batchNo || '-', expDate: it.expDate || '', qty: qtyOut }];

      if (med) {
        const result = deductMedicineStockByBatch(med, qtyOut, {
          batchId: it.batchId,
          batchNo: it.batchNo,
          expDate: it.expDate
        });
        nextBalance = result.stock;
        actualDeducted = result.deductedQty;
        if (result.allocations.length > 0) {
          mutationBatchDetails = result.allocations;
        }
        workingMedMap.set(med.id, {
          ...med,
          stock: result.stock,
          batchNo: result.batchNo,
          expDate: result.expDate,
          batches: result.batches
        });
        touchedMedIds.add(med.id);
      }

      const effectiveQty = actualDeducted > 0 ? actualDeducted : qtyOut;
      const unitHpp = Math.max(0, Number(it.hpp) || Number(med?.hpp) || 0);
      const lineLossHpp = computeDisposalItemSubtotal({
        qty: effectiveQty,
        hpp: unitHpp,
        subtotal: effectiveQty === qtyOut ? it.subtotal : effectiveQty * unitHpp
      });

      recordedItems.push({
        ...it,
        qty: effectiveQty,
        hpp: unitHpp,
        subtotal: lineLossHpp
      });

      newMutations.push({
        id: `MUT-MUSNAH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: today,
        time: nowTime,
        medicineId: it.medicineId,
        medicineName: it.name,
        refNo: payload.baNumber,
        type: 'PEMUSNAHAN',
        inQty: 0,
        outQty: effectiveQty,
        balance: nextBalance,
        ket: `Pemusnahan (${payload.method}) · Saksi: ${payload.witness}${payload.reason ? ` · ${payload.reason}` : ''}`,
        petugas: userName,
        branchId: currentBranch.id,
        hpp: lineLossHpp,
        batchNo: it.batchNo || '-',
        expDate: it.expDate || '',
        batchDetails: mutationBatchDetails
      });
    });

    let medicineSyncOk = true;
    const syncErrors: string[] = [];

    if (touchedMedIds.size > 0) {
      const nextMedicines = baseMedicines.map((m) => workingMedMap.get(m.id) || m);
      medicinesRef.current = nextMedicines;
      setMedicines(nextMedicines);
      try {
        demoSetItem('latisha_medicines', JSON.stringify(nextMedicines));
      } catch {}

      if (!isDemoActive && !isDemoMode()) {
        const medResults = await Promise.all(
          Array.from(touchedMedIds).map((medId) => {
            const updated = workingMedMap.get(medId);
            if (!updated) return Promise.resolve({ success: true as boolean, error: undefined as string | undefined });
            return updateMedicineWithTracking(updated).catch((err) => ({
              success: false,
              error: err?.message || String(err)
            }));
          })
        );
        const failedMed = medResults.find((r) => !r.success);
        if (failedMed) {
          medicineSyncOk = false;
          if (failedMed.error) syncErrors.push(`Master Obat: ${failedMed.error}`);
        }
      }
    }

    let stockCardSyncOk = true;
    if (newMutations.length > 0) {
      setStockMutations((prev) => [...newMutations, ...prev]);
      if (!isDemoActive && !isDemoMode()) {
        const mutIds = newMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        const mutRes = await seedStockMutationsToSupabase(newMutations).catch((err) => ({
          success: false,
          count: 0,
          needsTableSetup: false,
          error: err?.message || String(err)
        }));
        if (mutRes.needsTableSetup) setStockMutationsNeedsTableSetup(true);
        if (mutRes.success) {
          confirmCloudSync('stock_mutations', mutIds);
        } else {
          stockCardSyncOk = false;
          if (mutRes.error) syncErrors.push(`Kartu Stok: ${mutRes.error}`);
        }
      }
    }

    const pharmProfile = getSavedPharmacyProfile();
    const apjProf = getSavedAPJProfile();
    const fullPharmAddr = formatPharmacyAddress(pharmProfile);
    const disposalId = isDemoActive || isDemoMode()
      ? `DIS-DEMO-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
      : `DIS-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

    const historyEntry: ProductDisposalRecord = {
      id: disposalId,
      baNumber: payload.baNumber,
      date: today,
      time: nowTime,
      method: payload.method,
      witness: payload.witness,
      reason: payload.reason,
      petugas: userName,
      branchId: currentBranch.id,
      disposalLocation:
        payload.disposalLocation ||
        `${pharmProfile.name}${fullPharmAddr ? `, ${fullPharmAddr}` : ''}`,
      witness1Name: payload.witness1Name,
      witness1Nip: payload.witness1Nip,
      witness1Role: payload.witness1Role,
      witness2Name: payload.witness2Name,
      witness2Nip: payload.witness2Nip,
      witness2Role: payload.witness2Role,
      apjName: apjProf.name,
      apjSipa: apjProf.sipa,
      pharmacyName: pharmProfile.name,
      pharmacyAddress: fullPharmAddr,
      pharmacyCity: pharmProfile.city || currentBranch.name,
      totalItems: recordedItems.length,
      totalQty: recordedItems.reduce((s, it) => s + Math.round(Number(it.qty) || 0), 0),
      totalValue: recordedItems.reduce((s, it) => s + computeDisposalItemSubtotal(it), 0),
      items: recordedItems,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    unmarkDisposalBaDeleted(payload.baNumber);
    disposalRecordsMutationEpochRef.current += 1;
    setDisposalRecords((prev) => {
      const next = [historyEntry, ...prev];
      persistDisposalRecordsNow(next);
      return next;
    });

    let disposalSyncOk = true;
    let needsDisposalTableSetup = false;
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('disposal_records', [historyEntry.id]);
      const disRes = await syncDisposalRecordToSupabase(historyEntry).catch((err) => ({
        success: false,
        needsTableSetup: false,
        error: err?.message || String(err)
      }));
      if (disRes.needsTableSetup) {
        needsDisposalTableSetup = true;
        setDisposalRecordsNeedsTableSetup(true);
      }
      if (disRes.success) {
        setDisposalRecordsNeedsTableSetup(false);
        confirmCloudSync('disposal_records', [historyEntry.id]);
      } else {
        disposalSyncOk = false;
        if (disRes.error) syncErrors.push(`Pemusnahan: ${disRes.error}`);
      }
    }

    addAuditLog(
      'Kelola Produk (Pemusnahan)',
      `Proses pemusnahan ${payload.baNumber} (${historyEntry.totalItems} item / ${historyEntry.totalQty} unit, beban kerugian HPP: Rp ${historyEntry.totalValue.toLocaleString('id-ID')}, metode: ${payload.method})`
    );

    return {
      success: true,
      record: historyEntry,
      medicineSyncOk,
      stockCardSyncOk,
      disposalSyncOk,
      needsDisposalTableSetup,
      error: syncErrors.length > 0 ? syncErrors.join(' | ') : undefined
    };
  };

  const handleUpdateDisposalRecord = async (
    updatedRecord: ProductDisposalRecord
  ): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
    const stamped: ProductDisposalRecord = {
      ...updatedRecord,
      updatedAt: new Date().toISOString()
    };
    disposalRecordsMutationEpochRef.current += 1;
    setDisposalRecords((prev) => {
      const next = prev.map((r) => (r.id === stamped.id ? stamped : r));
      persistDisposalRecordsNow(next);
      return next;
    });
    if (isDemoActive || isDemoMode()) {
      return { success: true };
    }
    markIdsPendingSync('disposal_records', [stamped.id]);
    const res = await syncDisposalRecordToSupabase(stamped).catch((err) => ({
      success: false,
      needsTableSetup: false,
      error: err?.message || String(err)
    }));
    if (res.needsTableSetup) setDisposalRecordsNeedsTableSetup(true);
    if (res.success) {
      setDisposalRecordsNeedsTableSetup(false);
      confirmCloudSync('disposal_records', [stamped.id]);
    }
    return res;
  };

  const handleDeleteDisposalRecord = async (
    id: string
  ): Promise<{ success: boolean; needsTableSetup?: boolean; error?: string }> => {
    const targetRecord = disposalRecordsRef.current.find((r) => r.id === id);
    if (targetRecord?.baNumber) {
      markDisposalBaDeleted(targetRecord.baNumber);
    }
    disposalRecordsMutationEpochRef.current += 1;
    markIdsDeleted('disposal_records', [id]);
    setDisposalRecords((prev) => {
      const next = prev.filter((r) => r.id !== id);
      persistDisposalRecordsNow(next);
      return next;
    });
    addAuditLog(
      'Kelola Produk (Pemusnahan)',
      `Hapus arsip riwayat pemusnahan ${targetRecord?.baNumber || `#${id}`}`
    );
    if (isDemoActive || isDemoMode()) {
      return { success: true };
    }
    const res = await deleteDisposalHistoryFromSupabase([id]).catch((err) => ({
      success: false,
      needsTableSetup: false,
      error: err?.message || String(err)
    }));
    if (res.needsTableSetup) setDisposalRecordsNeedsTableSetup(true);
    if (res.success) {
      confirmCloudDeletes('disposal_records', [id]);
    }
    return res;
  };

  // Handler: Retur produk ED / mendekati ED ke PBF dari Submenu Kelola Produk (Terintegrasi 2-Arah Supabase)
  const handleProcessExpiryReturn = async (payload: {
    pbfName: string;
    invoiceNo: string;
    reason: string;
    items: {
      medicineId: string;
      name: string;
      batchId?: string;
      batchNo: string;
      expDate: string;
      qty: number;
      unit: string;
      price: number;
      subtotal: number;
    }[];
  }): Promise<{
    success: boolean;
    record: PurchaseReturnRecord;
    medicineSyncOk: boolean;
    stockCardSyncOk: boolean;
    returnSyncOk: boolean;
    needsReturnTableSetup?: boolean;
    error?: string;
  }> => {
    const now = new Date();
    const nowIso = now.toISOString();
    const today = nowIso.split('T')[0];
    const nowTime = now.toLocaleTimeString('id-ID');
    const retId = isDemoActive || isDemoMode()
      ? `RET-DEMO-ED-${Date.now().toString(36).toUpperCase()}`
      : `RET-ED-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const refInvNo = payload.invoiceNo || retId;

    const baseMedicines = medicinesRef.current.length > 0 ? medicinesRef.current : medicines;
    const workingMedMap = new Map<string, Medicine>();
    baseMedicines.forEach((m) => {
      workingMedMap.set(m.id, {
        ...m,
        batches: m.batches ? m.batches.map((b) => ({ ...b })) : undefined
      });
    });

    const newMutations: StockMutation[] = [];
    const touchedMedIds = new Set<string>();

    payload.items.forEach((it) => {
      const qtyOut = Math.max(0, Math.round(Number(it.qty) || 0));
      if (qtyOut <= 0) return;
      const med = workingMedMap.get(it.medicineId);
      let nextBalance = 0;
      let actualDeducted = qtyOut;
      let mutationBatchDetails = [{ batchNo: it.batchNo || '-', expDate: it.expDate || '', qty: qtyOut }];

      if (med) {
        const result = deductMedicineStockByBatch(med, qtyOut, {
          batchId: it.batchId,
          batchNo: it.batchNo,
          expDate: it.expDate
        });
        nextBalance = result.stock;
        actualDeducted = result.deductedQty;
        if (result.allocations.length > 0) {
          mutationBatchDetails = result.allocations;
        }
        workingMedMap.set(med.id, {
          ...med,
          stock: result.stock,
          batchNo: result.batchNo,
          expDate: result.expDate,
          batches: result.batches
        });
        touchedMedIds.add(med.id);
      }

      newMutations.push({
        id: `MUT-RETED-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: today,
        time: nowTime,
        medicineId: it.medicineId,
        medicineName: it.name,
        refNo: retId,
        type: 'RETUR PEMBELIAN',
        inQty: 0,
        outQty: actualDeducted > 0 ? actualDeducted : qtyOut,
        balance: nextBalance,
        ket: `Retur Produk ED ke PBF ${payload.pbfName}${payload.reason ? ` - ${payload.reason}` : ''}`,
        petugas: userName,
        branchId: currentBranch.id,
        hpp: it.price * (actualDeducted > 0 ? actualDeducted : qtyOut),
        batchNo: it.batchNo || '-',
        expDate: it.expDate || '',
        batchDetails: mutationBatchDetails
      });
    });

    let medicineSyncOk = true;
    const syncErrors: string[] = [];

    if (touchedMedIds.size > 0) {
      const nextMedicines = baseMedicines.map((m) => workingMedMap.get(m.id) || m);
      medicinesRef.current = nextMedicines;
      setMedicines(nextMedicines);
      try {
        demoSetItem('latisha_medicines', JSON.stringify(nextMedicines));
      } catch {}

      if (!isDemoActive && !isDemoMode()) {
        const medResults = await Promise.all(
          Array.from(touchedMedIds).map((medId) => {
            const updated = workingMedMap.get(medId);
            if (!updated) return Promise.resolve({ success: true as boolean, error: undefined as string | undefined });
            return updateMedicineWithTracking(updated).catch((err) => ({
              success: false,
              error: err?.message || String(err)
            }));
          })
        );
        const failedMed = medResults.find((r) => !r.success);
        if (failedMed) {
          medicineSyncOk = false;
          if (failedMed.error) syncErrors.push(`Master Obat: ${failedMed.error}`);
        }
      }
    }

    let stockCardSyncOk = true;
    if (newMutations.length > 0) {
      setStockMutations((prev) => [...newMutations, ...prev]);
      if (!isDemoActive && !isDemoMode()) {
        const mutIds = newMutations.map((m) => m.id).filter(Boolean);
        markIdsPendingSync('stock_mutations', mutIds);
        const mutRes = await seedStockMutationsToSupabase(newMutations).catch((err) => ({
          success: false,
          count: 0,
          needsTableSetup: false,
          error: err?.message || String(err)
        }));
        if (mutRes.needsTableSetup) setStockMutationsNeedsTableSetup(true);
        if (mutRes.success) {
          confirmCloudSync('stock_mutations', mutIds);
        } else {
          stockCardSyncOk = false;
          if (mutRes.error) syncErrors.push(`Kartu Stok: ${mutRes.error}`);
        }
      }
    }

    const totalVal = payload.items.reduce((acc, it) => acc + it.subtotal, 0);
    const newReturnRecord: PurchaseReturnRecord = {
      id: retId,
      invoiceId: refInvNo,
      invoiceNo: refInvNo,
      pbfName: payload.pbfName,
      date: today,
      time: nowTime,
      items: payload.items.map((it) => ({
        medicineId: it.medicineId,
        name: it.name,
        qty: it.qty,
        unit: it.unit,
        batchNo: it.batchNo || '-',
        expDate: it.expDate || '',
        price: it.price,
        subtotal: it.subtotal,
        reason: payload.reason,
        alasan: payload.reason
      })),
      totalReturValue: totalVal,
      petugas: userName,
      branchId: currentBranch.id,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    purchaseReturnsMutationEpochRef.current += 1;
    setPurchaseReturns((prev) => {
      const next = [newReturnRecord, ...prev];
      persistPurchaseReturnsNow(next);
      return next;
    });

    let returnSyncOk = true;
    let needsReturnTableSetup = false;
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('purchase_returns', [newReturnRecord.id]);
      const retRes = await syncPurchaseReturnToSupabase(newReturnRecord).catch((err) => ({
        success: false,
        needsTableSetup: false,
        error: err?.message || String(err)
      }));
      if (retRes.needsTableSetup) {
        needsReturnTableSetup = true;
        setPurchaseReturnsNeedsTableSetup(true);
      }
      if (retRes.success) {
        setPurchaseReturnsNeedsTableSetup(false);
        confirmCloudSync('purchase_returns', [newReturnRecord.id]);
      } else {
        returnSyncOk = false;
        if (retRes.error) syncErrors.push(`Retur Pembelian: ${retRes.error}`);
      }
    }

    addAuditLog(
      'Kelola Produk (Retur PBF)',
      `Proses retur produk ED #${retId} ke ${payload.pbfName} sebanyak ${payload.items.length} item`
    );

    return {
      success: true,
      record: newReturnRecord,
      medicineSyncOk,
      stockCardSyncOk,
      returnSyncOk,
      needsReturnTableSetup,
      error: syncErrors.length > 0 ? syncErrors.join(' | ') : undefined
    };
  };

  // Handler: Update Existing Purchase Return Record (Overwrite data lama, cegah duplikasi)
  const handleUpdatePurchaseReturn = (
    returnId: string,
    updatedItems: { medicineId: string; name?: string; qty: number; unit: string; batchNo?: string; expDate?: string; price?: number; subtotal?: number; reason?: string; alasan?: string }[]
  ) => {
    purchaseReturnsMutationEpochRef.current += 1;
    let updatedTarget: PurchaseReturnRecord | null = null;
    const nowIso = new Date().toISOString();
    setPurchaseReturns((prev) => {
      const updatedList = prev.map((ret) => {
        if (ret.id === returnId) {
          const detailedItems = updatedItems.map((rit) => {
            const med = medicines.find((m) => m.id === rit.medicineId);
            const price = rit.price || med?.hpp || 0;
            return {
              medicineId: rit.medicineId,
              name: rit.name || med?.name || 'Obat',
              qty: rit.qty,
              unit: rit.unit,
              batchNo: rit.batchNo || med?.batchNo || '-',
              expDate: rit.expDate || med?.expDate || '2028-12-31',
              price,
              subtotal: rit.subtotal || (rit.qty * price),
              reason: rit.reason || (rit as any).alasan || '',
              alasan: rit.reason || (rit as any).alasan || ''
            };
          });
          const totalVal = detailedItems.reduce((acc, it) => acc + it.subtotal, 0);

          const nextRec: PurchaseReturnRecord = {
            ...ret,
            items: detailedItems,
            totalReturValue: totalVal,
            updatedAt: nowIso
          };
          updatedTarget = nextRec;
          return nextRec;
        }
        return ret;
      });
      persistPurchaseReturnsNow(updatedList);
      return updatedList;
    });
    if (updatedTarget && !isDemoActive && !isDemoMode()) {
      const targetRec = updatedTarget as PurchaseReturnRecord;
      markIdsPendingSync('purchase_returns', [targetRec.id]);
      syncPurchaseReturnToSupabase(targetRec)
        .then((res) => {
          if (res.needsTableSetup) setPurchaseReturnsNeedsTableSetup(true);
          if (res.success) {
            setPurchaseReturnsNeedsTableSetup(false);
            confirmCloudSync('purchase_returns', [targetRec.id]);
          }
        })
        .catch((err) => console.warn('Supabase update purchase return sync error:', err));
    }
    addAuditLog('Retur PBF', `Perbarui data riwayat retur #${returnId}`);
  };

  // Handler: Accept Online Registration to Today's Queue with Supabase Duplicate Check & Auto-Insert
  const handleAcceptOnlineRegistrationToQueue = async (reg: OnlineRegistration) => {
    // 1. Pengecekan Otomatis (Duplicate Check) & Auto-Insert ke Supabase tabel_pasien
    const regResult = await checkOrRegisterPatientSupabase({
      nik: reg.nik,
      name: reg.name,
      birthDate: reg.birthDate,
      gender: reg.gender,
      phone: reg.phone,
      address: reg.address,
      allergy: reg.allergy,
      category: 'Pasien Praktik'
    });

    const patient = regResult.patient;

    // Pastikan state local ter-update jika pasien baru
    if (regResult.isNew) {
      setPatients((prev) => {
        if (!prev.some((p) => isSamePatientRecord(p, patient) || (patient.nik && p.nik === patient.nik))) {
          return deduplicatePatients([patient, ...prev]);
        }
        return deduplicatePatients(prev);
      });
      addAuditLog('Master Pasien', `Auto-Insert pasien baru ${patient.name} (${patient.id}) ke Supabase`);
    }

    const nextNum = `A-${String(queue.length + 1).padStart(3, '0')}`;
    const newQueueItem: PatientQueue = {
      nomor: nextNum,
      rmId: patient.id,
      name: patient.name,
      nik: patient.nik || undefined,
      age: resolveSafePatientAge(patient),
      gender: patient.gender,
      vital: { td: '120/80', suhu: 36.5, nadi: 80, spo2: 98 },
      status: 'Menunggu',
      doctorId: reg.doctorId,
      doctorName: reg.doctorName,
      checkinTime: reg.appointmentTime || new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      checkinDate: (() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })(),
      checkedInAtIso: new Date().toISOString(),
      source: 'Pendaftaran Online',
      complaint: reg.complaint,
      serviceType: reg.serviceType,
      branchId: currentBranch.id
    };

    setQueue((prev) => [...prev, newQueueItem]);
    const updatedReg: OnlineRegistration = { ...reg, status: 'Diterima' };
    setOnlineRegistrations((prev) =>
      prev.map((r) => (r.id === reg.id ? updatedReg : r))
    );
    saveOnlineRegistrationToServer(updatedReg).catch((err) => console.warn('Internal server reg status update error:', err));

    addAuditLog('Online Registration', `Verifikasi booking #${reg.bookingCode} untuk pasien ${reg.name} (RM: ${patient.id}) ke antrean ${nextNum}`);
    alert(`${regResult.message}\nNomor Antrean Poli Hari Ini: ${nextNum}`);
  };

  // Handler: Add Stock Transfer (with 2-way Supabase sync & Kartu Stok mutation)
  const handleAddTransfer = (transfer: StockTransfer) => {
    const nextTransfers = [transfer, ...transfersRef.current];
    setTransfers(nextTransfers);
    persistTransfersNow(nextTransfers);

    let updatedMedicineForSync: Medicine | null = null;
    // Update stock in medicine list (FEFO multi-batch aware)
    setMedicines((prev) =>
      prev.map((m) => {
        if (m.id === transfer.medicineId) {
          const updated = deductBatchesFEFO(m, transfer.qty);
          const nextMed: Medicine = {
            ...m,
            stock: updated.stock,
            batchNo: updated.batchNo,
            expDate: updated.expDate,
            batches: updated.batches
          };
          updatedMedicineForSync = nextMed;
          return nextMed;
        }
        return m;
      })
    );

    const fromBranchObj = branches.find((b) => b.id === transfer.fromBranchId);
    const toBranchObj = branches.find((b) => b.id === transfer.toBranchId);
    const targetMed = medicines.find((m) => m.id === transfer.medicineId);
    const newBalance = Math.max(0, (targetMed?.stock ?? transfer.qty) - transfer.qty);
    const transferAlloc = targetMed ? allocateBatchesFEFO(targetMed, transfer.qty) : null;

    const transferMutation: StockMutation = {
      id: `MUT-TRF-${Date.now().toString().slice(-6)}`,
      date: transfer.date,
      time:
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit'
        }) + ' WIB',
      medicineId: transfer.medicineId,
      medicineName: transfer.medicineName,
      refNo: transfer.id,
      type: 'TRANSFER_KELUAR',
      inQty: 0,
      outQty: transfer.qty,
      balance: newBalance,
      ket: `Transfer stok dari ${fromBranchObj?.name || transfer.fromBranchId} ke ${toBranchObj?.name || transfer.toBranchId}${transfer.notes ? ` (${transfer.notes})` : ''}`,
      petugas: transfer.petugas || userName,
      branchId: transfer.fromBranchId,
      hpp: targetMed?.hpp,
      nominalDiff: targetMed?.hpp ? -(transfer.qty * targetMed.hpp) : undefined,
      batchNo: transferAlloc?.batchNo || targetMed?.batchNo || '-',
      expDate: transferAlloc?.expDate || targetMed?.expDate || '',
      batchDetails: transferAlloc?.allocations
    };

    const nextMutations = [transferMutation, ...stockMutationsRef.current];
    setStockMutations(nextMutations);
    persistStockMutationsNow(nextMutations);

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('branch_transfers', [transfer.id]);
      syncBranchTransferToSupabase(transfer).then((res) => {
        if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
        if (res.success) confirmCloudSync('branch_transfers', [transfer.id]);
      });
      if (updatedMedicineForSync) {
        syncMedicineWithTracking(updatedMedicineForSync).catch(() => {});
      }
      markIdsPendingSync('stock_mutations', [transferMutation.id]);
      syncStockMutationToSupabase(transferMutation)
        .then((res) => {
          if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('stock_mutations', [transferMutation.id]);
        })
        .catch(() => {});
    }

    addAuditLog('Transfer Stok', `Transfer #${transfer.id} sebanyak ${transfer.qty} ${transfer.unit} ${transfer.medicineName}`);
  };

  // Handler: Delete Stock Transfer
  const handleDeleteTransfer = (transferId: string) => {
    const cleanId = String(transferId || '').trim();
    if (!cleanId) return;
    markIdsDeleted('branch_transfers', [cleanId]);
    setTransfers((prev) => prev.filter((t) => t.id !== cleanId));
    if (!isDemoActive && !isDemoMode()) {
      deleteBranchTransferFromSupabase(cleanId).then((res) => {
        if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
        if (res.success) confirmCloudDeletes('branch_transfers', [cleanId]);
      });
    } else {
      confirmCloudDeletes('branch_transfers', [cleanId]);
    }
    addAuditLog('Transfer Stok', `Hapus riwayat transfer stok antar-cabang #${cleanId}`);
  };

  // Handler: Add Branch
  const handleAddBranch = (newBranch: Branch) => {
    let nextBranchesList: Branch[] = [];
    setBranches((prev) => {
      if (newBranch.isCentral) {
        nextBranchesList = [
          ...prev.map((b) => ({ ...b, isCentral: false })),
          { ...newBranch, isCentral: true }
        ];
      } else {
        nextBranchesList = [...prev, newBranch];
      }
      return nextBranchesList;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('branches', [newBranch.id]);
      if (newBranch.isCentral && nextBranchesList.length > 0) {
        seedBranchesToSupabase(nextBranchesList).then((res) => {
          if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
          if (res.success) confirmCloudSync('branches', nextBranchesList.map((b) => b.id));
        });
      } else {
        syncBranchToSupabase(newBranch).then((res) => {
          if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
          if (res.success) confirmCloudSync('branches', [newBranch.id]);
        });
      }
    }

    addAuditLog('Cabang', `Tambah cabang baru: ${newBranch.name} (${newBranch.code})`);
  };

  // Handler: Delete Branch
  const handleDeleteBranch = (branchId: string) => {
    const branchToDelete = branches.find((b) => b.id === branchId);
    if (!branchToDelete) return;
    if (branchToDelete.isCentral) return;

    markIdsDeleted('branches', [branchId]);
    setBranches((prev) => prev.filter((b) => b.id !== branchId));
    if (currentBranch.id === branchId) {
      const fallback = branches.find((b) => b.isCentral) || branches[0];
      if (fallback) setCurrentBranch(fallback);
    }

    if (!isDemoActive && !isDemoMode()) {
      deleteBranchFromSupabase(branchId).then((res) => {
        if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
        if (res.success) confirmCloudDeletes('branches', [branchId]);
      });
    } else {
      confirmCloudDeletes('branches', [branchId]);
    }

    addAuditLog('Cabang', `Hapus cabang: ${branchToDelete.name} (${branchToDelete.code})`);
  };

  // Handler: Update Branch (including Pusat Induk status)
  const handleUpdateBranch = (updatedBranch: Branch) => {
    const updatedListForSync: Branch[] = updatedBranch.isCentral
      ? branchesRef.current.map((b) =>
          b.id === updatedBranch.id
            ? { ...updatedBranch, isCentral: true }
            : { ...b, isCentral: false }
        )
      : branchesRef.current.map((b) => (b.id === updatedBranch.id ? updatedBranch : b));

    setBranches(updatedListForSync);
    persistBranchesNow(updatedListForSync);

    if (currentBranch.id === updatedBranch.id) {
      setCurrentBranch(updatedBranch);
    }

    if (!isDemoActive && !isDemoMode()) {
      const targetIds = updatedBranch.isCentral
        ? updatedListForSync.map((b) => b.id).filter(Boolean)
        : [updatedBranch.id];
      markIdsPendingSync('branches', targetIds);
      if (updatedBranch.isCentral && updatedListForSync.length > 0) {
        seedBranchesToSupabase(updatedListForSync).then((res) => {
          if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
          if (res.success) confirmCloudSync('branches', targetIds);
        });
      } else {
        syncBranchToSupabase(updatedBranch).then((res) => {
          if (res.needsTableSetup) setMultiCabangNeedsTableSetup(true);
          if (res.success) confirmCloudSync('branches', targetIds);
        });
      }
    }

    addAuditLog('Cabang', `Update data cabang: ${updatedBranch.name} (${updatedBranch.code})${updatedBranch.isCentral ? ' [Pusat Induk]' : ''}`);
  };

  // Handlers: Mitra
  const handleAddMitra = (m: Mitra, options?: { alreadySyncedToCloud?: boolean }) => {
    if (m.id && m.licenseFileUrl && m.licenseFileUrl.startsWith('data:')) {
      cacheMitraLicenseFile(m.id, {
        dataUrl: m.licenseFileUrl,
        fileName: m.licenseFileName || 'izin-fasilitas',
        fileType: m.licenseFileType || '',
        uploadedAt: m.licenseUploadedAt || new Date().toISOString()
      });
    }
    setMitraList((prev) => {
      const next = prev.some((item) => item.id === m.id)
        ? prev.map((item) => (item.id === m.id ? m : item))
        : [m, ...prev];
      persistMitraListNow(next);
      return next;
    });
    addAuditLog(
      'Setup Mitra',
      `Registrasi faskes mitra baru: ${m.name} (${m.licenseNo})${
        m.registrationSource === 'PORTAL_MITRA' ? ' [Pendaftaran Portal Mitra - Menunggu Validasi]' : ''
      }`
    );
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_channel'));
        bc.postMessage({ type: 'MITRA_ADD', mitra: m });
        bc.close();
      }
    } catch {}
    if (!isDemoActive && !isDemoMode() && !options?.alreadySyncedToCloud) {
      markIdsPendingSync('mitra', [m.id]);
      saveMitraToServerBridge(m)
        .then((bridgeRes) =>
          syncMitraToSupabase(m, 25000, { fallbackFileUrl: bridgeRes.fileUrl })
        )
        .then((res) => {
          if (res.success) confirmCloudSync('mitra', [m.id]);
          if (res.resolvedLicenseFileUrl && res.resolvedLicenseFileUrl !== m.licenseFileUrl) {
            const storageUrl = res.resolvedLicenseFileUrl;
            cacheMitraLicenseFile(m.id, {
              dataUrl: storageUrl,
              fileName: m.licenseFileName || 'izin-fasilitas',
              fileType: m.licenseFileType || '',
              uploadedAt: m.licenseUploadedAt || new Date().toISOString()
            });
            setMitraList((prev) => {
              const next = prev.map((item) =>
                item.id === m.id ? { ...item, licenseFileUrl: storageUrl } : item
              );
              persistMitraListNow(next);
              return next;
            });
          }
        })
        .catch(() => {});
    }
  };

  const handleUpdateMitra = (m: Mitra) => {
    if (m.id && m.licenseFileUrl && m.licenseFileUrl.startsWith('data:')) {
      cacheMitraLicenseFile(m.id, {
        dataUrl: m.licenseFileUrl,
        fileName: m.licenseFileName || 'izin-fasilitas',
        fileType: m.licenseFileType || '',
        uploadedAt: m.licenseUploadedAt || new Date().toISOString()
      });
    }
    setMitraList((prev) => {
      const next = prev.map((item) => (item.id === m.id ? m : item));
      persistMitraListNow(next);
      return next;
    });
    addAuditLog('Setup Mitra', `Update data faskes mitra: ${m.name} (${m.id}) — Status: ${m.validationStatus || 'Tervalidasi'}`);
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_channel'));
        bc.postMessage({ type: 'MITRA_UPDATE', mitra: m });
        bc.close();
      }
    } catch {}
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('mitra', [m.id]);
      saveMitraToServerBridge(m)
        .then((bridgeRes) =>
          syncMitraToSupabase(m, 25000, { fallbackFileUrl: bridgeRes.fileUrl })
        )
        .then((res) => {
          if (res.success) confirmCloudSync('mitra', [m.id]);
          if (res.resolvedLicenseFileUrl && res.resolvedLicenseFileUrl !== m.licenseFileUrl) {
            const storageUrl = res.resolvedLicenseFileUrl;
            cacheMitraLicenseFile(m.id, {
              dataUrl: storageUrl,
              fileName: m.licenseFileName || 'izin-fasilitas',
              fileType: m.licenseFileType || '',
              uploadedAt: m.licenseUploadedAt || new Date().toISOString()
            });
            setMitraList((prev) => {
              const next = prev.map((item) =>
                item.id === m.id ? { ...item, licenseFileUrl: storageUrl } : item
              );
              persistMitraListNow(next);
              return next;
            });
          }
        })
        .catch(() => {});
    }
  };

  const handleDeleteMitra = (id: string) => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    const found = mitraListRef.current.find((item) => item.id === cleanId);
    markIdsDeleted('mitra', [cleanId]);
    setMitraList((prev) => {
      const next = prev.filter((item) => item.id !== cleanId);
      persistMitraListNow(next);
      return next;
    });
    addAuditLog('Setup Mitra', `Hapus faskes mitra: ${found?.name || cleanId}`);
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_mitra_channel'));
        bc.postMessage({ type: 'MITRA_DELETE', id: cleanId });
        bc.close();
      }
    } catch {}
    if (!isDemoActive && !isDemoMode()) {
      deleteMitraFromServerBridge(cleanId).catch(() => {});
      deleteMitraFromSupabase(cleanId, found?.licenseFileUrl)
        .then((res) => {
          if (res.success) confirmCloudDeletes('mitra', [cleanId]);
        })
        .catch(() => {});
    } else {
      confirmCloudDeletes('mitra', [cleanId]);
    }
  };

  const handleSyncMitraSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Koneksi Supabase produksi dinonaktifkan.'
      };
    }

    const pendingDeleteIds = getPendingDeleteIds('mitra');
    if (pendingDeleteIds.length > 0) {
      for (const delId of pendingDeleteIds) {
        deleteMitraFromServerBridge(delId).catch(() => {});
        const dRes = await deleteMitraFromSupabase(delId).catch(() => ({ success: false }));
        if (dRes.success) confirmCloudDeletes('mitra', [delId]);
      }
    }

    const [res, bridgeItems] = await Promise.all([
      fetchMitraFromSupabase(),
      fetchMitraFromServerBridge()
    ]);
    if (res.error) {
      return {
        success: false,
        needsTableSetup: res.needsTableSetup,
        error: res.error
      };
    }

    const demoMitraIds = ['MTR-001', 'MTR-002', 'MTR-003'];
    const deletedSet = getDeletedIdsSet('mitra');
    const pendingSyncSet = getPendingSyncIdsSet('mitra');
    const syncedOnceBefore = hasCompletedInitialCloudSync('mitra');
    const remoteAll = res.data || [];

    const stubbornIds = remoteAll.filter((m) => m.id && deletedSet.has(m.id)).map((m) => m.id);
    if (stubbornIds.length > 0) {
      await Promise.all(
        stubbornIds.map((sid) => {
          deleteMitraFromServerBridge(sid).catch(() => {});
          return deleteMitraFromSupabase(sid)
            .then((dRes) => {
              if (dRes.success) confirmCloudDeletes('mitra', [sid]);
            })
            .catch(() => {});
        })
      );
    }

    const remoteClean = remoteAll.filter(
      (m) => m.id && !demoMitraIds.includes(m.id) && !deletedSet.has(m.id)
    );
    const bridgeClean: Mitra[] = (Array.isArray(bridgeItems) ? bridgeItems : []).filter(
      (m: any) => m?.id && !demoMitraIds.includes(String(m.id)) && !deletedSet.has(String(m.id).trim())
    );
    const bridgeMap = new Map<string, Mitra>();
    bridgeClean.forEach((m) => bridgeMap.set(String(m.id).trim(), m));

    const remoteIds = new Set(remoteClean.map((m) => m.id));
    const localValid = mitraListRef.current.filter(
      (m) => m.id && !demoMitraIds.includes(m.id) && !deletedSet.has(m.id)
    );
    const bridgeOnlyToUpload = bridgeClean.filter((m) => !remoteIds.has(String(m.id).trim()));
    const localToUpload = localValid.filter(
      (m) => pendingSyncSet.has(m.id) || (!syncedOnceBefore && !remoteIds.has(m.id))
    );
    const allToUpload = [
      ...localToUpload,
      ...bridgeOnlyToUpload.filter((bm) => !localToUpload.some((lm) => lm.id === bm.id))
    ];

    if (allToUpload.length > 0) {
      const seedRes = await seedMitraToSupabase(allToUpload);
      if (!seedRes.success && seedRes.error) {
        return {
          success: false,
          needsTableSetup: seedRes.needsTableSetup,
          error: seedRes.error
        };
      }
      if (seedRes.success) {
        confirmCloudSync('mitra', allToUpload.map((m) => m.id));
      }
    }

    const localMitraMap = new Map<string, Mitra>();
    localValid.forEach((m) => localMitraMap.set(m.id, m));

    const mergedMap = new Map<string, Mitra>();
    remoteClean.forEach((m) => {
      const localMatch = localMitraMap.get(m.id);
      const bridgeMatch = bridgeMap.get(m.id);
      const cached = getCachedMitraLicenseFile(m.id);
      const resolvedUrl =
        m.licenseFileUrl || bridgeMatch?.licenseFileUrl || localMatch?.licenseFileUrl || cached?.dataUrl;
      const resolvedName =
        m.licenseFileName || bridgeMatch?.licenseFileName || localMatch?.licenseFileName || cached?.fileName;
      const resolvedType =
        m.licenseFileType || bridgeMatch?.licenseFileType || localMatch?.licenseFileType || cached?.fileType;
      const resolvedUploadedAt =
        m.licenseUploadedAt || bridgeMatch?.licenseUploadedAt || localMatch?.licenseUploadedAt || cached?.uploadedAt;
      if (resolvedUrl && resolvedUrl.startsWith('data:')) {
        cacheMitraLicenseFile(m.id, {
          dataUrl: resolvedUrl,
          fileName: resolvedName || 'izin-fasilitas',
          fileType: resolvedType || '',
          uploadedAt: resolvedUploadedAt || new Date().toISOString()
        });
      }
      mergedMap.set(m.id, {
        ...m,
        licenseFileUrl: resolvedUrl,
        licenseFileName: resolvedName,
        licenseFileType: resolvedType,
        licenseUploadedAt: resolvedUploadedAt,
        validationStatus: m.validationStatus || bridgeMatch?.validationStatus || localMatch?.validationStatus,
        registrationSource: m.registrationSource || bridgeMatch?.registrationSource || localMatch?.registrationSource,
        validatedAt: m.validatedAt || bridgeMatch?.validatedAt || localMatch?.validatedAt,
        validatedBy: m.validatedBy || bridgeMatch?.validatedBy || localMatch?.validatedBy,
        rejectionReason: m.rejectionReason ?? bridgeMatch?.rejectionReason ?? localMatch?.rejectionReason
      });
    });
    bridgeOnlyToUpload.forEach((m) => {
      if (!mergedMap.has(m.id)) mergedMap.set(m.id, m);
    });
    localToUpload.forEach((m) => {
      if (!mergedMap.has(m.id) || pendingSyncSet.has(m.id)) mergedMap.set(m.id, m);
    });
    const merged = Array.from(mergedMap.values());
    setMitraList(merged);
    persistMitraListNow(merged);
    markInitialCloudSyncCompleted('mitra');
    markBootDomainSynced('mitra');
    return { success: true, count: merged.length };
  };

  // Handlers: Manajemen Diskon & Promo Portal Mitra
  const broadcastPromoDiscounts = (nextDiscounts: SalesDiscount[], nextPromos: PromoAd[]) => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(getDemoBroadcastChannelName('latisha_promo_discount_channel'));
        bc.postMessage({
          type: 'PROMO_DISCOUNT_SYNC',
          discounts: nextDiscounts,
          promos: nextPromos
        });
        bc.close();
      }
    } catch {}
    if (!isDemoActive && !isDemoMode()) {
      pushDiscountsPromosToServerBridge(nextDiscounts, nextPromos).catch(() => {});
    }
  };

  const handleSaveDiscount = (d: SalesDiscount, isEdit: boolean) => {
    const nextDiscounts = isEdit
      ? salesDiscounts.map((item) => (item.id === d.id ? d : item))
      : [d, ...salesDiscounts];
    setSalesDiscounts(nextDiscounts);
    broadcastPromoDiscounts(nextDiscounts, promoAds);
    addAuditLog(
      'Diskon & Promo',
      `${isEdit ? 'Perbarui' : 'Tambah'} program diskon penjualan: ${d.name}`
    );
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('discounts_promos', [d.id]);
      syncDiscountToSupabase(d)
        .then((res) => {
          if (res.needsTableSetup) setPromoDiscountNeedsTableSetup(true);
          if (res.success) confirmCloudSync('discounts_promos', [d.id]);
        })
        .catch(() => {});
    }
  };

  const handleDeleteDiscount = (id: string) => {
    const cleanId = String(id || '').trim();
    const found = salesDiscounts.find((d) => d.id === cleanId);
    markIdsDeleted('discounts_promos', [cleanId]);
    const nextDiscounts = salesDiscounts.filter((d) => d.id !== cleanId);
    setSalesDiscounts(nextDiscounts);
    broadcastPromoDiscounts(nextDiscounts, promoAds);
    addAuditLog('Diskon & Promo', `Hapus program diskon: ${found?.name || cleanId}`);
    if (!isDemoActive && !isDemoMode()) {
      deletePromoOrDiscountFromSupabase(cleanId)
        .then((res) => {
          if (res.success) confirmCloudDeletes('discounts_promos', [cleanId]);
        })
        .catch(() => {});
    } else {
      confirmCloudDeletes('discounts_promos', [cleanId]);
    }
  };

  const handleToggleDiscountActive = (id: string) => {
    const target = salesDiscounts.find((d) => d.id === id);
    if (!target) return;
    const updated: SalesDiscount = {
      ...target,
      isActive: !target.isActive,
      updatedAt: new Date().toISOString()
    };
    handleSaveDiscount(updated, true);
  };

  const handleSavePromo = (p: PromoAd, isEdit: boolean) => {
    const nextPromos = isEdit
      ? promoAds.map((item) => (item.id === p.id ? p : item))
      : [p, ...promoAds];
    setPromoAds(nextPromos);
    broadcastPromoDiscounts(salesDiscounts, nextPromos);
    addAuditLog(
      'Diskon & Promo',
      `${isEdit ? 'Perbarui' : 'Tambah'} iklan promo Portal Mitra: ${p.title}`
    );
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('discounts_promos', [p.id]);
      syncPromoToSupabase(p)
        .then((res) => {
          if (res.needsTableSetup) setPromoDiscountNeedsTableSetup(true);
          if (res.success) confirmCloudSync('discounts_promos', [p.id]);
        })
        .catch(() => {});
    }
  };

  const handleDeletePromo = (id: string) => {
    const cleanId = String(id || '').trim();
    const found = promoAds.find((p) => p.id === cleanId);
    markIdsDeleted('discounts_promos', [cleanId]);
    const nextPromos = promoAds.filter((p) => p.id !== cleanId);
    setPromoAds(nextPromos);
    broadcastPromoDiscounts(salesDiscounts, nextPromos);
    addAuditLog('Diskon & Promo', `Hapus iklan promo: ${found?.title || cleanId}`);
    if (!isDemoActive && !isDemoMode()) {
      deletePromoOrDiscountFromSupabase(cleanId)
        .then((res) => {
          if (res.success) confirmCloudDeletes('discounts_promos', [cleanId]);
        })
        .catch(() => {});
    } else {
      confirmCloudDeletes('discounts_promos', [cleanId]);
    }
  };

  const handleTogglePromoActive = (id: string) => {
    const target = promoAds.find((p) => p.id === id);
    if (!target) return;
    const updated: PromoAd = {
      ...target,
      isActive: !target.isActive,
      updatedAt: new Date().toISOString()
    };
    handleSavePromo(updated, true);
  };

  const handleSyncPromoDiscountSupabase = async () => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase dinonaktifkan.'
      };
    }

    const pendingDeletes = getPendingDeleteIds('discounts_promos');
    if (pendingDeletes.length > 0) {
      for (const delId of pendingDeletes) {
        const dRes = await deletePromoOrDiscountFromSupabase(delId).catch(() => ({ success: false }));
        if (dRes.success) confirmCloudDeletes('discounts_promos', [delId]);
      }
    }

    const fetchRes = await fetchDiscountsPromosFromSupabase();
    if (fetchRes.error) {
      setPromoDiscountNeedsTableSetup(Boolean(fetchRes.needsTableSetup));
      return {
        success: false,
        needsTableSetup: fetchRes.needsTableSetup,
        error: fetchRes.error
      };
    }

    const deletedSet = getDeletedIdsSet('discounts_promos');
    const pendingSyncSet = getPendingSyncIdsSet('discounts_promos');
    const syncedOnceBefore = hasCompletedInitialCloudSync('discounts_promos');

    const stubbornIds = [
      ...fetchRes.discounts.filter((d) => d.id && deletedSet.has(d.id)).map((d) => d.id),
      ...fetchRes.promos.filter((p) => p.id && deletedSet.has(p.id)).map((p) => p.id)
    ];
    if (stubbornIds.length > 0) {
      await Promise.all(
        stubbornIds.map((sid) =>
          deletePromoOrDiscountFromSupabase(sid)
            .then((dRes) => {
              if (dRes.success) confirmCloudDeletes('discounts_promos', [sid]);
            })
            .catch(() => {})
        )
      );
    }

    const remoteDiscounts = fetchRes.discounts.filter((d) => d.id && !deletedSet.has(d.id));
    const remotePromos = fetchRes.promos.filter((p) => p.id && !deletedSet.has(p.id));
    const remoteDiscIds = new Set(remoteDiscounts.map((d) => d.id));
    const remotePromoIds = new Set(remotePromos.map((p) => p.id));

    const localDiscountsToUpload = salesDiscountsRef.current.filter(
      (d) =>
        d.id &&
        !deletedSet.has(d.id) &&
        (pendingSyncSet.has(d.id) || (!syncedOnceBefore && !remoteDiscIds.has(d.id)))
    );
    const localPromosToUpload = promoAdsRef.current.filter(
      (p) =>
        p.id &&
        !deletedSet.has(p.id) &&
        (pendingSyncSet.has(p.id) || (!syncedOnceBefore && !remotePromoIds.has(p.id)))
    );

    if (localDiscountsToUpload.length > 0 || localPromosToUpload.length > 0) {
      const seedRes = await seedDiscountsPromosToSupabase(localDiscountsToUpload, localPromosToUpload);
      if (!seedRes.success && seedRes.error) {
        setPromoDiscountNeedsTableSetup(Boolean(seedRes.needsTableSetup));
        return {
          success: false,
          needsTableSetup: seedRes.needsTableSetup,
          error: seedRes.error
        };
      }
      if (seedRes.success) {
        confirmCloudSync('discounts_promos', [
          ...localDiscountsToUpload.map((d) => d.id),
          ...localPromosToUpload.map((p) => p.id)
        ]);
      }
    }

    const mergedDiscountsMap = new Map<string, SalesDiscount>();
    remoteDiscounts.forEach((d) => mergedDiscountsMap.set(d.id, d));
    localDiscountsToUpload.forEach((d) => {
      if (!mergedDiscountsMap.has(d.id) || pendingSyncSet.has(d.id)) mergedDiscountsMap.set(d.id, d);
    });
    const mergedPromosMap = new Map<string, PromoAd>();
    remotePromos.forEach((p) => mergedPromosMap.set(p.id, p));
    localPromosToUpload.forEach((p) => {
      if (!mergedPromosMap.has(p.id) || pendingSyncSet.has(p.id)) mergedPromosMap.set(p.id, p);
    });
    const mergedDiscounts = Array.from(mergedDiscountsMap.values());
    const mergedPromos = Array.from(mergedPromosMap.values());
    setSalesDiscounts(mergedDiscounts);
    setPromoAds(mergedPromos);
    broadcastPromoDiscounts(mergedDiscounts, mergedPromos);
    setPromoDiscountNeedsTableSetup(false);
    markInitialCloudSyncCompleted('discounts_promos');
    markBootDomainSynced('discounts_promos');
    return { success: true, count: mergedDiscounts.length + mergedPromos.length };
  };

  // Handlers: Pengaturan Tarif & Jasa Medis (Two-Way Supabase)
  const handleSaveFeeConfig = async (
    updatedConfig: FeeConfig
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
    updatedAt?: string;
  }> => {
    setFeeConfig(updatedConfig);
    if (updatedConfig.payrollConfig) {
      try {
        demoSetItem('latisha_payroll_overtime_config', JSON.stringify(updatedConfig.payrollConfig));
      } catch {}
    }
    addAuditLog(
      'Gaji, Jasa, Fee & Lembur',
      `Memperbarui pengaturan gaji, lembur Minggu & tarif jasa medis (Dokter: Rp ${(updatedConfig.doctorFee || 0).toLocaleString('id-ID')}, Penunjang: Rp ${(updatedConfig.medicalSupportFee || 0).toLocaleString('id-ID')}, Apoteker: Rp ${(updatedConfig.pharmacistFee || 0).toLocaleString('id-ID')}, Layanan Khusus: ${(updatedConfig.customTariffs || []).length} item)`
    );

    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true };
    }

    const syncRes = await syncFeeConfigToSupabase(updatedConfig, userName);
    setFeeConfigNeedsTableSetup(Boolean(syncRes.needsTableSetup));
    return syncRes;
  };

  const handleSyncFeeConfigSupabase = async (
    mode: 'auto' | 'push' | 'pull' = 'auto'
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
    updatedAt?: string;
    action?: 'pushed' | 'pulled';
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase dinonaktifkan.'
      };
    }

    if (mode === 'push') {
      const pushRes = await syncFeeConfigToSupabase(feeConfig, userName);
      setFeeConfigNeedsTableSetup(Boolean(pushRes.needsTableSetup));
      if (!pushRes.success) {
        return {
          success: false,
          needsTableSetup: pushRes.needsTableSetup,
          error: pushRes.error
        };
      }
      setFeeConfigNeedsTableSetup(false);
      return { success: true, updatedAt: pushRes.updatedAt, action: 'pushed' };
    }

    const fetchRes = await fetchFeeConfigFromSupabase();
    if (fetchRes.error) {
      setFeeConfigNeedsTableSetup(Boolean(fetchRes.needsTableSetup));
      return {
        success: false,
        needsTableSetup: fetchRes.needsTableSetup,
        error: fetchRes.error
      };
    }

    if (fetchRes.isEmpty || !fetchRes.data) {
      const pushRes = await syncFeeConfigToSupabase(feeConfig, userName);
      setFeeConfigNeedsTableSetup(Boolean(pushRes.needsTableSetup));
      if (!pushRes.success) {
        return {
          success: false,
          needsTableSetup: pushRes.needsTableSetup,
          error: pushRes.error
        };
      }
      setFeeConfigNeedsTableSetup(false);
      return { success: true, updatedAt: pushRes.updatedAt, action: 'pushed' };
    }

    setFeeConfig(fetchRes.data);
    setFeeConfigNeedsTableSetup(false);
    return { success: true, updatedAt: fetchRes.updatedAt, action: 'pulled' };
  };

  const handleUpdateFeeLedgerStatus = async (
    ids: string[],
    nextStatus: 'belum_dibayar' | 'dibayar',
    paidBy?: string
  ) => {
    const idSet = new Set((ids || []).filter(Boolean));
    if (idSet.size === 0) return;

    const nowIso = new Date().toISOString();
    const localAttendance = loadLocalAttendanceRecords();
    const reconciledPool = reconcileFeeLedgerWithTransactions(
      feeLedgerRef.current,
      transactionsRef.current,
      feeConfig,
      effectiveStaffList,
      { attendanceRecords: localAttendance }
    );
    const reconciledById = new Map(reconciledPool.map((e) => [e.id, e]));

    const updatedRows: StaffFeeLedgerEntry[] = [];
    setFeeLedger((prev) => {
      const existingIds = new Set(prev.map((e) => e.id));
      const next = prev.map((entry) => {
        if (!idSet.has(entry.id) || entry.status_pembayaran === 'dibatalkan') return entry;
        const patched: StaffFeeLedgerEntry = {
          ...entry,
          status_pembayaran: nextStatus,
          paid_at: nextStatus === 'dibayar' ? nowIso : undefined,
          paid_by: nextStatus === 'dibayar' ? paidBy || userName : undefined,
          updated_at: nowIso
        };
        updatedRows.push(patched);
        return patched;
      });

      // Jika entri berasal dari rekonsiliasi transaksi POS yang belum tersimpan di state feeLedger, sisipkan sekaligus perbarui statusnya
      idSet.forEach((targetId) => {
        if (existingIds.has(targetId)) return;
        const derivedEntry = reconciledById.get(targetId);
        if (!derivedEntry || derivedEntry.status_pembayaran === 'dibatalkan') return;
        const patched: StaffFeeLedgerEntry = {
          ...derivedEntry,
          status_pembayaran: nextStatus,
          paid_at: nextStatus === 'dibayar' ? nowIso : undefined,
          paid_by: nextStatus === 'dibayar' ? paidBy || userName : undefined,
          updated_at: nowIso
        };
        updatedRows.push(patched);
        next.unshift(patched);
      });

      persistFeeLedgerNow(next);
      return next;
    });

    if (updatedRows.length > 0 && !isDemoActive && !isDemoMode()) {
      const res = await upsertFeeLedgerEntriesToSupabase(updatedRows).catch((err) => ({
        success: false,
        needsTableSetup: false,
        error: err?.message || String(err)
      }));
      if (res.needsTableSetup) setFeeLedgerNeedsTableSetup(true);
    }

    addAuditLog(
      'Ledger Fee Petugas',
      `Status pembayaran ${idSet.size} entri fee petugas diubah menjadi ${nextStatus === 'dibayar' ? 'Dibayar' : 'Belum Dibayar'}`
    );
  };

  const handleSyncFeeLedgerSupabase = async (): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
    count?: number;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase dinonaktifkan.'
      };
    }

    // 1. Replay pending deletes for fee_ledger (both by transaction_id and by entry id)
    const pendingTrxDeletes = getPendingDeleteFeeLedgerTrxIds();
    if (pendingTrxDeletes.length > 0) {
      const delTrxRes = await deleteFeeLedgerByTransactionsInSupabase(pendingTrxDeletes);
      if (delTrxRes.needsTableSetup) {
        setFeeLedgerNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delTrxRes.error };
      }
      if (delTrxRes.success) {
        confirmFeeLedgerTrxDeletes(pendingTrxDeletes);
      }
    }
    const pendingFeeDeletes = getPendingDeleteIds('fee_ledger');
    if (pendingFeeDeletes.length > 0) {
      const delFeeRes = await deleteFeeLedgerByIdsInSupabase(pendingFeeDeletes);
      if (delFeeRes.needsTableSetup) {
        setFeeLedgerNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delFeeRes.error };
      }
      if (delFeeRes.success) {
        confirmCloudDeletes('fee_ledger', pendingFeeDeletes);
      }
    }

    // 2. Fetch authoritative transactions snapshot so deleted/empty riwayat_penjualan prunes log_fee_petugas
    const deletedTrxSet = getDeletedIdsSet('transactions');
    const pendingSyncTrxSet = getPendingSyncIdsSet('transactions');
    const demoTrxIds = ['TRX-1001', 'TRX-1002', 'FPJ-202610-1003', 'TRX-1004'];
    let authoritativeTransactions: Transaction[] = transactionsRef.current.filter(
      (t) => t?.id && !demoTrxIds.includes(t.id) && !deletedTrxSet.has(String(t.id).trim())
    );
    const trxFetchRes = await fetchTransactionsFromSupabase({ forceRefresh: true }).catch(() => null);
    if (trxFetchRes && !trxFetchRes.needsTableSetup && !trxFetchRes.error && trxFetchRes.data !== null) {
      const trxMap = new Map<string, Transaction>();
      (trxFetchRes.data || [])
        .filter((t) => t?.id && !demoTrxIds.includes(t.id) && !deletedTrxSet.has(String(t.id).trim()))
        .forEach((t) => trxMap.set(String(t.id).trim(), t));
      transactionsRef.current
        .filter(
          (t) =>
            t?.id &&
            !demoTrxIds.includes(t.id) &&
            !deletedTrxSet.has(String(t.id).trim()) &&
            pendingSyncTrxSet.has(String(t.id).trim())
        )
        .forEach((t) => trxMap.set(String(t.id).trim(), t));
      authoritativeTransactions = Array.from(trxMap.values());
      transactionsAuthoritativeRef.current = true;
      setTransactions(authoritativeTransactions);
      persistTransactionsNow(authoritativeTransactions);
      markInitialCloudSyncCompleted('transactions');
    }

    const activeTrxIds = new Set(
      authoritativeTransactions.map((t) => String(t.id).trim()).filter(Boolean)
    );

    // 3. Fetch remote log_fee_petugas rows and delete any deleted or orphaned entries on Supabase
    const fetchRes = await fetchFeeLedgerFromSupabase();
    setFeeLedgerNeedsTableSetup(Boolean(fetchRes.needsTableSetup));
    if (fetchRes.needsTableSetup || fetchRes.error) {
      return {
        success: false,
        needsTableSetup: fetchRes.needsTableSetup,
        error: fetchRes.error || 'Tabel log_fee_petugas belum tersedia di Supabase.'
      };
    }

    const deletedFeeSet = getDeletedIdsSet('fee_ledger');
    const remoteAll = fetchRes.data || [];
    const orphanRemoteIds: string[] = [];
    const orphanRemoteTrxIds = new Set<string>();
    const remoteClean: StaffFeeLedgerEntry[] = [];

    const localAttendance = loadLocalAttendanceRecords();
    const activeOvertimeMealEntries = buildOvertimeMealLedgerEntries(
      localAttendance,
      feeConfig,
      effectiveStaffList
    );
    const activeOvertimeMealIds = new Set(activeOvertimeMealEntries.map((e) => e.id));

    remoteAll.forEach((e) => {
      const cleanId = String(e?.id || '').trim();
      const cleanTrxId = String(e?.transaction_id || '').trim();
      if (!cleanId || isDemoFeeLedgerId(cleanId)) return;
      const isDeleted =
        deletedFeeSet.has(cleanId) || (cleanTrxId !== '' && deletedTrxSet.has(cleanTrxId));
      const isOvtMeal = isOvertimeMealLedgerEntry(e);
      const isMissingTrx = isOvtMeal
        ? !activeOvertimeMealIds.has(cleanId) && e.status_pembayaran !== 'dibayar'
        : !cleanTrxId || !activeTrxIds.has(cleanTrxId);
      if (isDeleted || isMissingTrx) {
        orphanRemoteIds.push(cleanId);
        if (cleanTrxId) orphanRemoteTrxIds.add(cleanTrxId);
      } else {
        remoteClean.push(e);
      }
    });

    if (orphanRemoteIds.length > 0) {
      if (orphanRemoteTrxIds.size > 0) {
        await deleteFeeLedgerByTransactionsInSupabase(Array.from(orphanRemoteTrxIds));
      }
      await deleteFeeLedgerByIdsInSupabase(orphanRemoteIds);
      confirmCloudDeletes('fee_ledger', orphanRemoteIds);
    }

    // 4. Reconcile local & remote ledger strictly against activeTransactions & active overtime meal entries
    const mergedSeedPoolMap = new Map<string, StaffFeeLedgerEntry>();
    remoteClean.forEach((e) => mergedSeedPoolMap.set(e.id, e));
    feeLedgerRef.current.forEach((e) => {
      const cleanId = String(e?.id || '').trim();
      const cleanTrxId = String(e?.transaction_id || '').trim();
      if (!cleanId || isDemoFeeLedgerId(cleanId) || deletedFeeSet.has(cleanId)) return;
      const isOvtMeal = isOvertimeMealLedgerEntry(e);
      if (isOvtMeal) {
        if (!activeOvertimeMealIds.has(cleanId) && e.status_pembayaran !== 'dibayar') return;
      } else if (!cleanTrxId || deletedTrxSet.has(cleanTrxId) || !activeTrxIds.has(cleanTrxId)) {
        return;
      }
      if (!mergedSeedPoolMap.has(cleanId)) mergedSeedPoolMap.set(cleanId, e);
    });

    const reconciled = reconcileFeeLedgerWithTransactions(
      Array.from(mergedSeedPoolMap.values()),
      authoritativeTransactions,
      feeConfig,
      effectiveStaffList,
      { pruneMissingTransactions: true, attendanceRecords: localAttendance }
    ).filter((e) => e?.id && !isDemoFeeLedgerId(e.id));

    const remoteCleanIds = new Set(remoteClean.map((e) => e.id));
    const pendingSyncFeeSet = getPendingSyncIdsSet('fee_ledger');
    const toUpload = reconciled.filter(
      (e) => pendingSyncFeeSet.has(e.id) || !remoteCleanIds.has(e.id)
    );
    if (toUpload.length > 0) {
      const pushRes = await upsertFeeLedgerEntriesToSupabase(toUpload);
      if (!pushRes.success) {
        setFeeLedgerNeedsTableSetup(Boolean(pushRes.needsTableSetup));
        return {
          success: false,
          needsTableSetup: pushRes.needsTableSetup,
          error: pushRes.error
        };
      }
      confirmCloudSync(
        'fee_ledger',
        toUpload.map((e) => e.id)
      );
    }

    setFeeLedger(reconciled);
    persistFeeLedgerNow(reconciled);
    setFeeLedgerNeedsTableSetup(false);
    markInitialCloudSyncCompleted('fee_ledger');
    return { success: true, count: reconciled.length };
  };

  // Handlers: Supplier (Tombstone-Safe)
  const handleAddSupplier = (s: Supplier) => {
    setSuppliers((prev) => {
      const next = [s, ...prev.filter((item) => item.id !== s.id)];
      persistSuppliersNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('suppliers', [s.id]);
      syncSupplierToSupabase(s)
        .then((res) => {
          if (res.needsTableSetup) setSuppliersNeedsTableSetup(true);
          if (res.success) confirmCloudSync('suppliers', [s.id]);
        })
        .catch(() => {});
    }
    addAuditLog('Setup Supplier', `Registrasi supplier/PBF baru: ${s.name} (${s.phone})`);
  };

  const handleUpdateSupplier = (s: Supplier) => {
    setSuppliers((prev) => {
      const next = prev.map((item) => (item.id === s.id ? s : item));
      persistSuppliersNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('suppliers', [s.id]);
      syncSupplierToSupabase(s)
        .then((res) => {
          if (res.needsTableSetup) setSuppliersNeedsTableSetup(true);
          if (res.success) confirmCloudSync('suppliers', [s.id]);
        })
        .catch(() => {});
    }
    addAuditLog('Setup Supplier', `Update data supplier/PBF: ${s.name} (${s.id})`);
  };

  const handleDeleteSupplier = (id: string) => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    const found = suppliersRef.current.find((item) => item.id === cleanId);
    markIdsDeleted('suppliers', [cleanId]);
    setSuppliers((prev) => {
      const next = prev.filter((item) => item.id !== cleanId);
      persistSuppliersNow(next);
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      deleteSupplierFromSupabase(cleanId)
        .then((res) => {
          if (res.needsTableSetup) setSuppliersNeedsTableSetup(true);
          if (res.success) confirmCloudDeletes('suppliers', [cleanId]);
        })
        .catch(() => {});
    } else {
      confirmCloudDeletes('suppliers', [cleanId]);
    }
    addAuditLog('Setup Supplier', `Hapus supplier/PBF: ${found?.name || cleanId}`);
  };

  const handleSyncSuppliersSupabase = async (): Promise<{
    success: boolean;
    count: number;
    error?: string;
    needsTableSetup?: boolean;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        count: suppliersRef.current.length,
        error: 'Mode Demo Sandbox aktif: Sinkronisasi cloud Supabase dinonaktifkan untuk menjaga isolasi data produksi.'
      };
    }

    const pendingDeletes = getPendingDeleteIds('suppliers');
    if (pendingDeletes.length > 0) {
      for (const delId of pendingDeletes) {
        const dRes = await deleteSupplierFromSupabase(delId).catch(() => ({
          success: false,
          needsTableSetup: false,
          error: undefined
        }));
        if (dRes.needsTableSetup) {
          setSuppliersNeedsTableSetup(true);
          return {
            success: false,
            count: suppliersRef.current.length,
            needsTableSetup: true,
            error: dRes.error
          };
        }
        if (dRes.success) confirmCloudDeletes('suppliers', [delId]);
      }
    }

    const fetchRes = await fetchSuppliersFromSupabase({ forceRefresh: true });
    if (fetchRes.needsTableSetup) {
      setSuppliersNeedsTableSetup(true);
      return {
        success: false,
        count: suppliersRef.current.length,
        needsTableSetup: true,
        error: fetchRes.error || 'Tabel supplier belum tersedia di database Supabase.'
      };
    }

    if (fetchRes.error) {
      return {
        success: false,
        count: suppliersRef.current.length,
        error: fetchRes.error
      };
    }

    setSuppliersNeedsTableSetup(false);
    const deletedSet = getDeletedIdsSet('suppliers');
    const pendingSyncSet = getPendingSyncIdsSet('suppliers');
    const syncedOnceBefore = hasCompletedInitialCloudSync('suppliers');
    const remoteAll = fetchRes.data || [];

    const stubbornIds = remoteAll.filter((s) => s.id && deletedSet.has(s.id)).map((s) => s.id);
    if (stubbornIds.length > 0) {
      await Promise.all(
        stubbornIds.map((sid) =>
          deleteSupplierFromSupabase(sid)
            .then((dRes) => {
              if (dRes.success) confirmCloudDeletes('suppliers', [sid]);
            })
            .catch(() => {})
        )
      );
    }

    const remoteClean = remoteAll.filter(
      (s) => s.id && !isDemoSupplierId(s.id) && !deletedSet.has(s.id)
    );
    const remoteIds = new Set(remoteClean.map((s) => s.id));
    const localValid = suppliersRef.current.filter(
      (s) => s.id && !isDemoSupplierId(s.id) && !deletedSet.has(s.id)
    );
    const localToUpload = localValid.filter(
      (s) => pendingSyncSet.has(s.id) || (!syncedOnceBefore && !remoteIds.has(s.id))
    );

    if (localToUpload.length > 0) {
      const seedRes = await seedSuppliersToSupabase(localToUpload);
      if (seedRes.needsTableSetup) {
        setSuppliersNeedsTableSetup(true);
        return {
          success: false,
          count: suppliersRef.current.length,
          needsTableSetup: true,
          error: seedRes.error
        };
      }
      if (seedRes.success) {
        confirmCloudSync(
          'suppliers',
          localToUpload.map((s) => s.id)
        );
      }
    }

    const mergedMap = new Map<string, Supplier>();
    remoteClean.forEach((s) => mergedMap.set(s.id, s));
    localToUpload.forEach((s) => {
      if (!mergedMap.has(s.id) || pendingSyncSet.has(s.id)) mergedMap.set(s.id, s);
    });
    const merged = Array.from(mergedMap.values());
    setSuppliers(merged);
    persistSuppliersNow(merged);
    markInitialCloudSyncCompleted('suppliers');
    addAuditLog('Setup Supplier', `Sinkronisasi manual data Supplier/PBF dengan Supabase (${merged.length} supplier)`);
    return { success: true, count: merged.length };
  };

  // Handler: Stock Opname Live Reconciliation (Batch & ED + Multi-Batch FEFO Auto-Adjust)
  const handleApplyStockOpname = (
    adjustments: {
      medicineId: string;
      medicineName: string;
      finalStock: number;
      difference: number;
      reason: string;
      systemStock?: number;
      hpp?: number;
      hppBesar?: number;
      hppUpdated?: boolean;
      sellPrice?: number;
      unit?: string;
      batchNo?: string;
      expDate?: string;
      batches?: {
        id?: string;
        batchNo: string;
        expDate: string;
        systemStock?: number;
        physicalStock?: number;
        stock?: number;
        difference?: number;
      }[];
    }[],
    notes?: string,
    customPetugas?: string,
    opnameKind: StockOpnameKind = 'PENYESUAIAN_STOK'
  ) => {
    const opnameOfficer = customPetugas || userName;
    const isStokAwalKind = opnameKind === 'STOK_AWAL';
    const opnameKindLabel = isStokAwalKind ? 'Stok Awal' : 'Penyesuaian Stok';
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const time = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const todayCompact = today.replace(/-/g, '');
    const refPrefix = `SO-${todayCompact}-`;
    const usedRefSuffixes = new Set<number>();
    const collectRefSuffix = (rn?: string) => {
      if (rn && rn.startsWith(refPrefix)) {
        const n = parseInt(rn.slice(refPrefix.length), 10);
        if (Number.isFinite(n) && n > 0) usedRefSuffixes.add(n);
      }
    };
    opnameRecordsRef.current.forEach((r) => collectRefSuffix(r.refNo));
    stockMutations.forEach((m) => collectRefSuffix(m.refNo));
    getDeletedOpnameRefsSet().forEach((rn) => collectRefSuffix(rn));
    let nextRefSeq = opnameRecordsRef.current.length + 1;
    while (usedRefSuffixes.has(nextRefSeq)) nextRefSeq += 1;
    const refNonce = Math.random().toString(36).slice(2, 4).toUpperCase();
    const refNo = `${refPrefix}${String(nextRefSeq).padStart(2, '0')}-${refNonce}`;
    const uniqueOpnameId = `OPN-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const newMutations: StockMutation[] = [];
    const opnameItems: StockOpnameItemRecord[] = [];
    const baseMedicines = medicinesRef.current.length > 0 ? medicinesRef.current : medicines;

    const nowIso = now.toISOString();
    const verifiedAtLabel = `${today} ${time} WIB`;

    // =========================================================================
    // TAHAP 1 (MAKER-CHECKER): Jika diinput oleh petugas yang BELUM memiliki
    // hak akses Verifikasi Stok Opname (APJ/Owner atau pegawai dengan izin ON),
    // simpan sebagai ajuan 'PENDING_VERIFICATION' (TIDAK mengubah stok/HPP/laporan
    // sampai diverifikasi & disetujui).
    // =========================================================================
    if (!canVerifyStockOpname) {
      // Guard anti-duplikat: abaikan item obat yang SUDAH memiliki ajuan PENDING_VERIFICATION aktif
      // agar tidak muncul pengajuan ganda untuk obat yang sama di antrean verifikasi APJ.
      const activePendingMedMap = buildPendingOpnameMedicineMap(opnameRecordsRef.current, {
        deletedIdsSet: getDeletedIdsSet('opname_records'),
        cancelledRefsSet: getCancelledOrDeletedOpnameRefsSet(stockMutationsRef.current)
      });
      const deduplicatedAdjustments = adjustments.filter((adj) => !activePendingMedMap[adj.medicineId]);
      if (deduplicatedAdjustments.length === 0) {
        addAuditLog(
          'Stok Opname (Cegah Duplikat)',
          `Ajuan Stok Opname oleh ${opnameOfficer} dilewati otomatis karena seluruh item obat (${adjustments.length} item) sudah berada dalam antrean Verifikasi APJ/Owner.`
        );
        return;
      }

      const pendingItems: StockOpnameItemRecord[] = deduplicatedAdjustments.map((adj) => {
        const med = baseMedicines.find((m) => m.id === adj.medicineId);
        const ratio = Math.max(1, Number(med?.rasioKonversi) || 1);
        const liveSystemStock = med
          ? Math.round(Number(med.stock) || 0)
          : Math.round(Number(adj.systemStock ?? adj.finalStock - adj.difference));
        const masterHppKecil = med ? Math.max(0, Math.round(Number(med.hpp) || 0)) : Math.max(0, Math.round(Number(adj.hpp) || 0));
        const masterHppBesar = med ? getMedicineMasterHppBesar(med) : Math.max(0, Math.round(masterHppKecil * ratio));
        const masterSellPrice = med ? Math.max(0, Math.round(Number(med.sellPrice) || 0)) : Math.max(0, Math.round(Number(adj.sellPrice) || 0));

        const proposedHppBesar =
          adj.hppBesar !== undefined
            ? Math.max(0, Math.round(adj.hppBesar))
            : adj.hpp !== undefined
            ? Math.max(0, Math.round(adj.hpp * ratio))
            : masterHppBesar;
        const proposedHppKecil =
          adj.hpp !== undefined
            ? Math.max(0, Math.round(adj.hpp))
            : Math.round(proposedHppBesar / ratio);
        const hppChangedByOfficer = Boolean(adj.hppUpdated) || Math.abs(proposedHppBesar - masterHppBesar) >= 1;

        let pendingBatches: StockOpnameBatchRecord[] | undefined;
        let physicalStockValue = Math.max(0, Math.round(Number(adj.finalStock) || 0));
        let primaryBatchNo = adj.batchNo ?? med?.batchNo ?? '-';
        let primaryExpDate = adj.expDate ?? med?.expDate ?? '';

        if (adj.batches && adj.batches.length > 0) {
          pendingBatches = adj.batches.map((b) => {
            const pStock = Math.max(0, Math.round(Number(b.physicalStock ?? b.stock ?? 0)));
            const sStock = Math.round(Number(b.systemStock ?? 0));
            return {
              id: b.id,
              batchNo: (b.batchNo || '').trim() || '-',
              expDate: (b.expDate || '').trim(),
              systemStock: sStock,
              submittedSystemStock: sStock,
              physicalStock: pStock,
              difference: pStock - sStock
            };
          });
          physicalStockValue = pendingBatches.reduce((sum, b) => sum + b.physicalStock, 0);
          primaryBatchNo = pendingBatches[0]?.batchNo || primaryBatchNo;
          primaryExpDate = pendingBatches[0]?.expDate || primaryExpDate;
        }

        const pureDiff = physicalStockValue - liveSystemStock;
        const unit = adj.unit ?? med?.satuanKecil ?? med?.unit ?? 'Unit';

        return {
          medicineId: adj.medicineId,
          medicineName: adj.medicineName || med?.name || 'Obat',
          unit,
          hpp: proposedHppKecil,
          hppBesar: proposedHppBesar,
          hppUpdated: hppChangedByOfficer,
          sellPrice: masterSellPrice,
          systemStock: liveSystemStock,
          submittedSystemStock: liveSystemStock,
          submittedHpp: masterHppKecil,
          submittedHppBesar: masterHppBesar,
          submittedSellPrice: masterSellPrice,
          physicalStock: physicalStockValue,
          difference: pureDiff,
          nominalDiffHpp: pureDiff * proposedHppKecil,
          nominalDiffSell: pureDiff * masterSellPrice,
          reason: adj.reason || 'Menunggu verifikasi APJ/Owner',
          batchNo: primaryBatchNo,
          expDate: primaryExpDate,
          batches: pendingBatches
        };
      });

      const matchCount = pendingItems.filter((i) => i.difference === 0).length;
      const surplusItems = pendingItems.filter((i) => i.difference > 0);
      const deficitItems = pendingItems.filter((i) => i.difference < 0);
      const totalSurplusNominal = surplusItems.reduce((acc, i) => acc + i.nominalDiffHpp, 0);
      const totalDeficitNominal = deficitItems.reduce((acc, i) => acc + Math.abs(i.nominalDiffHpp), 0);
      const netNominalDiff = totalSurplusNominal - totalDeficitNominal;

      const baseNotes = notes || `Ajuan Stok Opname (${opnameKindLabel}) — Menunggu Verifikasi APJ/Owner`;
      const formattedNotes = baseNotes.includes('[Jenis:')
        ? baseNotes
        : `[Jenis: ${opnameKindLabel}] ${baseNotes}`;

      const pendingRecord: StockOpnameRecord = {
        id: uniqueOpnameId,
        refNo,
        date: today,
        time: `${time} WIB`,
        petugas: opnameOfficer,
        branchId: currentBranch.id,
        branchName: currentBranch.name,
        opnameKind,
        approvalStatus: 'PENDING_VERIFICATION',
        submittedAtIso: nowIso,
        submittedBy: opnameOfficer,
        totalItemsCounted: pendingItems.length,
        matchCount,
        surplusCount: surplusItems.length,
        deficitCount: deficitItems.length,
        totalSurplusNominal,
        totalDeficitNominal,
        netNominalDiff,
        notes: formattedNotes,
        items: pendingItems
      };

      setOpnameRecords((prev) => {
        const next = [pendingRecord, ...prev.filter((r) => r.id !== pendingRecord.id)];
        persistOpnameNow(next);
        return next;
      });

      if (!isDemoActive && !isDemoMode()) {
        markIdsPendingSync('opname_records', [pendingRecord.id]);
        syncOpnameRecordToSupabase(pendingRecord)
          .then((res) => {
            if (res.needsTableSetup) setOpnameRecordsNeedsTableSetup(true);
            if (res.success) confirmCloudSync('opname_records', [pendingRecord.id]);
          })
          .catch((err) => console.warn('Supabase pending opname record sync error:', err));
      }

      const hppChangedCount = pendingItems.filter((i) => i.hppUpdated).length;
      addAuditLog(
        'Stok Opname (Ajuan Verifikasi)',
        `Petugas ${opnameOfficer} mengajukan Stok Opname #${refNo} [${opnameKindLabel}] (${pendingItems.length} item${
          hppChangedCount > 0 ? `, ${hppChangedCount} usulan ubah HPP` : ''
        }) ke antrean verifikasi APJ/Owner. Stok & laporan belum berubah.`
      );
      return;
    }

    // Atomic Case-B Commit Guard: if live stock in medicinesRef changed at the exact instant
    // between modal preview and commit (e.g. concurrent POS sale / Supabase realtime update),
    // automatically apply the last-instant delta via FEFO so POS sales are NEVER overwritten.
    const effectiveAdjustments = adjustments.map((adj) => {
      const liveMed = baseMedicines.find((m) => m.id === adj.medicineId);
      if (!liveMed || adj.systemStock === undefined) return adj;
      const liveNowStock = Math.round(Number(liveMed.stock) || 0);
      const commitDelta = liveNowStock - Math.round(Number(adj.systemStock) || 0);
      if (commitDelta === 0) return adj;

      if (adj.batches && adj.batches.length > 0) {
        const adjustedBatches = applyDeltaAcrossBatchesFEFO(
          adj.batches.map((b) => ({
            ...b,
            stock: Math.max(0, Math.round(Number(b.physicalStock ?? b.stock ?? 0)))
          })),
          commitDelta
        ).map((b) => ({
          ...b,
          physicalStock: b.stock,
          difference: b.stock - Math.round(Number(b.systemStock ?? 0))
        }));
        const nextFinal = adjustedBatches.reduce((sum, b) => sum + b.stock, 0);
        return {
          ...adj,
          systemStock: liveNowStock,
          finalStock: nextFinal,
          difference: nextFinal - liveNowStock,
          batches: adjustedBatches,
          reason: `${adj.reason} · Sinkronisasi instan saat posting (${commitDelta > 0 ? '+' : ''}${commitDelta})`
        };
      }

      const nextFinal = Math.max(0, Math.round(adj.finalStock) + commitDelta);
      return {
        ...adj,
        systemStock: liveNowStock,
        finalStock: nextFinal,
        difference: nextFinal - liveNowStock,
        reason: `${adj.reason} · Sinkronisasi instan saat posting (${commitDelta > 0 ? '+' : ''}${commitDelta})`
      };
    });

    // Precompute updated HPP, HNA Besar & Harga Jual (+%Markup) for any item whose HPP changed in Stok Opname
    const pricingUpdatesByMedId = new Map<
      string,
      ReturnType<typeof computeTierPricesFromHppBesar> & { targetHppBesar: number }
    >();
    effectiveAdjustments.forEach((adj) => {
      const med = baseMedicines.find((m) => m.id === adj.medicineId);
      if (!med) return;
      const ratio = Math.max(1, Number(med.rasioKonversi) || 1);
      const currentHppBesar = getMedicineMasterHppBesar(med);
      const targetHppBesar =
        adj.hppBesar !== undefined
          ? Math.max(0, Math.round(adj.hppBesar))
          : adj.hpp !== undefined
          ? Math.max(0, Math.round(adj.hpp * ratio))
          : currentHppBesar;
      if (adj.hppUpdated || Math.abs(targetHppBesar - currentHppBesar) >= 1) {
        const computed = computeTierPricesFromHppBesar(med, targetHppBesar);
        pricingUpdatesByMedId.set(med.id, {
          ...computed,
          targetHppBesar
        });
      }
    });

    effectiveAdjustments.forEach((adj, adjIdx) => {
      const med = baseMedicines.find((m) => m.id === adj.medicineId);
      const updatedPricing = pricingUpdatesByMedId.get(adj.medicineId);
      const hpp = updatedPricing ? updatedPricing.hpp : adj.hpp ?? med?.hpp ?? 0;
      const hppBesar = updatedPricing ? updatedPricing.targetHppBesar : adj.hppBesar;
      const sellPrice = updatedPricing ? updatedPricing.sellPrice : adj.sellPrice ?? med?.sellPrice ?? 0;
      const unit = adj.unit ?? med?.unit ?? 'Unit';
      const sysStock = adj.systemStock !== undefined ? adj.systemStock : adj.finalStock - adj.difference;
      const nominalDiffHpp = adj.difference * hpp;
      const nominalDiffSell = adj.difference * sellPrice;

      // Resolve batch & ED records for history and medicine master update
      let resolvedBatchResult: {
        batches: MedicineBatch[];
        stock: number;
        batchNo: string;
        expDate: string;
      } | null = null;

      let itemBatchRecords: StockOpnameBatchRecord[] | undefined;

      if (adj.batches && adj.batches.length > 0) {
        const rawBatches: MedicineBatch[] = adj.batches.map((b, idx) => ({
          id: b.id || `${adj.medicineId}-B${Date.now()}-${idx + 1}`,
          batchNo: (b.batchNo || '').trim() || '-',
          expDate: (b.expDate || '').trim(),
          stock: Math.max(0, Math.round(Number(b.physicalStock ?? b.stock ?? 0)))
        }));

        resolvedBatchResult = resolvePrimaryBatchAndStock(
          rawBatches,
          adj.batchNo || med?.batchNo || '-',
          adj.expDate || med?.expDate || '',
          true
        );

        itemBatchRecords = adj.batches.map((b) => {
          const pStock = Math.max(0, Math.round(Number(b.physicalStock ?? b.stock ?? 0)));
          const sStock = Math.round(Number(b.systemStock ?? 0));
          return {
            id: b.id,
            batchNo: (b.batchNo || '').trim() || '-',
            expDate: (b.expDate || '').trim(),
            systemStock: sStock,
            submittedSystemStock: sStock,
            physicalStock: pStock,
            difference: b.difference !== undefined ? b.difference : pStock - sStock
          };
        });
      } else if (adj.batchNo !== undefined || adj.expDate !== undefined) {
        const singleBatch: MedicineBatch[] = [
          {
            id: `${adj.medicineId}-B1`,
            batchNo: (adj.batchNo || med?.batchNo || '-').trim() || '-',
            expDate: (adj.expDate || med?.expDate || '').trim(),
            stock: Math.max(0, Math.round(adj.finalStock))
          }
        ];
        resolvedBatchResult = resolvePrimaryBatchAndStock(
          singleBatch,
          adj.batchNo || med?.batchNo || '-',
          adj.expDate || med?.expDate || '',
          true
        );
      }

      const finalStockValue = resolvedBatchResult ? resolvedBatchResult.stock : adj.finalStock;
      const finalBatchNo = resolvedBatchResult?.batchNo ?? adj.batchNo ?? med?.batchNo ?? '-';
      const finalExpDate = resolvedBatchResult?.expDate ?? adj.expDate ?? med?.expDate ?? '';
      const batchSummaryNote =
        itemBatchRecords && itemBatchRecords.length > 1
          ? `Multi-Batch (${itemBatchRecords.map((b) => `${b.batchNo} ED:${b.expDate || '-'} [${b.physicalStock}]`).join(', ')})`
          : `Batch: ${finalBatchNo} ED: ${finalExpDate || '-'}`;

      opnameItems.push({
        medicineId: adj.medicineId,
        medicineName: adj.medicineName || med?.name || 'Obat',
        unit,
        hpp,
        hppBesar,
        hppUpdated: Boolean(updatedPricing),
        sellPrice,
        systemStock: sysStock,
        submittedSystemStock: sysStock,
        physicalStock: finalStockValue,
        difference: adj.difference,
        nominalDiffHpp,
        nominalDiffSell,
        reason: adj.reason,
        batchNo: finalBatchNo,
        expDate: finalExpDate,
        batches: itemBatchRecords,
        ...(updatedPricing && med
          ? {
              previousHpp: med.hpp,
              previousHppBesar: getMedicineMasterHppBesar(med),
              previousHnaBesar: med.hnaBesar,
              previousSellPrice: med.sellPrice,
              previousSellPriceKlinik: med.sellPriceKlinik,
              previousSellPriceMitra: med.sellPriceMitra,
              previousMarkupReguler: med.markupReguler,
              previousMarkupKlinik: med.markupKlinik,
              previousMarkupMitra: med.markupMitra
            }
          : {})
      });

      const batchChanged =
        med &&
        (finalBatchNo !== (med.batchNo || '') ||
          finalExpDate !== (med.expDate || '') ||
          (resolvedBatchResult && resolvedBatchResult.batches.length !== (med.batches?.length || 1)));

      const opnameBatchDetails =
        itemBatchRecords && itemBatchRecords.length > 0
          ? (() => {
              const changed = itemBatchRecords.filter((b) => Number(b.difference) !== 0);
              const target = changed.length > 0 ? changed : itemBatchRecords;
              return target.map((b) => ({
                batchNo: (b.batchNo || '-').trim() || '-',
                expDate: (b.expDate || '').trim(),
                qty: isStokAwalKind
                  ? Number(b.physicalStock) || 0
                  : Math.abs(Number(b.difference) || 0) || Number(b.physicalStock) || 0
              }));
            })()
          : [
              {
                batchNo: (finalBatchNo || '-').trim() || '-',
                expDate: (finalExpDate || '').trim(),
                qty: isStokAwalKind ? finalStockValue : Math.abs(adj.difference)
              }
            ];

      if (isStokAwalKind) {
        if (finalStockValue > 0 || adj.difference !== 0 || batchChanged) {
          const inQty =
            sysStock === 0 || adj.difference === 0
              ? Math.max(0, finalStockValue)
              : adj.difference > 0
              ? adj.difference
              : 0;
          const outQty = adj.difference < 0 ? Math.abs(adj.difference) : 0;
          newMutations.push({
            id: `MUT-OPN-${Date.now()}-${adjIdx}-${Math.floor(Math.random() * 1000)}`,
            date: today,
            time: `${time} WIB`,
            medicineId: adj.medicineId,
            medicineName: adj.medicineName || med?.name || 'Obat',
            refNo,
            type: 'STOK_AWAL',
            inQty,
            outQty,
            balance: finalStockValue,
            ket: `Stok Awal (Stok Opname) · ${adj.reason} · ${batchSummaryNote}`,
            petugas: opnameOfficer,
            branchId: currentBranch.id,
            hpp,
            nominalDiff: nominalDiffHpp,
            batchNo: finalBatchNo || '-',
            expDate: finalExpDate || '',
            batchDetails: opnameBatchDetails
          });
        }
      } else if (adj.difference !== 0 || batchChanged) {
        newMutations.push({
          id: `MUT-OPN-${Date.now()}-${adjIdx}-${Math.floor(Math.random() * 1000)}`,
          date: today,
          time: `${time} WIB`,
          medicineId: adj.medicineId,
          medicineName: adj.medicineName || med?.name || 'Obat',
          refNo,
          type: 'STOK_OPNAME',
          inQty: adj.difference > 0 ? adj.difference : 0,
          outQty: adj.difference < 0 ? Math.abs(adj.difference) : 0,
          balance: finalStockValue,
          ket: `Penyesuaian Stok (Stok Opname) · ${adj.reason} · ${batchSummaryNote} (Nominal Selisih HPP: ${nominalDiffHpp >= 0 ? '+' : '-'}Rp ${Math.abs(nominalDiffHpp).toLocaleString('id-ID')})`,
          petugas: opnameOfficer,
          branchId: currentBranch.id,
          hpp,
          nominalDiff: nominalDiffHpp,
          batchNo: finalBatchNo || '-',
          expDate: finalExpDate || '',
          batchDetails: opnameBatchDetails
        });
      }
    });

    const updatedMedsToSync: Medicine[] = [];
    const nextMedicines = baseMedicines.map((med) => {
      const found = effectiveAdjustments.find((a) => a.medicineId === med.id);
      if (!found) return med;

      let nextStock = found.finalStock;
      let nextBatchNo = found.batchNo !== undefined ? found.batchNo : med.batchNo;
      let nextExpDate = found.expDate !== undefined ? found.expDate : med.expDate;
      let nextBatches = med.batches;

      if (found.batches && found.batches.length > 0) {
        const rawBatches: MedicineBatch[] = found.batches.map((b, idx) => ({
          id: b.id || `${med.id}-B${Date.now()}-${idx + 1}`,
          batchNo: (b.batchNo || '').trim() || '-',
          expDate: (b.expDate || '').trim(),
          stock: Math.max(0, Math.round(Number(b.physicalStock ?? b.stock ?? 0)))
        }));
        const resolved = resolvePrimaryBatchAndStock(
          rawBatches,
          found.batchNo || med.batchNo,
          found.expDate || med.expDate,
          true
        );
        nextStock = resolved.stock;
        nextBatchNo = resolved.batchNo;
        nextExpDate = resolved.expDate;
        nextBatches = resolved.batches;
      } else {
        const resolved = resolvePrimaryBatchAndStock(
          [
            {
              id: med.batches?.[0]?.id || `${med.id}-B1`,
              batchNo: nextBatchNo || '-',
              expDate: nextExpDate || '',
              stock: Math.max(0, Math.round(found.finalStock))
            }
          ],
          nextBatchNo,
          nextExpDate,
          true
        );
        nextStock = resolved.stock;
        nextBatchNo = resolved.batchNo;
        nextExpDate = resolved.expDate;
        nextBatches = resolved.batches;
      }

      const updatedPricing = pricingUpdatesByMedId.get(med.id);
      const stokAwalTimestamp = `${today} ${time} WIB`;

      // Aturan Stok Awal vs Stok Saat Ini:
      // 1) Stok Awal HANYA diperbarui jika jenis opname === 'STOK_AWAL' (bukan stok sistem, tidak terpengaruh penjualan/pembelian/penyesuaian stok).
      // 2) Stok Saat Ini (med.stock & b.stock) selalu diperbarui real-time oleh semua jenis stok opname (baik 'STOK_AWAL' maupun 'PENYESUAIAN_STOK').
      const finalBatchesForMed: MedicineBatch[] = isStokAwalKind
        ? nextBatches.map((b) => ({
            ...b,
            initialStock: b.stock
          }))
        : nextBatches.map((b) => {
            const matchedPrevBatch = (med.batches || []).find(
              (pb) =>
                (pb.batchNo || '').trim().toLowerCase() === (b.batchNo || '').trim().toLowerCase() &&
                (pb.expDate || '').trim() === (b.expDate || '').trim()
            );
            return matchedPrevBatch?.initialStock !== undefined
              ? { ...b, initialStock: matchedPrevBatch.initialStock }
              : b;
          });

      const stokAwalBatchesPayload = isStokAwalKind
        ? finalBatchesForMed.map((b) => ({
            batchNo: b.batchNo,
            expDate: b.expDate,
            qty: b.stock
          }))
        : undefined;

      if (isStokAwalKind) {
        saveLocalMedicineInitialStockMeta(med.id, {
          initialStock: nextStock,
          updatedAt: stokAwalTimestamp,
          updatedBy: opnameOfficer,
          refNo,
          batches: stokAwalBatchesPayload
        });
      }

      const updatedMed: Medicine = {
        ...med,
        stock: nextStock,
        batchNo: nextBatchNo,
        expDate: nextExpDate,
        batches: finalBatchesForMed,
        ...(isStokAwalKind
          ? {
              initialStock: nextStock,
              initialStockUpdatedAt: stokAwalTimestamp,
              initialStockUpdatedBy: opnameOfficer,
              initialStockRefNo: refNo,
              initialStockBatches: stokAwalBatchesPayload
            }
          : {}),
        ...(updatedPricing
          ? {
              hnaBesar: updatedPricing.hnaBesar,
              hpp: updatedPricing.hpp,
              sellPrice: updatedPricing.sellPrice,
              sellPriceKlinik: updatedPricing.sellPriceKlinik,
              sellPriceMitra: updatedPricing.sellPriceMitra,
              markupReguler: updatedPricing.markupReguler,
              markupKlinik: updatedPricing.markupKlinik,
              markupMitra: updatedPricing.markupMitra
            }
          : {})
      };
      updatedMedsToSync.push(updatedMed);
      return updatedMed;
    });

    const prevOpnameMedsById = new Map(medicinesRef.current.map((m) => [m.id, m]));
    medicinesRef.current = nextMedicines;
    setMedicines(nextMedicines);
    demoSetItem('latisha_medicines', JSON.stringify(nextMedicines));

    const changedPriceMedsOpname = updatedMedsToSync.filter((m) =>
      hasMedicinePricingChanged(prevOpnameMedsById.get(m.id), m)
    );
    if (changedPriceMedsOpname.length > 0) {
      syncPendingMitraOrdersRef.current?.(
        changedPriceMedsOpname,
        new Set(changedPriceMedsOpname.map((m) => m.id)),
        'Stok Opname Live'
      );
    }

    // Sync reconciled medicines (stock + Batch/ED + multi-batch) to Supabase in background
    updatedMedsToSync.forEach((m) => {
      syncMedicineWithTracking(m).catch((err) => console.warn('Supabase opname medicine sync error:', err));
    });

    if (newMutations.length > 0) {
      setStockMutations((prev) => [...newMutations, ...prev]);
      if (!isDemoActive && !isDemoMode()) {
        seedStockMutationsToSupabase(newMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase opname stock mutation sync error:', err));
      }
    }

    const matchCount = opnameItems.filter((i) => i.difference === 0).length;
    const surplusItems = opnameItems.filter((i) => i.difference > 0);
    const deficitItems = opnameItems.filter((i) => i.difference < 0);
    const totalSurplusNominal = surplusItems.reduce((acc, i) => acc + i.nominalDiffHpp, 0);
    const totalDeficitNominal = deficitItems.reduce((acc, i) => acc + Math.abs(i.nominalDiffHpp), 0);
    const netNominalDiff = totalSurplusNominal - totalDeficitNominal;

    const baseNotes = notes || `Rekonsiliasi Stok Opname Live (${opnameKindLabel} · Batch & ED FEFO)`;
    const formattedNotes = baseNotes.includes('[Jenis:')
      ? baseNotes
      : `[Jenis: ${opnameKindLabel}] ${baseNotes}`;

    const newOpnameRecord: StockOpnameRecord = {
      id: uniqueOpnameId,
      refNo,
      date: today,
      time: `${time} WIB`,
      petugas: opnameOfficer,
      branchId: currentBranch.id,
      branchName: currentBranch.name,
      opnameKind,
      approvalStatus: 'APPROVED',
      submittedAtIso: nowIso,
      submittedBy: opnameOfficer,
      verifiedBy: userName,
      verifiedAt: verifiedAtLabel,
      totalItemsCounted: opnameItems.length,
      matchCount,
      surplusCount: surplusItems.length,
      deficitCount: deficitItems.length,
      totalSurplusNominal,
      totalDeficitNominal,
      netNominalDiff,
      notes: formattedNotes,
      items: opnameItems
    };

    setOpnameRecords((prev) => {
      const next = [newOpnameRecord, ...prev.filter((r) => r.id !== newOpnameRecord.id)];
      persistOpnameNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('opname_records', [newOpnameRecord.id]);
      syncOpnameRecordToSupabase(newOpnameRecord)
        .then((res) => {
          if (res.needsTableSetup) setOpnameRecordsNeedsTableSetup(true);
          if (res.success) confirmCloudSync('opname_records', [newOpnameRecord.id]);
        })
        .catch((err) => console.warn('Supabase opname record sync error:', err));
    }

    addAuditLog(
      'Stok Opname',
      `Stok Opname #${refNo} [${opnameKindLabel}] disetujui & disimpan (${adjustments.length} item, Stok Master Obat & Kartu Stok Digital diperbarui, Selisih Bersih: ${netNominalDiff >= 0 ? '+' : '-'}Rp ${Math.abs(netNominalDiff).toLocaleString('id-ID')}) oleh ${opnameOfficer}`
    );
  };

  // =========================================================================
  // TAHAP 2 (MAKER-CHECKER): Persetujuan & Rekonsiliasi APJ/Owner
  // Menangani penjualan (-qty) & pembelian (+qty / batch baru) antara T1 & T2
  // =========================================================================
  const handleApprovePendingOpname = async (
    recordId: string,
    editedItems: StockOpnameItemRecord[],
    options?: {
      opnameKind?: StockOpnameKind;
      verificationNotes?: string;
    }
  ): Promise<{
    success: boolean;
    refNo?: string;
    appliedCount?: number;
    error?: string;
  }> => {
    if (!canVerifyStockOpname) {
      return {
        success: false,
        error: 'Akun Anda belum memiliki hak akses Verifikasi Stok Opname. Minta APJ / Owner mengaktifkan izin tersebut.'
      };
    }
    const verifierRoleLabel = isOwnerAdminRole(activeRole) ? 'APJ/Owner' : 'Verifikator';

    const cleanId = String(recordId || '').trim();
    const targetRec = opnameRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
    if (!targetRec) {
      return { success: false, error: 'Dokumen ajuan stok opname tidak ditemukan.' };
    }
    if (targetRec.approvalStatus !== 'PENDING_VERIFICATION') {
      return { success: false, error: 'Dokumen ini sudah diverifikasi sebelumnya.' };
    }

    const effectiveOpnameKind: StockOpnameKind = options?.opnameKind || targetRec.opnameKind || 'PENYESUAIAN_STOK';
    const isStokAwalKind = effectiveOpnameKind === 'STOK_AWAL';
    const opnameKindLabel = isStokAwalKind ? 'Stok Awal' : 'Penyesuaian Stok';
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const time = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const verifiedAtLabel = `${today} ${time} WIB`;
    const refNo = targetRec.refNo || targetRec.id;
    const baseMedicines = medicinesRef.current.length > 0 ? medicinesRef.current : medicines;

    const updatedMedsById = new Map<string, Medicine>();
    const newMutations: StockMutation[] = [];
    const finalApprovedItems: StockOpnameItemRecord[] = [];
    const sourceItems = editedItems.length > 0 ? editedItems : targetRec.items;

    sourceItems.forEach((editedItem, idx) => {
      const origItem =
        targetRec.items.find((it) => it.medicineId === editedItem.medicineId) || editedItem;
      const liveMed = baseMedicines.find((m) => m.id === editedItem.medicineId);

      const reconciled = reconcilePendingItemAgainstLiveMedicine(origItem, liveMed, {
        physicalStock: editedItem.physicalStock,
        hppBesar: editedItem.hppBesar,
        hppKecil: editedItem.hpp,
        batches: editedItem.batches
      });

      const updatedPricing =
        liveMed && reconciled.hppWillChangeMaster
          ? computeTierPricesFromHppBesar(liveMed, reconciled.proposedHppBesar)
          : null;

      const finalHpp = updatedPricing ? updatedPricing.hpp : reconciled.liveHppKecilNow;
      const finalHppBesar = updatedPricing ? reconciled.proposedHppBesar : reconciled.liveHppBesarNow;
      const finalSellPrice = updatedPricing
        ? updatedPricing.sellPrice
        : Math.max(0, Math.round(Number(liveMed?.sellPrice ?? editedItem.sellPrice ?? 0)));
      const unit = editedItem.unit || liveMed?.satuanKecil || liveMed?.unit || 'Unit';

      // Build reconciled FEFO batches preserving all post-submit sales AND new purchase batches
      let resolvedBatchResult: {
        batches: MedicineBatch[];
        stock: number;
        batchNo: string;
        expDate: string;
      } | null = null;
      let itemBatchRecords: StockOpnameBatchRecord[] | undefined;

      if (reconciled.effectiveBatches.length > 0) {
        const rawBatches: MedicineBatch[] = reconciled.effectiveBatches.map((b, bIdx) => ({
          id: b.id || `${editedItem.medicineId}-B${Date.now()}-${bIdx + 1}`,
          batchNo: (b.batchNo || '').trim() || '-',
          expDate: (b.expDate || '').trim(),
          stock: Math.max(0, Math.round(b.effectiveFinalStock))
        }));
        resolvedBatchResult = resolvePrimaryBatchAndStock(
          rawBatches,
          editedItem.batchNo || liveMed?.batchNo || '-',
          editedItem.expDate || liveMed?.expDate || '',
          true
        );
        itemBatchRecords = reconciled.effectiveBatches.map((b) => ({
          id: b.id,
          batchNo: b.batchNo,
          expDate: b.expDate,
          systemStock: b.liveSystemStockNow,
          submittedSystemStock: b.submittedSystemStock,
          physicalStock: b.effectiveFinalStock,
          difference: b.pureDifference
        }));
      } else if (liveMed) {
        const singleBatch: MedicineBatch[] = [
          {
            id: liveMed.batches?.[0]?.id || `${liveMed.id}-B1`,
            batchNo: (editedItem.batchNo || liveMed.batchNo || '-').trim() || '-',
            expDate: (editedItem.expDate || liveMed.expDate || '').trim(),
            stock: Math.max(0, Math.round(reconciled.effectiveFinalStock))
          }
        ];
        resolvedBatchResult = resolvePrimaryBatchAndStock(
          singleBatch,
          editedItem.batchNo || liveMed.batchNo || '-',
          editedItem.expDate || liveMed.expDate || '',
          true
        );
      }

      const finalStockValue = resolvedBatchResult
        ? resolvedBatchResult.stock
        : reconciled.effectiveFinalStock;
      const finalBatchNo = resolvedBatchResult?.batchNo ?? editedItem.batchNo ?? liveMed?.batchNo ?? '-';
      const finalExpDate = resolvedBatchResult?.expDate ?? editedItem.expDate ?? liveMed?.expDate ?? '';
      const pureDiff = reconciled.pureDifference;
      const nominalDiffHpp = pureDiff * finalHpp;
      const nominalDiffSell = pureDiff * finalSellPrice;

      const syncTag =
        reconciled.postSubmitDelta !== 0
          ? ` · Auto-Sinkron Pasca Ajuan (${reconciled.postSubmitDelta > 0 ? '+' : ''}${reconciled.postSubmitDelta}${
              reconciled.newPostSubmitBatchesCount > 0
                ? `, +${reconciled.newPostSubmitBatchesCount} batch pembelian baru dipertahankan`
                : ''
            })`
          : '';
      const reasonFinal = `${editedItem.reason || `Terverifikasi ${verifierRoleLabel}`}${syncTag} · Diverifikasi oleh ${userName}`;

      finalApprovedItems.push({
        medicineId: editedItem.medicineId,
        medicineName: editedItem.medicineName || liveMed?.name || 'Obat',
        unit,
        hpp: finalHpp,
        hppBesar: finalHppBesar,
        hppUpdated: Boolean(updatedPricing),
        sellPrice: finalSellPrice,
        systemStock: reconciled.liveSystemStockNow,
        submittedSystemStock: reconciled.submittedSystemStock,
        submittedHpp: reconciled.submittedHppKecil,
        submittedHppBesar: reconciled.submittedHppBesar,
        submittedSellPrice: origItem.submittedSellPrice ?? liveMed?.sellPrice ?? 0,
        postSubmitDelta: reconciled.postSubmitDelta,
        physicalStock: finalStockValue,
        difference: pureDiff,
        nominalDiffHpp,
        nominalDiffSell,
        reason: reasonFinal,
        batchNo: finalBatchNo,
        expDate: finalExpDate,
        batches: itemBatchRecords,
        ...(updatedPricing && liveMed
          ? {
              previousHpp: liveMed.hpp,
              previousHppBesar: getMedicineMasterHppBesar(liveMed),
              previousHnaBesar: liveMed.hnaBesar,
              previousSellPrice: liveMed.sellPrice,
              previousSellPriceKlinik: liveMed.sellPriceKlinik,
              previousSellPriceMitra: liveMed.sellPriceMitra,
              previousMarkupReguler: liveMed.markupReguler,
              previousMarkupKlinik: liveMed.markupKlinik,
              previousMarkupMitra: liveMed.markupMitra
            }
          : {})
      });

      if (liveMed) {
        const nextBatches = resolvedBatchResult?.batches || liveMed.batches || [];
        // Untuk STOK_AWAL: kolom rekap Stok Awal mencatat hasil hitung fisik opname (bukan stok setelah penjualan/pembelian),
        // sedangkan Stok Saat Ini (med.stock & b.stock) sudah memperhitungkan auto-sinkron penjualan/pembelian!
        const stokAwalQty = reconciled.verifiedPhysicalStock;
        const stokAwalBatchesPayload = isStokAwalKind
          ? (reconciled.effectiveBatches.filter((b) => !b.isNewPostSubmitBatch).length > 0
              ? reconciled.effectiveBatches
                  .filter((b) => !b.isNewPostSubmitBatch)
                  .map((b) => ({
                    batchNo: b.batchNo,
                    expDate: b.expDate,
                    qty: b.verifiedPhysicalStock
                  }))
              : [
                  {
                    batchNo: finalBatchNo,
                    expDate: finalExpDate,
                    qty: stokAwalQty
                  }
                ])
          : undefined;

        const finalBatchesForMed: MedicineBatch[] = isStokAwalKind
          ? nextBatches.map((b) => {
              const matchedInit = stokAwalBatchesPayload?.find(
                (sb) =>
                  sb.batchNo.trim().toLowerCase() === (b.batchNo || '').trim().toLowerCase() &&
                  sb.expDate.trim() === (b.expDate || '').trim()
              );
              return matchedInit ? { ...b, initialStock: matchedInit.qty } : b;
            })
          : nextBatches.map((b) => {
              const matchedPrevBatch = (liveMed.batches || []).find(
                (pb) =>
                  (pb.batchNo || '').trim().toLowerCase() === (b.batchNo || '').trim().toLowerCase() &&
                  (pb.expDate || '').trim() === (b.expDate || '').trim()
              );
              return matchedPrevBatch?.initialStock !== undefined
                ? { ...b, initialStock: matchedPrevBatch.initialStock }
                : b;
            });

        if (isStokAwalKind) {
          saveLocalMedicineInitialStockMeta(liveMed.id, {
            initialStock: stokAwalQty,
            updatedAt: verifiedAtLabel,
            updatedBy: `${targetRec.petugas} (Verif: ${userName})`,
            refNo,
            batches: stokAwalBatchesPayload
          });
        }

        const updatedMed: Medicine = {
          ...liveMed,
          stock: finalStockValue,
          batchNo: finalBatchNo,
          expDate: finalExpDate,
          batches: finalBatchesForMed,
          ...(isStokAwalKind
            ? {
                initialStock: stokAwalQty,
                initialStockUpdatedAt: verifiedAtLabel,
                initialStockUpdatedBy: `${targetRec.petugas} (Verif: ${userName})`,
                initialStockRefNo: refNo,
                initialStockBatches: stokAwalBatchesPayload
              }
            : {}),
          ...(updatedPricing
            ? {
                hnaBesar: updatedPricing.hnaBesar,
                hpp: updatedPricing.hpp,
                sellPrice: updatedPricing.sellPrice,
                sellPriceKlinik: updatedPricing.sellPriceKlinik,
                sellPriceMitra: updatedPricing.sellPriceMitra,
                markupReguler: updatedPricing.markupReguler,
                markupKlinik: updatedPricing.markupKlinik,
                markupMitra: updatedPricing.markupMitra
              }
            : {})
        };
        updatedMedsById.set(liveMed.id, updatedMed);

        const batchChanged =
          finalBatchNo !== (liveMed.batchNo || '') ||
          finalExpDate !== (liveMed.expDate || '') ||
          (resolvedBatchResult && resolvedBatchResult.batches.length !== (liveMed.batches?.length || 1));

        const batchSummaryNote =
          itemBatchRecords && itemBatchRecords.length > 1
            ? `Multi-Batch (${itemBatchRecords.map((b) => `${b.batchNo} ED:${b.expDate || '-'} [${b.physicalStock}]`).join(', ')})`
            : `Batch: ${finalBatchNo} ED: ${finalExpDate || '-'}`;

        const opnameBatchDetails =
          itemBatchRecords && itemBatchRecords.length > 0
            ? itemBatchRecords.map((b) => ({
                batchNo: (b.batchNo || '-').trim() || '-',
                expDate: (b.expDate || '').trim(),
                qty: isStokAwalKind
                  ? Number(b.physicalStock) || 0
                  : Math.abs(Number(b.difference) || 0) || Number(b.physicalStock) || 0
              }))
            : [
                {
                  batchNo: (finalBatchNo || '-').trim() || '-',
                  expDate: (finalExpDate || '').trim(),
                  qty: isStokAwalKind ? finalStockValue : Math.abs(pureDiff)
                }
              ];

        if (isStokAwalKind) {
          if (finalStockValue > 0 || pureDiff !== 0 || batchChanged) {
            const inQty =
              reconciled.submittedSystemStock === 0 || pureDiff === 0
                ? Math.max(0, reconciled.verifiedPhysicalStock)
                : pureDiff > 0
                ? pureDiff
                : 0;
            const outQty = pureDiff < 0 ? Math.abs(pureDiff) : 0;
            newMutations.push({
              id: `MUT-OPN-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
              date: today,
              time: `${time} WIB`,
              medicineId: liveMed.id,
              medicineName: liveMed.name,
              refNo,
              type: 'STOK_AWAL',
              inQty,
              outQty,
              balance: finalStockValue,
              ket: `Stok Awal (Stok Opname Terverifikasi ${verifierRoleLabel}) · ${reasonFinal} · ${batchSummaryNote}`,
              petugas: `${targetRec.petugas} (Verif: ${userName})`,
              branchId: targetRec.branchId || currentBranch.id,
              hpp: finalHpp,
              nominalDiff: nominalDiffHpp,
              batchNo: finalBatchNo || '-',
              expDate: finalExpDate || '',
              batchDetails: opnameBatchDetails
            });
          }
        } else if (pureDiff !== 0 || batchChanged) {
          newMutations.push({
            id: `MUT-OPN-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
            date: today,
            time: `${time} WIB`,
            medicineId: liveMed.id,
            medicineName: liveMed.name,
            refNo,
            type: 'STOK_OPNAME',
            inQty: pureDiff > 0 ? pureDiff : 0,
            outQty: pureDiff < 0 ? Math.abs(pureDiff) : 0,
            balance: finalStockValue,
            ket: `Penyesuaian Stok (Terverifikasi ${verifierRoleLabel}) · ${reasonFinal} · ${batchSummaryNote} (Nominal Selisih HPP: ${nominalDiffHpp >= 0 ? '+' : '-'}Rp ${Math.abs(nominalDiffHpp).toLocaleString('id-ID')})`,
            petugas: `${targetRec.petugas} (Verif: ${userName})`,
            branchId: targetRec.branchId || currentBranch.id,
            hpp: finalHpp,
            nominalDiff: nominalDiffHpp,
            batchNo: finalBatchNo || '-',
            expDate: finalExpDate || '',
            batchDetails: opnameBatchDetails
          });
        }
      }
    });

    const updatedMedsToSync = Array.from(updatedMedsById.values());
    if (updatedMedsToSync.length > 0) {
      const prevMedsMap = new Map(baseMedicines.map((m) => [m.id, m]));
      const nextMedicines = baseMedicines.map((m) => updatedMedsById.get(m.id) || m);
      medicinesRef.current = nextMedicines;
      setMedicines(nextMedicines);
      demoSetItem('latisha_medicines', JSON.stringify(nextMedicines));

      const changedPriceMeds = updatedMedsToSync.filter((m) =>
        hasMedicinePricingChanged(prevMedsMap.get(m.id), m)
      );
      if (changedPriceMeds.length > 0) {
        syncPendingMitraOrdersRef.current?.(
          changedPriceMeds,
          new Set(changedPriceMeds.map((m) => m.id)),
          `Verifikasi Stok Opname ${verifierRoleLabel}`
        );
      }

      updatedMedsToSync.forEach((m) => {
        syncMedicineWithTracking(m).catch((err) =>
          console.warn('Supabase approved opname medicine sync error:', err)
        );
      });
    }

    if (newMutations.length > 0) {
      setStockMutations((prev) => {
        const nextMuts = [...newMutations, ...prev];
        stockMutationsRef.current = nextMuts;
        try {
          demoSetItem('latisha_stock_mutations', JSON.stringify(nextMuts));
        } catch {}
        return nextMuts;
      });
      if (!isDemoActive && !isDemoMode()) {
        seedStockMutationsToSupabase(newMutations)
          .then((res) => {
            if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
          })
          .catch((err) => console.warn('Supabase approved opname mutation sync error:', err));
      }
    }

    const matchCount = finalApprovedItems.filter((i) => i.difference === 0).length;
    const surplusItems = finalApprovedItems.filter((i) => i.difference > 0);
    const deficitItems = finalApprovedItems.filter((i) => i.difference < 0);
    const totalSurplusNominal = surplusItems.reduce((acc, i) => acc + i.nominalDiffHpp, 0);
    const totalDeficitNominal = deficitItems.reduce((acc, i) => acc + Math.abs(i.nominalDiffHpp), 0);
    const netNominalDiff = totalSurplusNominal - totalDeficitNominal;

    const baseCleanNotes = options?.verificationNotes?.trim()
      ? `${targetRec.notes || ''} · Catatan ${verifierRoleLabel}: ${options.verificationNotes.trim()}`.trim()
      : targetRec.notes || `Terverifikasi ${verifierRoleLabel} (${opnameKindLabel})`;
    const normalizedNotes = baseCleanNotes.replace(/\[Jenis:\s*[^\]]+\]/i, `[Jenis: ${opnameKindLabel}]`);

    const approvedRecord: StockOpnameRecord = {
      ...targetRec,
      opnameKind: effectiveOpnameKind,
      approvalStatus: 'APPROVED',
      verifiedBy: userName,
      verifiedAt: verifiedAtLabel,
      rejectionReason: undefined,
      totalItemsCounted: finalApprovedItems.length,
      matchCount,
      surplusCount: surplusItems.length,
      deficitCount: deficitItems.length,
      totalSurplusNominal,
      totalDeficitNominal,
      netNominalDiff,
      notes: normalizedNotes.includes('[Jenis:') ? normalizedNotes : `[Jenis: ${opnameKindLabel}] ${normalizedNotes}`,
      items: finalApprovedItems
    };

    setOpnameRecords((prev) => {
      const next = prev.map((r) => (String(r.id).trim() === cleanId ? approvedRecord : r));
      persistOpnameNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('opname_records', [approvedRecord.id]);
      try {
        const syncRes = await syncOpnameRecordToSupabase(approvedRecord, 20000);
        if (syncRes.needsTableSetup) setOpnameRecordsNeedsTableSetup(true);
        if (syncRes.success) {
          confirmCloudSync('opname_records', [approvedRecord.id]);
        } else {
          console.warn('Supabase approved opname record sync warning:', syncRes.error);
        }
      } catch (err) {
        console.warn('Supabase approved opname record sync error:', err);
      }
    }

    const hppUpdatedCount = finalApprovedItems.filter((i) => i.hppUpdated).length;
    addAuditLog(
      'Verifikasi Stok Opname',
      `${verifierRoleLabel} (${userName}) menyetujui & menerapkan Stok Opname #${refNo} dari ${targetRec.petugas} [${opnameKindLabel}] (${finalApprovedItems.length} item${
        hppUpdatedCount > 0 ? `, ${hppUpdatedCount} HPP diperbarui` : ''
      }, Selisih Bersih: ${netNominalDiff >= 0 ? '+' : '-'}Rp ${Math.abs(netNominalDiff).toLocaleString('id-ID')})`
    );

    return {
      success: true,
      refNo,
      appliedCount: finalApprovedItems.length
    };
  };

  const handleRejectPendingOpname = async (
    recordId: string,
    rejectionReason: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (!canVerifyStockOpname) {
      return {
        success: false,
        error: 'Akun Anda belum memiliki hak akses Verifikasi Stok Opname. Minta APJ / Owner mengaktifkan izin tersebut.'
      };
    }
    const verifierRoleLabel = isOwnerAdminRole(activeRole) ? 'APJ/Owner' : 'Verifikator';

    const cleanId = String(recordId || '').trim();
    const cleanReason = String(rejectionReason || '').trim() || 'Perlu penghitungan ulang / pengecekan HPP oleh petugas';
    const targetRec = opnameRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
    if (!targetRec) {
      return { success: false, error: 'Dokumen ajuan stok opname tidak ditemukan.' };
    }
    if (targetRec.approvalStatus !== 'PENDING_VERIFICATION') {
      return { success: false, error: 'Dokumen ini tidak lagi berstatus menunggu verifikasi.' };
    }

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const time = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const rejectedRecord: StockOpnameRecord = {
      ...targetRec,
      approvalStatus: 'REJECTED',
      verifiedBy: userName,
      verifiedAt: `${today} ${time} WIB`,
      rejectionReason: cleanReason
    };

    setOpnameRecords((prev) => {
      const next = prev.map((r) => (String(r.id).trim() === cleanId ? rejectedRecord : r));
      persistOpnameNow(next);
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('opname_records', [rejectedRecord.id]);
      try {
        const syncRes = await syncOpnameRecordToSupabase(rejectedRecord, 20000);
        if (syncRes.needsTableSetup) setOpnameRecordsNeedsTableSetup(true);
        if (syncRes.success) {
          confirmCloudSync('opname_records', [rejectedRecord.id]);
        } else {
          console.warn('Supabase rejected opname record sync warning:', syncRes.error);
        }
      } catch (err) {
        console.warn('Supabase rejected opname record sync error:', err);
      }
    }

    addAuditLog(
      'Verifikasi Stok Opname',
      `${verifierRoleLabel} (${userName}) menolak ajuan Stok Opname #${targetRec.refNo} dari ${targetRec.petugas}. Alasan: ${cleanReason}`
    );

    return { success: true };
  };

  const handleToggleStaffVerifyOpnamePermission = (staffId: string, enabled: boolean) => {
    if (!isOwnerAdminRole(activeRole)) return;
    const targetStaff = staffList.find((s) => s.id === staffId);
    if (!targetStaff) return;
    const targetRoles = getStaffActiveRoles(targetStaff, targetStaff.role);
    if (targetRoles.some((r) => isOwnerAdminRole(r))) return;

    const currentEffectivePerms = resolveStaffEffectivePermissions(
      targetStaff,
      targetStaff.role,
      rolePermissions
    );
    const nextPermsSet = new Set(currentEffectivePerms);
    if (enabled) {
      nextPermsSet.add('inv-stok-opname-verifikasi');
      nextPermsSet.add('inv-stok-opname');
    } else {
      nextPermsSet.delete('inv-stok-opname-verifikasi');
    }

    const updatedStaff: Staff = {
      ...targetStaff,
      permissions: Array.from(nextPermsSet)
    };

    setStaffList((prev) => {
      const next = prev.map((s) => (s.id === staffId ? updatedStaff : s));
      saveStaffListLocally(next, { broadcast: true });
      return next;
    });

    if (!isDemoActive && !isDemoMode()) {
      markIdsPendingSync('staff', [updatedStaff.id]);
      syncStaffToSupabase(updatedStaff)
        .then((res) => {
          if (res.success) confirmCloudSync('staff', [updatedStaff.id]);
        })
        .catch((err) => console.warn('Supabase staff opname verification permission sync error:', err));
    }

    addAuditLog(
      'Hak Akses Verifikasi Stok Opname',
      `APJ/Owner (${userName}) mengatur hak akses Verifikasi Stok Opname untuk ${updatedStaff.name} (${updatedStaff.role}) menjadi ${enabled ? 'AKTIF (ON)' : 'NONAKTIF (OFF)'}.`
    );
  };

  const handleDeleteOpnameRecord = async (
    id: string,
    refNoHint?: string,
    recordSnapshot?: StockOpnameRecord
  ): Promise<{
    success?: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    reversedCount?: number;
    error?: string;
  }> => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { success: true, reversedCount: 0 };

    // Idempotency guard: prevent double-reversing stock if record was already deleted/cancelled
    if (getDeletedIdsSet('opname_records').has(cleanId)) {
      return { success: true, reversedCount: 0 };
    }

    const targetRec =
      recordSnapshot ||
      opnameRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
    const derivedLegacyRef = cleanId.startsWith('OPN-HIST-')
      ? cleanId.replace(/^OPN-HIST-[^_]*__/, '')
      : '';
    const cleanRefNo = String(targetRec?.refNo || refNoHint || derivedLegacyRef || '').trim();

    // Record persistent tombstone for ID and refNo BEFORE updating state/cloud
    markIdsDeleted('opname_records', [cleanId]);
    if (cleanRefNo) {
      markOpnameRefsDeleted([cleanRefNo]);
    }

    const wasAppliedToStock = !targetRec || isOpnameRecordApproved(targetRec);

    // Resolve opname items to reverse ONLY if record was actually APPROVED/applied to stock
    let itemsToReverse: StockOpnameItemRecord[] =
      wasAppliedToStock && Array.isArray(targetRec?.items) && targetRec.items.length > 0
        ? targetRec.items
        : [];

    if (wasAppliedToStock && itemsToReverse.length === 0 && cleanRefNo) {
      const matchedMuts = stockMutationsRef.current.filter(
        (m) =>
          String(m.refNo || '').trim() === cleanRefNo &&
          (m.type === 'STOK_OPNAME' || m.type === 'STOK_AWAL')
      );
      itemsToReverse = matchedMuts.map((m) => {
        const diff = (Number(m.inQty) || 0) - (Number(m.outQty) || 0);
        const hpp = Number(m.hpp) || 0;
        return {
          medicineId: m.medicineId,
          medicineName: m.medicineName,
          unit: 'Unit',
          hpp,
          sellPrice: 0,
          systemStock: Math.max(0, (Number(m.balance) || 0) - diff),
          physicalStock: Number(m.balance) || 0,
          difference: diff,
          nominalDiffHpp: diff * hpp,
          nominalDiffSell: 0,
          reason: m.ket,
          batchNo: m.batchNo,
          expDate: m.expDate
        };
      });
    }

    // Reverse stock, FEFO batches, Stok Awal & HPP/Harga Jual on live Master Obat (ONLY for APPROVED opnames)
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timeLabel = `${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB`;

    const baseMedicines = medicinesRef.current.length > 0 ? medicinesRef.current : medicines;
    const workingMedMap = new Map<string, Medicine>(baseMedicines.map((m) => [m.id, m]));
    const updatedMedsById = new Map<string, Medicine>();
    const reversalMutations: StockMutation[] = [];
    let hppRevertedCount = 0;

    const wasStokAwalOpname = wasAppliedToStock && isStokAwalOpnameRecord(targetRec);

    itemsToReverse.forEach((item, idx) => {
      const currentMed = workingMedMap.get(item.medicineId);
      if (!currentMed) return;

      const rev = reverseOpnameItemOnMedicine(currentMed, item);
      let nextMed: Medicine = rev.changed ? rev.updatedMed : currentMed;
      let medModified = rev.changed;
      let itemHppReverted = false;

      // Rollback HPP & Harga Jual jika opname ini sebelumnya mengubah HPP
      if (
        item.hppUpdated &&
        typeof item.previousHpp === 'number' &&
        Number.isFinite(item.previousHpp)
      ) {
        nextMed = {
          ...nextMed,
          hpp: item.previousHpp,
          ...(item.previousHnaBesar !== undefined ? { hnaBesar: item.previousHnaBesar } : {}),
          ...(item.previousSellPrice !== undefined ? { sellPrice: item.previousSellPrice } : {}),
          ...(item.previousSellPriceKlinik !== undefined
            ? { sellPriceKlinik: item.previousSellPriceKlinik }
            : {}),
          ...(item.previousSellPriceMitra !== undefined
            ? { sellPriceMitra: item.previousSellPriceMitra }
            : {}),
          ...(item.previousMarkupReguler !== undefined
            ? { markupReguler: item.previousMarkupReguler }
            : {}),
          ...(item.previousMarkupKlinik !== undefined
            ? { markupKlinik: item.previousMarkupKlinik }
            : {}),
          ...(item.previousMarkupMitra !== undefined
            ? { markupMitra: item.previousMarkupMitra }
            : {})
        };
        medModified = true;
        itemHppReverted = true;
        hppRevertedCount += 1;
      }

      // Jika riwayat yang dihapus/dibatalkan adalah opname jenis STOK_AWAL,
      // kembalikan kolom rekap Stok Awal obat ini ke transaksi STOK_AWAL sebelumnya (atau kosongkan jika belum ada)
      if (
        wasStokAwalOpname ||
        (cleanRefNo && String(currentMed.initialStockRefNo || '').trim() === cleanRefNo)
      ) {
        const prevStokAwalMeta = findLatestStokAwalMetaFromOpnameRecords(
          currentMed.id,
          opnameRecordsRef.current,
          cleanId,
          cleanRefNo
        );
        if (prevStokAwalMeta) {
          saveLocalMedicineInitialStockMeta(currentMed.id, prevStokAwalMeta);
          nextMed = {
            ...nextMed,
            initialStock: prevStokAwalMeta.initialStock,
            initialStockUpdatedAt: prevStokAwalMeta.updatedAt,
            initialStockUpdatedBy: prevStokAwalMeta.updatedBy,
            initialStockRefNo: prevStokAwalMeta.refNo,
            initialStockBatches: prevStokAwalMeta.batches
          };
        } else {
          saveLocalMedicineInitialStockMeta(currentMed.id, null);
          nextMed = {
            ...nextMed,
            initialStock: undefined,
            initialStockUpdatedAt: undefined,
            initialStockUpdatedBy: undefined,
            initialStockRefNo: undefined,
            initialStockBatches: undefined,
            batches: Array.isArray(nextMed.batches)
              ? nextMed.batches.map((b) => {
                  const { initialStock: _dropInit, ...restBatch } = b;
                  return restBatch;
                })
              : nextMed.batches
          };
        }
        medModified = true;
      }

      if (!medModified) return;

      workingMedMap.set(currentMed.id, nextMed);
      updatedMedsById.set(currentMed.id, nextMed);

      if (rev.changed && rev.actualDelta !== 0) {
        const hpp = Number(item.hpp ?? currentMed.hpp) || 0;
        const unit = item.unit || currentMed.satuanKecil || currentMed.unit || 'Unit';
        const nominalDiff = rev.actualDelta * hpp;
        const batchSummary =
          rev.reversedBatchDetails.length > 1
            ? `Multi-Batch (${rev.reversedBatchDetails
                .map((b) => `${b.batchNo} ED:${b.expDate || '-'} [${b.qty}]`)
                .join(', ')})`
            : `Batch: ${rev.primaryBatchNo} ED: ${rev.primaryExpDate || '-'}`;

        reversalMutations.push({
          id: `MUT-BTLOPN-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
          date: today,
          time: timeLabel,
          medicineId: currentMed.id,
          medicineName: item.medicineName || currentMed.name,
          refNo: cleanRefNo || cleanId,
          type: 'BATAL_OPNAME',
          inQty: rev.actualDelta > 0 ? rev.actualDelta : 0,
          outQty: rev.actualDelta < 0 ? Math.abs(rev.actualDelta) : 0,
          balance: rev.nextStock,
          ket: `Pembatalan / Penghapusan Riwayat Opname #${cleanRefNo || cleanId} (Stok disesuaikan ${
            rev.actualDelta > 0 ? '+' : ''
          }${rev.actualDelta} ${unit}: ${rev.prevStock} → ${rev.nextStock}${
            itemHppReverted ? ' · HPP & Harga Jual dikembalikan ke sebelum opname' : ''
          }) · ${batchSummary}`,
          petugas: userName,
          branchId: targetRec?.branchId || currentBranch.id,
          hpp,
          nominalDiff,
          batchNo: rev.primaryBatchNo,
          expDate: rev.primaryExpDate,
          batchDetails: rev.reversedBatchDetails
        });
      }
    });

    const updatedMedsToSync = Array.from(updatedMedsById.values());
    if (updatedMedsToSync.length > 0) {
      const nextMedicines = baseMedicines.map((m) => updatedMedsById.get(m.id) || m);
      medicinesRef.current = nextMedicines;
      setMedicines(nextMedicines);
      try {
        demoSetItem('latisha_medicines', JSON.stringify(nextMedicines));
      } catch {}
    }

    if (reversalMutations.length > 0) {
      setStockMutations((prev) => {
        const nextMuts = [...reversalMutations, ...prev];
        stockMutationsRef.current = nextMuts;
        try {
          demoSetItem('latisha_stock_mutations', JSON.stringify(nextMuts));
        } catch {}
        return nextMuts;
      });
    }

    setOpnameRecords((prev) => {
      const next = prev.filter((r) => String(r.id).trim() !== cleanId);
      persistOpnameNow(next);
      return next;
    });

    const reversedCount = updatedMedsToSync.length;
    addAuditLog(
      'Stok Opname',
      !wasAppliedToStock
        ? `Hapus ajuan stok opname belum disetujui ${cleanRefNo ? `#${cleanRefNo}` : `#${cleanId}`} (tanpa perubahan stok)`
        : `Batalkan & hapus riwayat stok opname ${cleanRefNo ? `#${cleanRefNo}` : `#${cleanId}`}${
            reversedCount > 0
              ? ` (Stok ${reversedCount} obat dikembalikan${
                  hppRevertedCount > 0 ? `, HPP ${hppRevertedCount} obat dipulihkan` : ''
                } & ${reversalMutations.length} mutasi BATAL_OPNAME dicatat)`
              : ' (Tanpa perubahan selisih stok)'
          }`
    );

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('opname_records', [cleanId]);
      return { success: true, isDemo: true, reversedCount };
    }

    // Real-time cloud sync: Master Obat stock & FEFO batches + Kartu Stok Digital BATAL_OPNAME mutations
    updatedMedsToSync.forEach((m) => {
      syncMedicineWithTracking(m).catch((err) =>
        console.warn('Supabase medicine stock revert after opname delete error:', err)
      );
    });

    if (reversalMutations.length > 0) {
      const mutIds = reversalMutations.map((m) => m.id).filter(Boolean);
      markIdsPendingSync('stock_mutations', mutIds);
      seedStockMutationsToSupabase(reversalMutations)
        .then((mutRes) => {
          if (mutRes.needsTableSetup) setStockMutationsNeedsTableSetup(true);
          if (mutRes.success) confirmCloudSync('stock_mutations', mutIds);
        })
        .catch((err) => console.warn('Supabase opname reversal mutation sync error:', err));
    }

    if (isDemoOpnameRecordId(cleanId) || cleanId.startsWith('OPN-HIST-')) {
      confirmCloudDeletes('opname_records', [cleanId]);
      return { success: true, reversedCount };
    }

    const res = await deleteOpnameRecordFromSupabase(cleanId).catch(
      (err): { success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string } => ({
        success: false,
        error: err?.message || String(err)
      })
    );
    if (res.needsTableSetup) {
      setOpnameRecordsNeedsTableSetup(true);
    }
    if (res.success) {
      confirmCloudDeletes('opname_records', [cleanId]);
    } else {
      console.warn('Supabase Opname delete pending replay:', res.error);
    }
    return { ...res, reversedCount };
  };

  // Handler: Export Backup JSON
  const handleExportBackup = () => {
    const backupData = {
      version: 'Latisha Farma Enterprise V8.0',
      timestamp: new Date().toISOString(),
      branches,
      medicines,
      patients,
      queue,
      onlineRegistrations,
      rmeRecords,
      prescriptions,
      transactions,
      purchaseInvoices,
      stockMutations,
      transfers,
      staffList,
      schedules,
      auditLogs,
      mitraList,
      suppliers
    };

    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backupData, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `Latisha_Farma_Backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();

    addAuditLog('Cloud Backup', 'Ekspor pencadangan data JSON berhasil diunduh.');
  };

  const handleAddSchedule = (sch: DutySchedule) => {
    setSchedules((prev) => {
      const next = [sch, ...prev];
      try {
        demoSetItem('latisha_schedules', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      enqueueScheduleUpsert(sch.id);
      syncScheduleToSupabase(sch)
        .then((res) => {
          if (res.success) {
            dequeueScheduleUpsert(sch.id);
          } else if (res.needsTableSetup) {
            setSchedulesNeedsTableSetup(true);
          }
        })
        .catch(() => {});
    }
    addAuditLog('Jadwal Petugas', `Menambah jadwal ${sch.staffName} (${sch.day} ${sch.startTime}-${sch.endTime} WIB)`);
  };

  const handleUpdateSchedule = (sch: DutySchedule) => {
    setSchedules((prev) => {
      const next = prev.map((item) => (item.id === sch.id ? sch : item));
      try {
        demoSetItem('latisha_schedules', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      enqueueScheduleUpsert(sch.id);
      syncScheduleToSupabase(sch)
        .then((res) => {
          if (res.success) {
            dequeueScheduleUpsert(sch.id);
          } else if (res.needsTableSetup) {
            setSchedulesNeedsTableSetup(true);
          }
        })
        .catch(() => {});
    }
    addAuditLog('Jadwal Petugas', `Update jadwal ${sch.staffName} (${sch.day} ${sch.startTime}-${sch.endTime} WIB)`);
  };

  const handleDeleteSchedule = (id: string) => {
    const found = schedulesRef.current.find((s) => s.id === id);
    setSchedules((prev) => {
      const next = prev.filter((s) => s.id !== id);
      try {
        demoSetItem('latisha_schedules', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (!isDemoActive && !isDemoMode()) {
      enqueueScheduleDelete(id);
      deleteScheduleFromSupabase(id)
        .then((res) => {
          if (res.success) {
            dequeueScheduleDelete(id);
          } else if (res.needsTableSetup) {
            setSchedulesNeedsTableSetup(true);
          }
        })
        .catch(() => {});
    }
    addAuditLog('Jadwal Petugas', `Menghapus jadwal ${found?.staffName || id}`);
  };

  const handleResetSchedules = () => {
    const defaultSchedules = INITIAL_DUTY_SCHEDULES;
    const defaultIds = new Set(defaultSchedules.map((s) => s.id));
    const existingToDelete = schedulesRef.current
      .map((s) => s.id)
      .filter((id) => id && !defaultIds.has(id));

    clearPendingScheduleOps();
    setSchedules(defaultSchedules);
    try {
      demoSetItem('latisha_schedules', JSON.stringify(defaultSchedules));
    } catch {}
    if (!isDemoActive && !isDemoMode()) {
      (async () => {
        for (const delId of existingToDelete) {
          await deleteScheduleFromSupabase(delId).catch(() => {});
        }
        await seedSchedulesToSupabase(defaultSchedules).catch(() => {});
      })();
    }
    addAuditLog('Jadwal Petugas', `Reset jadwal dokter & petugas apotek ke format default resmi klinik`);
  };

  const handleSyncSchedulesSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase dinonaktifkan.'
      };
    }

    try {
      const currentLocal = schedulesRef.current;
      const pendingOps = readPendingScheduleOps();
      const localById = new Map<string, DutySchedule>(currentLocal.map((s) => [s.id, s]));

      // 1. Flush pending deletes first so deleted schedules are permanently removed from Supabase
      const remainingDeletes: string[] = [];
      let hitTableSetup = false;
      let flushError: string | undefined;

      for (const delId of pendingOps.deletes) {
        const delRes = await deleteScheduleFromSupabase(delId);
        if (delRes.needsTableSetup) {
          hitTableSetup = true;
          remainingDeletes.push(delId);
        } else if (!delRes.success) {
          remainingDeletes.push(delId);
          flushError = flushError || delRes.error;
        }
      }

      // 2. Flush pending upserts (adds/updates made offline or pending)
      const pendingUpsertItems = pendingOps.upserts
        .map((id) => localById.get(id))
        .filter((s): s is DutySchedule => Boolean(s));
      let remainingUpserts = [...pendingOps.upserts];

      if (pendingUpsertItems.length > 0 && !hitTableSetup) {
        const upRes = await seedSchedulesToSupabase(pendingUpsertItems);
        if (upRes.needsTableSetup) {
          hitTableSetup = true;
        } else if (upRes.success) {
          const flushedIds = new Set(pendingUpsertItems.map((s) => s.id));
          remainingUpserts = remainingUpserts.filter((id) => !flushedIds.has(id));
        } else {
          flushError = flushError || upRes.error;
        }
      }

      writePendingScheduleOps({ upserts: remainingUpserts, deletes: remainingDeletes });

      if (hitTableSetup) {
        setSchedulesNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: `Tabel "${getSupabaseConfig().scheduleTable || 'schedules'}" belum dibuat di Supabase.`
        };
      }

      // 3. Pull authoritative cloud snapshot from Supabase (NEVER auto-reseed INITIAL_DUTY_SCHEDULES)
      const res = await fetchSchedulesFromSupabase({ forceRefresh: true, seedIfEmpty: false });
      setSchedulesNeedsTableSetup(Boolean(res.needsTableSetup));

      if (res.needsTableSetup) {
        return {
          success: false,
          needsTableSetup: true,
          error: res.error
        };
      }
      if (res.error || res.data === null) {
        return {
          success: false,
          error: res.error || flushError || 'Gagal mengambil data Jadwal dari Supabase.'
        };
      }

      const remoteList = res.data;
      const stillPendingDeleteSet = new Set(remainingDeletes);
      const stillPendingUpsertSet = new Set(remainingUpserts);

      // Reconcile authoritative cloud snapshot with any still-unsynced local mutations only
      const mergedMap = new Map<string, DutySchedule>();
      for (const s of remoteList) {
        if (!stillPendingDeleteSet.has(s.id)) {
          mergedMap.set(s.id, s);
        }
      }
      for (const upId of stillPendingUpsertSet) {
        const localItem = localById.get(upId);
        if (localItem && !stillPendingDeleteSet.has(upId)) {
          mergedMap.set(upId, localItem);
        }
      }

      const authoritativeList = Array.from(mergedMap.values());
      setSchedules(authoritativeList);
      try {
        demoSetItem('latisha_schedules', JSON.stringify(authoritativeList));
        demoSetItem(SCHEDULES_CLOUD_SYNCED_KEY, 'true');
      } catch {}
      markBootDomainSynced('schedules');

      return { success: true, count: authoritativeList.length };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Gagal menyinkronkan jadwal dengan Supabase.'
      };
    }
  };

  // ================================================================
  // LAPORAN MEDIS & MORBIDITAS — TWO-WAY SUPABASE HANDLERS
  // ================================================================
  const handleSaveMorbidityReport = async (
    report: MedicalMorbidityReportRecord
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    setMorbidityReports((prev) => {
      const exists = prev.some((r) => r.id === report.id);
      const next = exists
        ? prev.map((r) => (r.id === report.id ? report : r))
        : [report, ...prev];
      persistMorbidityReportsNow(next);
      return next;
    });
    addAuditLog(
      'Laporan Morbiditas',
      `Menyimpan arsip ${report.title} (${report.startDate} s.d. ${report.endDate})`
    );

    if (isDemoActive || isDemoMode()) {
      return {
        success: true,
        isDemo: true
      };
    }

    markIdsPendingSync('morbidity_reports', [report.id]);
    const res = await syncMorbidityReportToSupabase(report);
    if (res.needsTableSetup) {
      setMorbidityNeedsTableSetup(true);
    }
    if (res.success) {
      confirmCloudSync('morbidity_reports', [report.id]);
    }
    return res;
  };

  const handleDeleteMorbidityReport = async (
    id: string
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { success: true };
    const found = morbidityReportsRef.current.find((r) => r.id === cleanId);
    markIdsDeleted('morbidity_reports', [cleanId]);
    setMorbidityReports((prev) => {
      const next = prev.filter((r) => r.id !== cleanId);
      persistMorbidityReportsNow(next);
      return next;
    });
    addAuditLog(
      'Laporan Morbiditas',
      `Menghapus arsip laporan morbiditas ${found?.title || cleanId}`
    );

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('morbidity_reports', [cleanId]);
      return { success: true, isDemo: true };
    }

    const res = await deleteMorbidityReportFromSupabase(cleanId);
    if (res.needsTableSetup) {
      setMorbidityNeedsTableSetup(true);
    }
    if (res.success) {
      confirmCloudDeletes('morbidity_reports', [cleanId]);
    }
    return res;
  };

  // ================================================================
  // ARSIP e-RME (medical_records) — TWO-WAY TOMBSTONE-SAFE SUPABASE SYNC
  // ================================================================
  const handleSyncRmeSupabase = async (options?: {
    silentAudit?: boolean;
    forceFull?: boolean;
  }): Promise<{
    success: boolean;
    count?: number;
    uploadedCount?: number;
    deletedFlushedCount?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        count: rmeRecordsRef.current.length,
        error: 'Mode Demo aktif: Sinkronisasi cloud Supabase dinonaktifkan untuk melindungi database produksi.'
      };
    }

    // 1. Replay any pending cloud deletes FIRST so deleted RME records never reappear
    const pendingDeleteIds = getPendingDeleteIds('rme_records');
    if (pendingDeleteIds.length > 0) {
      const delRes = await deleteRmesFromSupabase(pendingDeleteIds);
      if (delRes.needsTableSetup) {
        setRmeNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: delRes.error || 'Tabel medical_records belum disiapkan atau terkendala RLS di Supabase.'
        };
      }
      if (delRes.success) {
        confirmCloudDeletes('rme_records', pendingDeleteIds);
      }
    }

    // 2. Pull authoritative rows from Supabase (sinkronisasi manual selalu rekonsiliasi penuh)
    const shouldForceFull = options?.forceFull ?? !options?.silentAudit;
    const res = await fetchRmeFromSupabase({ forceRefresh: true, forceFull: shouldForceFull });
    setRmeNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error || 'Tabel medical_records belum disiapkan atau terkendala RLS di Supabase.'
      };
    }
    if (res.error) {
      return {
        success: false,
        error: res.error
      };
    }

    const deletedSet = getDeletedIdsSet('rme_records');
    const pendingSyncSet = getPendingSyncIdsSet('rme_records');
    const remoteAll = res.data || [];

    // 3. Clean up any remote rows that were locally deleted
    const stubbornDeletedIds = remoteAll
      .filter((r) => r.id && deletedSet.has(String(r.id).trim()))
      .map((r) => String(r.id).trim());
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deleteRmesFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('rme_records', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (r) => r.id && !isDemoRmeId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const remoteIds = new Set(remoteClean.map((r) => String(r.id).trim()));
    const syncedOnceBefore = hasCompletedInitialCloudSync('rme_records');

    // 4. Only upload local records that are genuinely pending sync (or pre-initial-sync migration), never deleted rows
    const localValid = rmeRecordsRef.current.filter(
      (r) => r.id && !isDemoRmeId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const localToUpload = localValid.filter((r) => {
      const cleanId = String(r.id).trim();
      if (pendingSyncSet.has(cleanId)) return true;
      if (!syncedOnceBefore && !remoteIds.has(cleanId)) return true;
      return false;
    });

    let seedError: string | undefined;
    if (localToUpload.length > 0) {
      const seedRes = await seedRmeToSupabase(localToUpload);
      if (seedRes.needsTableSetup) {
        setRmeNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: seedRes.error || 'Tabel medical_records belum disiapkan di Supabase.'
        };
      }
      if (seedRes.success) {
        confirmCloudSync(
          'rme_records',
          localToUpload.map((r) => String(r.id).trim())
        );
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    // 5. Authoritative merge: re-read latest tombstones after awaits so concurrent deletes never reappear
    const latestDeletedSet = getDeletedIdsSet('rme_records');
    const map = new Map<string, RMERecord>();
    remoteClean.forEach((r) => {
      const cid = String(r.id).trim();
      if (cid && !latestDeletedSet.has(cid)) {
        map.set(cid, r);
      }
    });
    localToUpload.forEach((r) => {
      const cleanId = String(r.id).trim();
      if (cleanId && !latestDeletedSet.has(cleanId) && (!map.has(cleanId) || pendingSyncSet.has(cleanId))) {
        map.set(cleanId, r);
      }
    });

    const merged = Array.from(map.values());
    setRmeRecords(merged);
    persistRmeNow(merged);
    markInitialCloudSyncCompleted('rme_records');

    if (!options?.silentAudit) {
      addAuditLog(
        'Arsip e-RME',
        `Sinkronisasi 2-arah Riwayat Rekam Medis dengan Supabase (${merged.length} data).`
      );
    }

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return {
      success: true,
      count: merged.length,
      uploadedCount: localToUpload.length,
      deletedFlushedCount: pendingDeleteIds.length + stubbornDeletedIds.length
    };
  };

  const handleSyncMorbiditySupabase = async (): Promise<{
    success: boolean;
    rmeCount?: number;
    reportCount?: number;
    needsTableSetup?: boolean;
    needsRmeTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan.'
      };
    }

    const pendingDeleteMorbidIds = getPendingDeleteIds('morbidity_reports');
    if (pendingDeleteMorbidIds.length > 0) {
      for (const delId of pendingDeleteMorbidIds) {
        const dRes = await deleteMorbidityReportFromSupabase(delId).catch(() => ({ success: false }));
        if (dRes.success) confirmCloudDeletes('morbidity_reports', [delId]);
      }
    }

    const [rmeSyncRes, repRes] = await Promise.all([
      handleSyncRmeSupabase({ silentAudit: true }),
      fetchMorbidityReportsFromSupabase({ forceRefresh: true })
    ]);

    setRmeNeedsTableSetup(Boolean(rmeSyncRes.needsTableSetup));
    setMorbidityNeedsTableSetup(Boolean(repRes.needsTableSetup));

    const mergedRmeCount = rmeSyncRes.count ?? rmeRecordsRef.current.length;
    const rmeSeedError = !rmeSyncRes.success && !rmeSyncRes.needsTableSetup ? rmeSyncRes.error : undefined;

    let mergedRepCount = morbidityReportsRef.current.length;
    let repSeedError: string | undefined;

    if (!repRes.needsTableSetup && !repRes.error) {
      const deletedSet = getDeletedIdsSet('morbidity_reports');
      const pendingSyncSet = getPendingSyncIdsSet('morbidity_reports');
      const syncedOnceBefore = hasCompletedInitialCloudSync('morbidity_reports');
      const remoteAll = repRes.data || [];

      const stubbornIds = remoteAll.filter((r) => r.id && deletedSet.has(r.id)).map((r) => r.id);
      if (stubbornIds.length > 0) {
        await Promise.all(
          stubbornIds.map((sid) =>
            deleteMorbidityReportFromSupabase(sid)
              .then((dRes) => {
                if (dRes.success) confirmCloudDeletes('morbidity_reports', [sid]);
              })
              .catch(() => {})
          )
        );
      }

      const remoteRep = remoteAll.filter((r) => r.id && !deletedSet.has(r.id));
      const remoteRepIds = new Set(remoteRep.map((r) => r.id));
      const localValid = morbidityReportsRef.current.filter((r) => r.id && !deletedSet.has(r.id));
      const localToUpload = localValid.filter(
        (r) => pendingSyncSet.has(r.id) || (!syncedOnceBefore && !remoteRepIds.has(r.id))
      );

      if (localToUpload.length > 0) {
        const seedRepRes = await seedMorbidityReportsToSupabase(localToUpload);
        if (seedRepRes.success) {
          confirmCloudSync(
            'morbidity_reports',
            localToUpload.map((r) => r.id)
          );
        } else if (seedRepRes.error) {
          repSeedError = seedRepRes.error;
        }
      }

      const repMap = new Map<string, MedicalMorbidityReportRecord>();
      remoteRep.forEach((r) => repMap.set(r.id, r));
      localToUpload.forEach((r) => {
        if (!repMap.has(r.id) || pendingSyncSet.has(r.id)) repMap.set(r.id, r);
      });
      const mergedRep = Array.from(repMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      setMorbidityReports(mergedRep);
      persistMorbidityReportsNow(mergedRep);
      markInitialCloudSyncCompleted('morbidity_reports');
      mergedRepCount = mergedRep.length;
    }

    if (repRes.needsTableSetup || rmeSyncRes.needsTableSetup) {
      return {
        success: false,
        rmeCount: mergedRmeCount,
        reportCount: mergedRepCount,
        needsTableSetup: Boolean(repRes.needsTableSetup),
        needsRmeTableSetup: Boolean(rmeSyncRes.needsTableSetup),
        error: repRes.error || rmeSyncRes.error
      };
    }

    const anyErr = repRes.error || repSeedError || rmeSeedError;
    if (anyErr) {
      return {
        success: false,
        rmeCount: mergedRmeCount,
        reportCount: mergedRepCount,
        error: anyErr
      };
    }

    return {
      success: true,
      rmeCount: mergedRmeCount,
      reportCount: mergedRepCount
    };
  };

  // ================================================================
  // RIWAYAT & FAKTUR PENJUALAN — TWO-WAY SUPABASE SYNC HANDLER
  // ================================================================
  const handleSyncTransactionsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan.'
      };
    }

    // 1. Replay pending local deletions to Supabase FIRST before pulling
    const pendingDeleteIds = getPendingDeleteIds('transactions');
    if (pendingDeleteIds.length > 0) {
      const delRes = await deleteTransactionsFromSupabase(pendingDeleteIds);
      if (delRes.needsTableSetup) {
        setTransactionsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('transactions', pendingDeleteIds);
      }
    }

    const res = await fetchTransactionsFromSupabase({ forceRefresh: true });
    setTransactionsNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error
      };
    }

    if (res.error && (!res.data || res.data.length === 0)) {
      return {
        success: false,
        error: res.error
      };
    }

    const demoTrxIds = ['TRX-1001', 'TRX-1002', 'FPJ-202610-1003', 'TRX-1004'];
    const deletedSet = getDeletedIdsSet('transactions');
    const pendingSyncSet = getPendingSyncIdsSet('transactions');
    const remoteAll = res.data || [];

    const stubbornDeletedIds = remoteAll.filter((t) => deletedSet.has(t.id)).map((t) => t.id);
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deleteTransactionsFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('transactions', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (t) => t.id && !demoTrxIds.includes(t.id) && !deletedSet.has(t.id)
    );
    const localPendingUploads = transactionsRef.current.filter(
      (t) => t.id && !demoTrxIds.includes(t.id) && !deletedSet.has(t.id) && pendingSyncSet.has(t.id)
    );

    let seedError: string | undefined;
    if (localPendingUploads.length > 0) {
      const seedRes = await seedTransactionsToSupabase(localPendingUploads);
      if (seedRes.success) {
        confirmCloudSync('transactions', localPendingUploads.map((t) => t.id));
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const mergedMap = new Map<string, Transaction>();
    remoteClean.forEach((t) => mergedMap.set(t.id, t));
    localPendingUploads.forEach((t) => mergedMap.set(t.id, t));
    const merged = Array.from(mergedMap.values());
    setTransactions(merged);
    persistTransactionsNow(merged);
    markInitialCloudSyncCompleted('transactions');
    transactionsAuthoritativeRef.current = true;
    pruneFeeLedgerWithTransactions(merged, true);

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return { success: true, count: merged.length };
  };

  // ================================================================
  // KARTU STOK DIGITAL — TWO-WAY SUPABASE SYNC & ADJUSTMENT HANDLERS
  // ================================================================
  const handleAddManualStockMutation = async (params: {
    medicineId: string;
    adjustType: 'MASUK' | 'KELUAR';
    qty: number;
    ket: string;
    refNo?: string;
    batchNo?: string;
    expDate?: string;
  }): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    const med = medicines.find((m) => m.id === params.medicineId);
    if (!med) return { success: false, error: 'Obat tidak ditemukan.' };
    const cleanQty = Math.max(1, Math.round(Number(params.qty) || 0));

    let nextMedSnapshot: Medicine | null = null;
    let nextBalance = med.stock;
    let mutBatchNo = (params.batchNo || med.batchNo || '-').trim() || '-';
    let mutExpDate = (params.expDate || med.expDate || '').trim();
    let mutBatchDetails: { batchNo: string; expDate: string; qty: number }[] = [
      { batchNo: mutBatchNo, expDate: mutExpDate, qty: cleanQty }
    ];

    if (params.adjustType === 'MASUK') {
      const updated = addBatchStock(
        med,
        params.batchNo || med.batchNo,
        params.expDate || med.expDate,
        cleanQty
      );
      nextBalance = updated.stock;
      nextMedSnapshot = {
        ...med,
        stock: updated.stock,
        batchNo: updated.batchNo,
        expDate: updated.expDate,
        batches: updated.batches
      };
    } else {
      const allocated = allocateBatchesFEFO(med, cleanQty);
      nextBalance = allocated.stock;
      mutBatchNo = allocated.batchNo || med.batchNo || '-';
      mutExpDate = allocated.expDate || med.expDate || '';
      mutBatchDetails =
        allocated.allocations.length > 0
          ? allocated.allocations
          : [{ batchNo: mutBatchNo, expDate: mutExpDate, qty: cleanQty }];
      nextMedSnapshot = {
        ...med,
        stock: allocated.stock,
        batchNo: allocated.batchNo,
        expDate: allocated.expDate,
        batches: allocated.batches
      };
    }

    setMedicines((prev) =>
      prev.map((m) => (m.id === med.id && nextMedSnapshot ? nextMedSnapshot : m))
    );

    const now = new Date();
    const newMutation: StockMutation = {
      id: `MUT-ADJ-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
      date: now.toISOString().split('T')[0],
      time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      medicineId: med.id,
      medicineName: med.name,
      refNo: (params.refNo || '').trim() || `ADJ-${String(Date.now()).slice(-6)}`,
      type: 'PENYESUAIAN',
      inQty: params.adjustType === 'MASUK' ? cleanQty : 0,
      outQty: params.adjustType === 'KELUAR' ? cleanQty : 0,
      balance: nextBalance,
      ket: params.ket.trim() || `Penyesuaian stok ${params.adjustType === 'MASUK' ? 'masuk' : 'keluar'} manual`,
      petugas: userName,
      branchId: currentBranch.id,
      hpp: med.hpp || 0,
      batchNo: mutBatchNo,
      expDate: mutExpDate,
      batchDetails: mutBatchDetails
    };

    setStockMutations((prev) => {
      const next = [newMutation, ...prev];
      persistStockMutationsNow(next);
      return next;
    });
    addAuditLog(
      'Kartu Stok Digital',
      `Penyesuaian stok ${med.name} (${params.adjustType === 'MASUK' ? '+' : '-'}${cleanQty} ${med.unit}) · Saldo: ${nextBalance}. Ket: ${newMutation.ket}`
    );

    if (isDemoActive || isDemoMode()) {
      return { success: true, isDemo: true };
    }

    if (nextMedSnapshot) {
      syncMedicineWithTracking(nextMedSnapshot).catch((err) =>
        console.warn('Supabase medicine adjustment sync error:', err)
      );
    }

    markIdsPendingSync('stock_mutations', [newMutation.id]);
    const res = await syncStockMutationToSupabase(newMutation);
    if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
    if (res.needsBatchColumnMigration !== undefined) {
      setStockMutationsNeedsBatchMigration(Boolean(res.needsBatchColumnMigration));
    }
    if (res.success) {
      confirmCloudSync('stock_mutations', [newMutation.id]);
    }
    return res;
  };

  const handleDeleteStockMutations = async (idsToDelete: string[]) => {
    const cleanIds = Array.from(
      new Set((idsToDelete || []).map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) return { success: true };

    markIdsDeleted('stock_mutations', cleanIds);
    const idSet = new Set(cleanIds);

    setStockMutations((prev) => {
      const updated = prev.filter((m) => !idSet.has(m.id));
      try {
        demoSetItem('latisha_stock_mutations', JSON.stringify(updated));
      } catch {}
      return updated;
    });
    addAuditLog('Mutasi & Kartu Stok Digital', `Hapus ${cleanIds.length} catatan mutasi kartu stok`);

    if (isDemoActive || isDemoMode()) {
      confirmCloudDeletes('stock_mutations', cleanIds);
      return { success: true, isDemo: true };
    }

    const res = await deleteStockMutationsFromSupabase(cleanIds);
    if (res.needsTableSetup) setStockMutationsNeedsTableSetup(true);
    if (res.success) {
      confirmCloudDeletes('stock_mutations', cleanIds);
    }
    return res;
  };

  // ================================================================
  // MASTER DATA OBAT — TWO-WAY SUPABASE SYNC HANDLER
  // ================================================================
  const handleSyncMedicinesSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error:
          'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    try {
      const currentLocal = medicinesRef.current.filter(
        (m) => m.id && !(m.batchNo?.startsWith('BTC-202') && /^OBT-0(0[1-9]|10)$/.test(m.id))
      );
      const pendingOps = readPendingMedicineOps();
      const localById = new Map<string, Medicine>(currentLocal.map((m) => [m.id, m]));

      // 1. Flush pending deletes first so deleted items are removed from Supabase
      const remainingDeletes: string[] = [];
      let hitTableSetup = false;
      let flushError: string | undefined;

      for (const delId of pendingOps.deletes) {
        const delRes = await deleteMedicineFromSupabase(delId);
        if (delRes.needsTableSetup) {
          hitTableSetup = true;
          remainingDeletes.push(delId);
        } else if (!delRes.success) {
          remainingDeletes.push(delId);
          flushError = flushError || delRes.error;
        }
      }

      // 2. Flush pending upserts (adds/updates made while offline or pending)
      const pendingUpsertMeds = pendingOps.upserts
        .map((id) => localById.get(id))
        .filter((m): m is Medicine => Boolean(m));
      let remainingUpserts = [...pendingOps.upserts];

      if (pendingUpsertMeds.length > 0 && !hitTableSetup) {
        const upRes = await seedMedicinesToSupabase(pendingUpsertMeds);
        if (upRes.needsTableSetup) {
          hitTableSetup = true;
        } else if (upRes.success) {
          const flushedIds = new Set(pendingUpsertMeds.map((m) => m.id));
          remainingUpserts = remainingUpserts.filter((id) => !flushedIds.has(id));
        } else {
          flushError = flushError || upRes.error;
        }
      }

      writePendingMedicineOps({ upserts: remainingUpserts, deletes: remainingDeletes });

      if (hitTableSetup) {
        setMedicinesNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: `Tabel ${getSupabaseConfig().medicineTable || 'master_obat'} belum dibuat di Supabase.`
        };
      }

      // 3. Pull authoritative cloud snapshot from Supabase
      const res = await fetchMedicinesFromSupabase({ seedIfEmpty: false });
      setMedicinesNeedsTableSetup(Boolean(res.needsTableSetup));

      if (res.needsTableSetup) {
        return {
          success: false,
          needsTableSetup: true,
          error: res.error
        };
      }

      if (res.error || res.data === null) {
        return {
          success: false,
          error: res.error || flushError || 'Gagal mengambil data Master Obat dari Supabase.'
        };
      }

      const remoteList = res.data;
      const remoteIds = new Set(remoteList.map((m) => m.id));
      const hasSyncedBefore =
        typeof window !== 'undefined' &&
        demoGetItem(MEDICINES_CLOUD_SYNCED_KEY) === 'true';

      const stillPendingDeleteSet = new Set(remainingDeletes);
      const stillPendingUpsertSet = new Set(remainingUpserts);
      let finalCloudAndInitial = [...remoteList];

      // On first-ever cloud sync, upload any pre-existing local-only real medicines so nothing is lost
      if (!hasSyncedBefore) {
        const initialLocalOnly = currentLocal.filter(
          (m) => !remoteIds.has(m.id) && !stillPendingDeleteSet.has(m.id)
        );
        if (initialLocalOnly.length > 0) {
          const seedRes = await seedMedicinesToSupabase(initialLocalOnly);
          if (seedRes.success) {
            finalCloudAndInitial = [...remoteList, ...initialLocalOnly];
          } else if (seedRes.error) {
            flushError = flushError || seedRes.error;
          }
        }
      }

      // Reconcile cloud snapshot with any still-unsynced local mutations
      const mergedMap = new Map<string, Medicine>();
      for (const m of finalCloudAndInitial) {
        if (!stillPendingDeleteSet.has(m.id)) {
          mergedMap.set(m.id, m);
        }
      }
      for (const pendingId of stillPendingUpsertSet) {
        const localMed = localById.get(pendingId);
        if (localMed && !stillPendingDeleteSet.has(pendingId)) {
          mergedMap.set(pendingId, localMed);
        }
      }

      const prevMedsById = new Map(medicinesRef.current.map((m) => [m.id, m]));
      const normalized = normalizeUniqueMedicines(Array.from(mergedMap.values()));
      const changedPriceIds = new Set<string>();
      normalized.items.forEach((nextMed) => {
        const prevMed = prevMedsById.get(nextMed.id);
        if (prevMed && hasMedicinePricingChanged(prevMed, nextMed)) {
          changedPriceIds.add(nextMed.id);
        }
      });

      medicinesRef.current = normalized.items;
      setMedicines(normalized.items);

      if (changedPriceIds.size > 0) {
        syncPendingMitraOrdersRef.current?.(
          normalized.items,
          changedPriceIds,
          'Sinkronisasi Master Obat Supabase'
        );
      }

      if (normalized.reassigned.length > 0) {
        normalized.reassigned.forEach((m) => {
          syncMedicineWithTracking(m).catch(() => {});
        });
      }

      if (typeof window !== 'undefined') {
        try {
          demoSetItem(MEDICINES_CLOUD_SYNCED_KEY, 'true');
        } catch {}
      }

      // Activate Realtime channel if table just became ready
      if (!medicineChannelRef.current) {
        medicineChannelRef.current = subscribeMedicinesRealtime(
          (newMed) => {
            if (isDemoMode()) return;
            const prevMed = medicinesRef.current.find((m) => m.id === newMed.id);
            const priceChanged = Boolean(prevMed) && hasMedicinePricingChanged(prevMed, newMed);
            setMedicines((prev) => {
              const next = prev.some((m) => m.id === newMed.id)
                ? prev.map((m) => (m.id === newMed.id ? newMed : m))
                : normalizeUniqueMedicines([newMed, ...prev]).items;
              medicinesRef.current = next;
              return next;
            });
            if (priceChanged) {
              syncPendingMitraOrdersRef.current?.([newMed], new Set([newMed.id]), 'Realtime Master Obat');
            }
          },
          (updatedMed) => {
            if (isDemoMode()) return;
            const prevMed = medicinesRef.current.find((m) => m.id === updatedMed.id);
            const priceChanged = hasMedicinePricingChanged(prevMed, updatedMed);
            setMedicines((prev) => {
              const next = prev.some((m) => m.id === updatedMed.id)
                ? prev.map((m) => (m.id === updatedMed.id ? updatedMed : m))
              : normalizeUniqueMedicines([updatedMed, ...prev]).items;
              medicinesRef.current = next;
              return next;
            });
            if (priceChanged) {
              syncPendingMitraOrdersRef.current?.([updatedMed], new Set([updatedMed.id]), 'Realtime Master Obat');
            }
          },
          (delId) => {
            if (isDemoMode()) return;
            setMedicines((prev) => {
              const next = prev.filter((m) => m.id !== delId);
              medicinesRef.current = next;
              return next;
            });
          }
        );
      }

      if (flushError) {
        return { success: false, count: normalized.items.length, error: flushError };
      }

      return { success: true, count: normalized.items.length };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || String(err)
      };
    }
  };

  const handleSyncStockMutationsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    needsBatchColumnMigration?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    // 1. Flush pending cloud deletes so removed mutation rows stay deleted
    const pendingDeletes = getPendingDeleteIds('stock_mutations');
    if (pendingDeletes.length > 0) {
      const delRes = await deleteStockMutationsFromSupabase(pendingDeletes);
      if (delRes.needsTableSetup) {
        setStockMutationsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('stock_mutations', pendingDeletes);
      }
    }

    const res = await fetchStockMutationsFromSupabase({ forceRefresh: true });
    setStockMutationsNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.needsBatchColumnMigration !== undefined) {
      setStockMutationsNeedsBatchMigration(Boolean(res.needsBatchColumnMigration));
    }

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error
      };
    }

    if (res.error && (!res.data || res.data.length === 0)) {
      return {
        success: false,
        error: res.error
      };
    }

    const demoMutIds = ['MUT-01', 'MUT-02', 'MUT-03'];
    const deletedMutSet = getDeletedIdsSet('stock_mutations');
    const pendingSyncMutSet = getPendingSyncIdsSet('stock_mutations');
    const syncedOnceMut = hasCompletedInitialCloudSync('stock_mutations');

    // Enforce deletion tombstones if any deleted IDs still exist remotely
    const rawRemoteList = res.data || [];
    const stubbornDeletedRemoteIds = rawRemoteList
      .filter((m) => deletedMutSet.has(m.id))
      .map((m) => m.id);
    if (stubbornDeletedRemoteIds.length > 0) {
      const dRes = await deleteStockMutationsFromSupabase(stubbornDeletedRemoteIds).catch(() => ({
        success: false
      }));
      if (dRes.success) confirmCloudDeletes('stock_mutations', stubbornDeletedRemoteIds);
    }

    const remoteList = rawRemoteList.filter(
      (m) => m.id && !demoMutIds.includes(m.id) && !deletedMutSet.has(m.id)
    );
    const remoteById = new Map(remoteList.map((m) => [m.id, m]));

    const validLocal = stockMutationsRef.current.filter(
      (m) => m.id && !demoMutIds.includes(m.id) && !deletedMutSet.has(m.id)
    );
    const localOnly = validLocal.filter(
      (m) => pendingSyncMutSet.has(m.id) || (!syncedOnceMut && !remoteById.has(m.id))
    );
    const enrichedToBackfill = !res.needsBatchColumnMigration
      ? validLocal.filter((localM) => {
          const remoteM = remoteById.get(localM.id);
          if (!remoteM) return false;
          const localHasBatch = Boolean(
            (localM.batchNo && localM.batchNo !== '-') ||
            localM.expDate ||
            (localM.batchDetails && localM.batchDetails.length > 0)
          );
          const remoteHasBatch = Boolean(
            (remoteM.batchNo && remoteM.batchNo !== '-') ||
            remoteM.expDate ||
            (remoteM.batchDetails && remoteM.batchDetails.length > 0)
          );
          return localHasBatch && !remoteHasBatch;
        })
      : [];

    const toUpload = [...localOnly, ...enrichedToBackfill];
    let seedError: string | undefined;
    let detectedBatchMigration = Boolean(res.needsBatchColumnMigration);
    if (toUpload.length > 0) {
      const seedRes = await seedStockMutationsToSupabase(toUpload);
      if (seedRes.needsBatchColumnMigration) detectedBatchMigration = true;
      if (seedRes.success) {
        confirmCloudSync(
          'stock_mutations',
          toUpload.map((m) => m.id)
        );
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }
    setStockMutationsNeedsBatchMigration(detectedBatchMigration);

    const mergedMap = new Map<string, StockMutation>();
    remoteList.forEach((remoteM) => {
      const localMatch = validLocal.find((l) => l.id === remoteM.id);
      mergedMap.set(remoteM.id, mergeStockMutationWithBatchPreserve(localMatch, remoteM));
    });
    localOnly.forEach((localM) => {
      if (!mergedMap.has(localM.id) || pendingSyncMutSet.has(localM.id)) {
        mergedMap.set(localM.id, localM);
      }
    });
    const merged = Array.from(mergedMap.values());
    setStockMutations(merged);
    persistStockMutationsNow(merged);
    markInitialCloudSyncCompleted('stock_mutations');

    if (seedError) {
      return {
        success: false,
        count: merged.length,
        needsBatchColumnMigration: detectedBatchMigration,
        error: seedError
      };
    }
    return {
      success: true,
      count: merged.length,
      needsBatchColumnMigration: detectedBatchMigration
    };
  };

  // ================================================================
  // PEMERIKSAAN & CEK LAB — TWO-WAY TOMBSTONE-SAFE SUPABASE SYNC HANDLER
  // ================================================================
  const handleSyncLabRecordsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    // 1. Replay pending cloud deletes FIRST
    const pendingDeleteIds = getPendingDeleteIds('lab_records');
    if (pendingDeleteIds.length > 0) {
      const delRes = await deleteLabRecordsFromSupabase(pendingDeleteIds);
      if (delRes.needsTableSetup) {
        setLabRecordsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('lab_records', pendingDeleteIds);
      }
    }

    const res = await fetchLabRecordsFromSupabase({ forceRefresh: true });
    setLabRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error
      };
    }

    if (res.error || res.data === null) {
      return {
        success: false,
        error: res.error || 'Gagal mengambil data Cek Lab dari Supabase.'
      };
    }

    const deletedSet = getDeletedIdsSet('lab_records');
    const pendingSyncSet = getPendingSyncIdsSet('lab_records');
    const syncedOnceBefore = hasCompletedInitialCloudSync('lab_records');
    const remoteAll = res.data || [];

    const stubbornDeletedIds = remoteAll
      .filter((r) => r.id && deletedSet.has(String(r.id).trim()))
      .map((r) => String(r.id).trim());
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deleteLabRecordsFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('lab_records', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (r) => r.id && !isDemoLabRecordId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const remoteIds = new Set(remoteClean.map((r) => String(r.id).trim()));
    const localValid = labRecordsRef.current.filter(
      (r) => r.id && !isDemoLabRecordId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const localToUpload = localValid.filter((r) => {
      const cleanId = String(r.id).trim();
      if (pendingSyncSet.has(cleanId)) return true;
      if ((!syncedOnceBefore || remoteClean.length === 0) && !remoteIds.has(cleanId)) return true;
      return false;
    });

    let seedError: string | undefined;
    if (localToUpload.length > 0) {
      const seedRes = await seedLabRecordsToSupabase(localToUpload);
      if (seedRes.success) {
        confirmCloudSync(
          'lab_records',
          localToUpload.map((r) => String(r.id).trim())
        );
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const mergedMap = new Map<string, LabTestRecord>();
    remoteClean.forEach((r) => mergedMap.set(String(r.id).trim(), r));
    localToUpload.forEach((r) => {
      const cleanId = String(r.id).trim();
      if (!mergedMap.has(cleanId) || pendingSyncSet.has(cleanId)) {
        mergedMap.set(cleanId, r);
      }
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
    );
    setLabRecords(merged);
    persistLabRecordsNow(merged);
    markInitialCloudSyncCompleted('lab_records');

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return { success: true, count: merged.length };
  };

  // ================================================================
  // RIWAYAT STOK OPNAME — TWO-WAY TOMBSTONE-SAFE SUPABASE SYNC HANDLER
  // ================================================================
  const handleSyncOpnameRecordsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    // 1. Replay pending cloud deletes FIRST so deleted opname records never reappear
    const pendingDeleteIds = getPendingDeleteIds('opname_records');
    if (pendingDeleteIds.length > 0) {
      const delRes = await deleteOpnameRecordsFromSupabase(pendingDeleteIds);
      if (delRes.needsTableSetup) {
        setOpnameRecordsNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: delRes.error
        };
      }
      if (delRes.success) {
        confirmCloudDeletes('opname_records', pendingDeleteIds);
      }
    }

    // 2. Pull authoritative rows from Supabase
    const res = await fetchOpnameRecordsFromSupabase({ forceRefresh: true });
    setOpnameRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error
      };
    }

    if (res.error || res.data === null) {
      return {
        success: false,
        error: res.error || 'Gagal mengambil data Riwayat Opname dari Supabase.'
      };
    }

    const deletedSet = getDeletedIdsSet('opname_records');
    const pendingSyncSet = getPendingSyncIdsSet('opname_records');
    const remoteAll = res.data || [];

    // 3. Clean up any remote rows that were locally deleted
    const stubbornDeletedIds = remoteAll
      .filter((r) => r.id && deletedSet.has(String(r.id).trim()))
      .map((r) => String(r.id).trim());
    if (stubbornDeletedIds.length > 0) {
      const cleanupRes = await deleteOpnameRecordsFromSupabase(stubbornDeletedIds);
      if (cleanupRes.success) {
        confirmCloudDeletes('opname_records', stubbornDeletedIds);
      }
    }

    const remoteClean = remoteAll.filter(
      (r) => r.id && !isDemoOpnameRecordId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const remoteById = new Map<string, StockOpnameRecord>();
    remoteClean.forEach((r) => {
      const cid = String(r.id).trim();
      remoteById.set(cid, resolveAuthoritativeOpnameRecord(remoteById.get(cid), r));
    });
    const syncedOnceBefore = hasCompletedInitialCloudSync('opname_records');

    // 4. Only upload local records that are genuinely pending sync AND won't regress remote APPROVED/REJECTED rows
    const localValid = opnameRecordsRef.current.filter(
      (r) => r.id && !isDemoOpnameRecordId(r.id) && !deletedSet.has(String(r.id).trim())
    );
    const stalePendingIdsToClear: string[] = [];
    const localToUpload = localValid.filter((r) => {
      const cleanId = String(r.id).trim();
      const remoteMatch = remoteById.get(cleanId);
      if (pendingSyncSet.has(cleanId)) {
        if (shouldSkipLocalOpnameUpload(r, remoteMatch)) {
          stalePendingIdsToClear.push(cleanId);
          return false;
        }
        return true;
      }
      if (!syncedOnceBefore && !remoteMatch) return true;
      return false;
    });

    if (stalePendingIdsToClear.length > 0) {
      confirmCloudSync('opname_records', stalePendingIdsToClear);
    }

    let seedError: string | undefined;
    if (localToUpload.length > 0) {
      const seedRes = await seedOpnameRecordsToSupabase(localToUpload);
      if (seedRes.needsTableSetup) {
        setOpnameRecordsNeedsTableSetup(true);
        return {
          success: false,
          needsTableSetup: true,
          error: seedRes.error
        };
      }
      if (seedRes.success) {
        confirmCloudSync(
          'opname_records',
          localToUpload.map((r) => String(r.id).trim())
        );
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    // 5. Authoritative monotonic merge: APPROVED/REJECTED can NEVER regress back to PENDING_VERIFICATION
    const mergedMap = new Map<string, StockOpnameRecord>(remoteById);
    localToUpload.forEach((r) => {
      const cleanId = String(r.id).trim();
      mergedMap.set(cleanId, resolveAuthoritativeOpnameRecord(mergedMap.get(cleanId), r));
    });
    localValid.forEach((r) => {
      const cleanId = String(r.id).trim();
      if (isTerminalOpnameRecord(r) && mergedMap.has(cleanId)) {
        mergedMap.set(cleanId, resolveAuthoritativeOpnameRecord(mergedMap.get(cleanId), r));
      }
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
    );
    setOpnameRecords(merged);
    persistOpnameNow(merged);
    markInitialCloudSyncCompleted('opname_records');

    // Ensure Realtime subscription is active once table is verified
    if (!opnameChannelRef.current) {
      const applyRealtimeOpnameRecord = (incomingRec: StockOpnameRecord) => {
        const cleanId = String(incomingRec?.id || '').trim();
        if (!cleanId || isDemoMode() || isDemoOpnameRecordId(cleanId)) return;
        if (getDeletedIdsSet('opname_records').has(cleanId)) return;
        if (isTerminalOpnameRecord(incomingRec)) {
          confirmCloudSync('opname_records', [cleanId]);
        }
        setOpnameRecords((prev) => {
          const existing = prev.find((r) => String(r.id).trim() === cleanId);
          const resolved = resolveAuthoritativeOpnameRecord(existing, incomingRec);
          const next = (existing
            ? prev.map((r) => (String(r.id).trim() === cleanId ? resolved : r))
            : [resolved, ...prev]
          ).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
          persistOpnameNow(next);
          return next;
        });
      };
      opnameChannelRef.current = subscribeOpnameRecordsRealtime(
        applyRealtimeOpnameRecord,
        applyRealtimeOpnameRecord,
        (delId) => {
          const cleanId = String(delId || '').trim();
          if (!cleanId || isDemoMode()) return;
          const deletedObj = opnameRecordsRef.current.find((r) => String(r.id).trim() === cleanId);
          if (deletedObj?.refNo) markOpnameRefsDeleted([deletedObj.refNo]);
          recordRemoteDeletedId('opname_records', cleanId);
          setOpnameRecords((prev) => {
            const next = prev.filter((r) => String(r.id).trim() !== cleanId);
            persistOpnameNow(next);
            return next;
          });
        }
      );
    }

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return { success: true, count: merged.length };
  };

  // ================================================================
  // DEFECTA & RIWAYAT SURAT PESANAN — TWO-WAY SUPABASE SYNC HANDLERS
  // ================================================================
  const handleSavePurchaseOrder = async (
    po: PurchaseOrder,
    options?: { skipAudit?: boolean }
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    const currentExisting = purchaseOrdersRef.current.find((item) => item.id === po.id);
    const enrichedPo: PurchaseOrder = {
      ...po,
      branchId: po.branchId || currentExisting?.branchId || currentBranch?.id || 'BR-01',
      petugas: po.petugas || currentExisting?.petugas || userName,
      createdAt: po.createdAt || currentExisting?.createdAt || new Date().toISOString(),
      updatedAt: po.updatedAt || new Date().toISOString()
    };

    purchaseOrdersMutationEpochRef.current += 1;
    if (!isDemoActive && !isDemoMode() && !isDemoPurchaseOrderId(enrichedPo.id)) {
      markIdsPendingSync('purchase_orders', [enrichedPo.id]);
    }

    const isUpdate = Boolean(currentExisting);
    const nextList = isUpdate
      ? purchaseOrdersRef.current.map((item) => (item.id === enrichedPo.id ? enrichedPo : item))
      : [enrichedPo, ...purchaseOrdersRef.current];

    setPurchaseOrders(nextList);
    persistPurchaseOrdersNow(nextList);

    if (!options?.skipAudit) {
      addAuditLog(
        'Surat Pesanan (SP)',
        `${isUpdate ? 'Pembaruan' : 'Pembuatan'} PO #${enrichedPo.poNumber} ke ${enrichedPo.supplierName} (${enrichedPo.items.length} item, status: ${enrichedPo.status})`
      );
    }

    if (isDemoActive || isDemoMode() || isDemoPurchaseOrderId(enrichedPo.id)) {
      return { success: true, isDemo: true };
    }

    const res = await syncPurchaseOrderToSupabase(enrichedPo);
    setPurchaseOrdersNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.success) {
      // Only confirm cloud sync if a newer local edit wasn't made while this save request was in flight
      const latestInState = purchaseOrdersRef.current.find((item) => item.id === enrichedPo.id);
      if (!latestInState || !isNewerIsoTimestamp(latestInState.updatedAt, enrichedPo.updatedAt)) {
        confirmCloudSync('purchase_orders', [enrichedPo.id]);
      }
    }
    return res;
  };

  const handleDeletePurchaseOrder = async (
    poId: string
  ): Promise<{
    success: boolean;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    purchaseOrdersMutationEpochRef.current += 1;
    const existing = purchaseOrdersRef.current.find((p) => p.id === poId);
    const nextList = purchaseOrdersRef.current.filter((p) => p.id !== poId);
    setPurchaseOrders(nextList);
    persistPurchaseOrdersNow(nextList);

    addAuditLog(
      'Hapus Surat Pesanan',
      `Menghapus PO #${existing?.poNumber || poId} (${existing?.supplierName || '-'})`
    );

    if (isDemoActive || isDemoMode() || isDemoPurchaseOrderId(poId)) {
      return { success: true, isDemo: true };
    }

    markIdsDeleted('purchase_orders', [poId]);
    const res = await deletePurchaseOrdersFromSupabase([poId]);
    setPurchaseOrdersNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.success) {
      confirmCloudDeletes('purchase_orders', [poId]);
    }
    return res;
  };

  const handleSyncPurchaseOrdersSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    const pendingDeletes = getPendingDeleteIds('purchase_orders');
    if (pendingDeletes.length > 0) {
      const delRes = await deletePurchaseOrdersFromSupabase(pendingDeletes);
      if (delRes.needsTableSetup) {
        setPurchaseOrdersNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('purchase_orders', pendingDeletes);
      }
    }

    const startSyncEpoch = purchaseOrdersMutationEpochRef.current;
    const res = await fetchPurchaseOrdersFromSupabase({ forceRefresh: true });
    setPurchaseOrdersNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return {
        success: false,
        needsTableSetup: true,
        error: res.error
      };
    }

    if (res.error && (!res.data || res.data.length === 0)) {
      return {
        success: false,
        error: res.error
      };
    }

    const deletedSet = getDeletedIdsSet('purchase_orders');
    const pendingSyncSet = getPendingSyncIdsSet('purchase_orders');
    const epochChanged = purchaseOrdersMutationEpochRef.current !== startSyncEpoch;
    const rawRemoteList = res.data || [];

    const stubbornDeletedRemoteIds = rawRemoteList
      .filter((po) => deletedSet.has(po.id))
      .map((po) => po.id);
    if (stubbornDeletedRemoteIds.length > 0) {
      deletePurchaseOrdersFromSupabase(stubbornDeletedRemoteIds)
        .then((dRes) => {
          if (dRes.success) confirmCloudDeletes('purchase_orders', stubbornDeletedRemoteIds);
        })
        .catch(() => {});
    }

    const remoteList = rawRemoteList.filter(
      (po) => po.id && !isDemoPurchaseOrderId(po.id) && !deletedSet.has(po.id)
    );
    const remoteMap = new Map<string, PurchaseOrder>();
    remoteList.forEach((po) => remoteMap.set(po.id, po));

    const validLocal = purchaseOrdersRef.current.filter(
      (po) => po.id && !isDemoPurchaseOrderId(po.id) && !deletedSet.has(po.id)
    );
    const toUpload = validLocal.filter((po) => {
      const remoteVersion = remoteMap.get(po.id);
      if (pendingSyncSet.has(po.id) || !remoteVersion) return true;
      if (isNewerIsoTimestamp(po.updatedAt, remoteVersion.updatedAt)) {
        return true;
      }
      return false;
    });

    let seedError: string | undefined;
    if (toUpload.length > 0) {
      const seedRes = await seedPurchaseOrdersToSupabase(toUpload);
      if (seedRes.needsTableSetup) {
        setPurchaseOrdersNeedsTableSetup(true);
      }
      if (seedRes.success) {
        confirmCloudSync('purchase_orders', toUpload.map((po) => po.id));
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const latestDeletedSet = getDeletedIdsSet('purchase_orders');
    const latestPendingSyncSet = getPendingSyncIdsSet('purchase_orders');
    const latestEpochChanged = purchaseOrdersMutationEpochRef.current !== startSyncEpoch;
    const latestValidLocal = purchaseOrdersRef.current.filter(
      (po) => po.id && !isDemoPurchaseOrderId(po.id) && !latestDeletedSet.has(po.id)
    );

    const mergedMap = new Map<string, PurchaseOrder>();
    remoteList.forEach((po) => {
      if (!latestDeletedSet.has(po.id)) {
        mergedMap.set(po.id, po);
      }
    });
    latestValidLocal.forEach((po) => {
      const remoteVersion = mergedMap.get(po.id);
      if (
        !remoteVersion ||
        latestPendingSyncSet.has(po.id) ||
        epochChanged ||
        latestEpochChanged ||
        isNewerIsoTimestamp(po.updatedAt, remoteVersion.updatedAt)
      ) {
        mergedMap.set(po.id, po);
      }
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
    );
    setPurchaseOrders(merged);
    persistPurchaseOrdersNow(merged);
    if (!seedError) {
      markInitialCloudSyncCompleted('purchase_orders');
    }

    if (!purchaseOrderChannelRef.current) {
      purchaseOrderChannelRef.current = subscribePurchaseOrdersRealtime(
        (newPo) => {
          if (isDemoMode() || isDemoPurchaseOrderId(newPo.id)) return;
          if (getDeletedIdsSet('purchase_orders').has(newPo.id)) return;
          setPurchaseOrders((prev) => {
            const existing = prev.find((p) => p.id === newPo.id);
            const pendingSync = getPendingSyncIdsSet('purchase_orders').has(newPo.id);
            const mergedPo: PurchaseOrder =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newPo.updatedAt))
                ? existing
                : newPo;
            const next = existing
              ? prev.map((p) => (p.id === newPo.id ? mergedPo : p))
              : [mergedPo, ...prev];
            persistPurchaseOrdersNow(next);
            return next;
          });
        },
        (updatedPo) => {
          if (isDemoMode() || isDemoPurchaseOrderId(updatedPo.id)) return;
          if (getDeletedIdsSet('purchase_orders').has(updatedPo.id)) return;
          setPurchaseOrders((prev) => {
            const existing = prev.find((p) => p.id === updatedPo.id);
            const pendingSync = getPendingSyncIdsSet('purchase_orders').has(updatedPo.id);
            const mergedPo: PurchaseOrder =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedPo.updatedAt))
                ? existing
                : updatedPo;
            const next = existing
              ? prev.map((p) => (p.id === updatedPo.id ? mergedPo : p))
              : [mergedPo, ...prev];
            persistPurchaseOrdersNow(next);
            return next;
          });
        },
        (delId) => {
          if (isDemoMode()) return;
          recordRemoteDeletedId('purchase_orders', delId);
          setPurchaseOrders((prev) => {
            const next = prev.filter((p) => p.id !== delId);
            persistPurchaseOrdersNow(next);
            return next;
          });
        }
      );
    }

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return { success: true, count: merged.length };
  };

  const handleSyncPurchaseInvoicesSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true };
    }
    const pendingDeleteInvIds = getPendingDeleteIds('purchase_invoices');
    if (pendingDeleteInvIds.length > 0) {
      for (const delId of pendingDeleteInvIds) {
        const delRes = await deletePurchaseInvoiceFromSupabase(delId).catch(() => ({ success: false }));
        if (delRes.success) confirmCloudDeletes('purchase_invoices', [delId]);
      }
    }
    const startInvEpoch = purchaseInvoicesMutationEpochRef.current;
    const res = await fetchPurchaseInvoicesFromSupabase({ forceRefresh: true });
    if (res.needsTableSetup) return { success: false, needsTableSetup: true, error: res.error };
    if (res.error && (!res.data || res.data.length === 0)) {
      return { success: false, error: res.error };
    }
    const deletedSet = getDeletedIdsSet('purchase_invoices');
    const pendingSyncSet = getPendingSyncIdsSet('purchase_invoices');
    const epochChanged = purchaseInvoicesMutationEpochRef.current !== startInvEpoch;
    const remoteClean = (res.data || []).filter(
      (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedSet.has(inv.id)
    );
    const remoteIds = new Set(remoteClean.map((inv) => inv.id));
    const localValid = purchaseInvoicesRef.current.filter(
      (inv) => inv.id && !isDemoPurchaseInvoiceId(inv.id) && !deletedSet.has(inv.id)
    );
    const localToUpload = localValid.filter(
      (inv) => pendingSyncSet.has(inv.id) || (epochChanged && !remoteIds.has(inv.id))
    );
    if (localToUpload.length > 0) {
      const seedRes = await seedPurchaseInvoicesToSupabase(localToUpload);
      if (seedRes.success) {
        confirmCloudSync('purchase_invoices', localToUpload.map((inv) => inv.id));
      }
    }
    const map = new Map<string, PurchaseInvoice>();
    remoteClean.forEach((inv) => map.set(inv.id, inv));
    localToUpload.forEach((inv) => {
      if (!map.has(inv.id) || pendingSyncSet.has(inv.id) || epochChanged) map.set(inv.id, inv);
    });
    const authoritative = Array.from(map.values()).sort((a, b) =>
      (b.date || '').localeCompare(a.date || '')
    );
    setPurchaseInvoices(authoritative);
    persistPurchaseInvoicesNow(authoritative);
    return { success: true, count: authoritative.length };
  };

  const handleSyncReceivingSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    poCount?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true };
    }
    const [invRes, poRes] = await Promise.all([
      handleSyncPurchaseInvoicesSupabase().catch((err) => ({
        success: false,
        error: err?.message || String(err)
      })),
      handleSyncPurchaseOrdersSupabase().catch((err) => ({
        success: false,
        error: err?.message || String(err)
      }))
    ]);
    if (!invRes.success && !poRes.success) {
      return {
        success: false,
        needsTableSetup: Boolean((invRes as any).needsTableSetup || (poRes as any).needsTableSetup),
        error: invRes.error || poRes.error || 'Gagal sinkronisasi data penerimaan barang ke Supabase.'
      };
    }
    return {
      success: Boolean(invRes.success),
      count: (invRes as any).count,
      poCount: (poRes as any).count,
      needsTableSetup: Boolean((invRes as any).needsTableSetup),
      error: !invRes.success ? invRes.error : undefined
    };
  };

  const handleAddMasterMedicine = async (
    m: Medicine,
    options?: { recordInitialStock?: boolean }
  ) => {
    const prevMed = medicinesRef.current.find((item) => item.id === m.id);
    const normalizedPreview = normalizeUniqueMedicines([m, ...medicinesRef.current]);
    const finalMed =
      normalizedPreview.items.find((item) => item.id === m.id) || normalizedPreview.items[0] || m;
    medicinesRef.current = normalizedPreview.items;
    setMedicines(normalizedPreview.items);
    if (prevMed && hasMedicinePricingChanged(prevMed, finalMed)) {
      syncPendingMitraOrdersRef.current?.(
        [finalMed],
        new Set([finalMed.id]),
        'Master Data Obat'
      );
    }
    saveLocalMedicineConsignmentMeta(finalMed.id, {
      ownershipType: finalMed.ownershipType || 'MILIK_SENDIRI',
      consignorId: finalMed.consignorId,
      consignorName: finalMed.consignorName,
      consignorType: finalMed.consignorType,
      consignmentCostPerUnit: finalMed.consignmentCostPerUnit,
      consignmentCommissionPercent: finalMed.consignmentCommissionPercent
    });
    const res = await syncMedicineWithTracking(finalMed).catch((err) => {
      console.warn('Supabase medicine add error:', err);
      return { success: false, error: err?.message || String(err) };
    });
    addAuditLog('Master Obat', `Tambah obat baru ${finalMed.name} (${finalMed.id})`);
    // Catatan: Stok Awal hanya berasal dari transaksi Stok Opname jenis 'STOK_AWAL' (bukan input manual Master Obat)
    void options;
    return { ...res, medicine: finalMed };
  };

  const handleSyncDefectaAllSupabase = async (options?: {
    includeMaster?: boolean;
  }): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
    syncedSummary?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    const includeMaster = options?.includeMaster !== false;
    const [poRes, trxRes, mutRes, medRes, supRes, invRes] = await Promise.all([
      handleSyncPurchaseOrdersSupabase(),
      handleSyncTransactionsSupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        error: err?.message || String(err)
      })),
      handleSyncStockMutationsSupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        error: err?.message || String(err)
      })),
      includeMaster
        ? handleSyncMedicinesSupabase().catch((err) => ({
            success: false,
            count: undefined as number | undefined,
            error: err?.message || String(err)
          }))
        : Promise.resolve({ success: true, count: medicinesRef.current.length, error: undefined as string | undefined }),
      includeMaster
        ? handleSyncSuppliersSupabase().catch((err) => ({
            success: false,
            count: undefined as number | undefined,
            error: err?.message || String(err)
          }))
        : Promise.resolve({ success: true, count: suppliersRef.current.length, error: undefined as string | undefined }),
      includeMaster
        ? handleSyncPurchaseInvoicesSupabase().catch((err) => ({
            success: false,
            count: undefined as number | undefined,
            error: err?.message || String(err)
          }))
        : Promise.resolve({ success: true, count: purchaseInvoicesRef.current.length, error: undefined as string | undefined })
    ]);

    if (poRes.needsTableSetup) {
      return poRes;
    }

    const errors = [poRes.error, trxRes.error, mutRes.error, medRes.error, supRes.error, invRes.error].filter(
      (e): e is string => typeof e === 'string' && e.length > 0
    );
    if (!poRes.success) {
      return {
        success: false,
        count: poRes.count,
        error: errors[0] || 'Gagal menyinkronkan data Defecta & Surat Pesanan dengan Supabase.'
      };
    }

    const medTotal = medRes.count ?? medicinesRef.current.length;
    const mutTotal = mutRes.count ?? stockMutationsRef.current.length;
    const trxTotal = trxRes.count ?? transactionsRef.current.length;
    const poTotal = poRes.count ?? purchaseOrdersRef.current.length;
    return {
      success: true,
      count: poTotal,
      syncedSummary: `Sinkronisasi 2-arah berhasil! Formula Order (${medTotal} obat, ${trxTotal} penjualan, ${mutTotal} kartu stok) & ${poTotal} pesanan pembelian tersinkron dengan Supabase.`
    };
  };

  const handleSyncDisposalHistorySupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true, error: 'Mode Demo aktif (isolasi sandbox).' };
    }

    const pendingDeletes = getPendingDeleteIds('disposal_records');
    if (pendingDeletes.length > 0) {
      const delRes = await deleteDisposalHistoryFromSupabase(pendingDeletes);
      if (delRes.needsTableSetup) {
        setDisposalRecordsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('disposal_records', pendingDeletes);
      }
    }

    const startSyncEpoch = disposalRecordsMutationEpochRef.current;
    const res = await fetchDisposalHistoryFromSupabase({ forceRefresh: true });
    setDisposalRecordsNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return { success: false, needsTableSetup: true, error: res.error };
    }
    if (res.error && (!res.data || res.data.length === 0)) {
      return { success: false, error: res.error };
    }

    const deletedSet = getDeletedIdsSet('disposal_records');
    const pendingSyncSet = getPendingSyncIdsSet('disposal_records');
    const epochChanged = disposalRecordsMutationEpochRef.current !== startSyncEpoch;
    const rawRemote = res.data || [];

    const stubbornDeleted = rawRemote.filter((r) => deletedSet.has(r.id)).map((r) => r.id);
    if (stubbornDeleted.length > 0) {
      deleteDisposalHistoryFromSupabase(stubbornDeleted)
        .then((dRes) => {
          if (dRes.success) confirmCloudDeletes('disposal_records', stubbornDeleted);
        })
        .catch(() => {});
    }

    const remoteList = rawRemote.filter(
      (r) => r.id && !isDemoDisposalRecordId(r.id) && !deletedSet.has(r.id)
    );
    const remoteMap = new Map<string, ProductDisposalRecord>();
    remoteList.forEach((r) => remoteMap.set(r.id, r));

    const validLocal = disposalRecordsRef.current.filter(
      (r) => r.id && !isDemoDisposalRecordId(r.id) && !deletedSet.has(r.id)
    );
    const toUpload = validLocal.filter((r) => {
      const remoteVersion = remoteMap.get(r.id);
      if (pendingSyncSet.has(r.id) || !remoteVersion) return true;
      return isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt);
    });

    let seedError: string | undefined;
    if (toUpload.length > 0) {
      const seedRes = await seedDisposalHistoryToSupabase(toUpload);
      if (seedRes.needsTableSetup) setDisposalRecordsNeedsTableSetup(true);
      if (seedRes.success) {
        confirmCloudSync('disposal_records', toUpload.map((r) => r.id));
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const latestDeletedSet = getDeletedIdsSet('disposal_records');
    const latestPendingSyncSet = getPendingSyncIdsSet('disposal_records');
    const latestEpochChanged = disposalRecordsMutationEpochRef.current !== startSyncEpoch;
    const latestLocal = disposalRecordsRef.current.filter(
      (r) => r.id && !isDemoDisposalRecordId(r.id) && !latestDeletedSet.has(r.id)
    );

    const mergedMap = new Map<string, ProductDisposalRecord>();
    remoteList.forEach((r) => {
      if (!latestDeletedSet.has(r.id)) mergedMap.set(r.id, r);
    });
    latestLocal.forEach((r) => {
      const remoteVersion = mergedMap.get(r.id);
      if (
        !remoteVersion ||
        latestPendingSyncSet.has(r.id) ||
        epochChanged ||
        latestEpochChanged ||
        isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)
      ) {
        mergedMap.set(r.id, r);
      }
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
    );
    setDisposalRecords(merged);
    persistDisposalRecordsNow(merged);
    if (!seedError) {
      markInitialCloudSyncCompleted('disposal_records');
    }

    if (!disposalChannelRef.current) {
      disposalChannelRef.current = subscribeDisposalHistoryRealtime(
        (newRec) => {
          if (isDemoMode() || isDemoDisposalRecordId(newRec.id)) return;
          if (getDeletedIdsSet('disposal_records').has(newRec.id)) return;
          setDisposalRecords((prev) => {
            const existing = prev.find((r) => r.id === newRec.id);
            const pendingSync = getPendingSyncIdsSet('disposal_records').has(newRec.id);
            const mergedRec =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newRec.updatedAt))
                ? existing
                : newRec;
            const next = existing
              ? prev.map((r) => (r.id === newRec.id ? mergedRec : r))
              : [mergedRec, ...prev];
            persistDisposalRecordsNow(next);
            return next;
          });
        },
        (updatedRec) => {
          if (isDemoMode() || isDemoDisposalRecordId(updatedRec.id)) return;
          if (getDeletedIdsSet('disposal_records').has(updatedRec.id)) return;
          setDisposalRecords((prev) => {
            const existing = prev.find((r) => r.id === updatedRec.id);
            const pendingSync = getPendingSyncIdsSet('disposal_records').has(updatedRec.id);
            const mergedRec =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedRec.updatedAt))
                ? existing
                : updatedRec;
            const next = existing
              ? prev.map((r) => (r.id === updatedRec.id ? mergedRec : r))
              : [mergedRec, ...prev];
            persistDisposalRecordsNow(next);
            return next;
          });
        },
        (deletedId) => {
          if (isDemoMode()) return;
          recordRemoteDeletedId('disposal_records', deletedId);
          setDisposalRecords((prev) => {
            const next = prev.filter((r) => r.id !== deletedId);
            persistDisposalRecordsNow(next);
            return next;
          });
        }
      );
    }

    return seedError
      ? { success: false, count: merged.length, error: seedError }
      : { success: true, count: merged.length };
  };

  const handleSyncPurchaseReturnsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return { success: false, isDemo: true, error: 'Mode Demo aktif (isolasi sandbox).' };
    }

    const pendingDeletes = getPendingDeleteIds('purchase_returns');
    if (pendingDeletes.length > 0) {
      const delRes = await deletePurchaseReturnsFromSupabase(pendingDeletes);
      if (delRes.needsTableSetup) {
        setPurchaseReturnsNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('purchase_returns', pendingDeletes);
      }
    }

    const startSyncEpoch = purchaseReturnsMutationEpochRef.current;
    const res = await fetchPurchaseReturnsFromSupabase({ forceRefresh: true });
    setPurchaseReturnsNeedsTableSetup(Boolean(res.needsTableSetup));

    if (res.needsTableSetup) {
      return { success: false, needsTableSetup: true, error: res.error };
    }
    if (res.error && (!res.data || res.data.length === 0)) {
      return { success: false, error: res.error };
    }

    const deletedSet = getDeletedIdsSet('purchase_returns');
    const pendingSyncSet = getPendingSyncIdsSet('purchase_returns');
    const epochChanged = purchaseReturnsMutationEpochRef.current !== startSyncEpoch;
    const rawRemote = res.data || [];

    const stubbornDeleted = rawRemote.filter((r) => deletedSet.has(r.id)).map((r) => r.id);
    if (stubbornDeleted.length > 0) {
      deletePurchaseReturnsFromSupabase(stubbornDeleted)
        .then((dRes) => {
          if (dRes.success) confirmCloudDeletes('purchase_returns', stubbornDeleted);
        })
        .catch(() => {});
    }

    const remoteList = rawRemote.filter(
      (r) => r.id && !isDemoPurchaseReturnId(r.id) && !deletedSet.has(r.id)
    );
    const remoteMap = new Map<string, PurchaseReturnRecord>();
    remoteList.forEach((r) => remoteMap.set(r.id, r));

    const validLocal = purchaseReturnsRef.current.filter(
      (r) => r.id && !isDemoPurchaseReturnId(r.id) && !deletedSet.has(r.id)
    );
    const toUpload = validLocal.filter((r) => {
      const remoteVersion = remoteMap.get(r.id);
      if (pendingSyncSet.has(r.id) || !remoteVersion) return true;
      return isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt);
    });

    let seedError: string | undefined;
    if (toUpload.length > 0) {
      const seedRes = await seedPurchaseReturnsToSupabase(toUpload);
      if (seedRes.needsTableSetup) setPurchaseReturnsNeedsTableSetup(true);
      if (seedRes.success) {
        confirmCloudSync('purchase_returns', toUpload.map((r) => r.id));
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const latestDeletedSet = getDeletedIdsSet('purchase_returns');
    const latestPendingSyncSet = getPendingSyncIdsSet('purchase_returns');
    const latestEpochChanged = purchaseReturnsMutationEpochRef.current !== startSyncEpoch;
    const latestLocal = purchaseReturnsRef.current.filter(
      (r) => r.id && !isDemoPurchaseReturnId(r.id) && !latestDeletedSet.has(r.id)
    );

    const mergedMap = new Map<string, PurchaseReturnRecord>();
    remoteList.forEach((r) => {
      if (!latestDeletedSet.has(r.id)) mergedMap.set(r.id, r);
    });
    latestLocal.forEach((r) => {
      const remoteVersion = mergedMap.get(r.id);
      if (
        !remoteVersion ||
        latestPendingSyncSet.has(r.id) ||
        epochChanged ||
        latestEpochChanged ||
        isNewerIsoTimestamp(r.updatedAt, remoteVersion.updatedAt)
      ) {
        mergedMap.set(r.id, r);
      }
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      `${b.date || ''} ${b.createdAt || ''}`.localeCompare(`${a.date || ''} ${a.createdAt || ''}`)
    );
    setPurchaseReturns(merged);
    persistPurchaseReturnsNow(merged);
    if (!seedError) {
      markInitialCloudSyncCompleted('purchase_returns');
    }

    if (!purchaseReturnChannelRef.current) {
      purchaseReturnChannelRef.current = subscribePurchaseReturnsRealtime(
        (newRec) => {
          if (isDemoMode() || isDemoPurchaseReturnId(newRec.id)) return;
          if (getDeletedIdsSet('purchase_returns').has(newRec.id)) return;
          setPurchaseReturns((prev) => {
            const existing = prev.find((r) => r.id === newRec.id);
            const pendingSync = getPendingSyncIdsSet('purchase_returns').has(newRec.id);
            const mergedRec =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, newRec.updatedAt))
                ? existing
                : newRec;
            const next = existing
              ? prev.map((r) => (r.id === newRec.id ? mergedRec : r))
              : [mergedRec, ...prev];
            persistPurchaseReturnsNow(next);
            return next;
          });
        },
        (updatedRec) => {
          if (isDemoMode() || isDemoPurchaseReturnId(updatedRec.id)) return;
          if (getDeletedIdsSet('purchase_returns').has(updatedRec.id)) return;
          setPurchaseReturns((prev) => {
            const existing = prev.find((r) => r.id === updatedRec.id);
            const pendingSync = getPendingSyncIdsSet('purchase_returns').has(updatedRec.id);
            const mergedRec =
              existing &&
              (pendingSync || isNewerIsoTimestamp(existing.updatedAt, updatedRec.updatedAt))
                ? existing
                : updatedRec;
            const next = existing
              ? prev.map((r) => (r.id === updatedRec.id ? mergedRec : r))
              : [mergedRec, ...prev];
            persistPurchaseReturnsNow(next);
            return next;
          });
        },
        (deletedId) => {
          if (isDemoMode()) return;
          recordRemoteDeletedId('purchase_returns', deletedId);
          setPurchaseReturns((prev) => {
            const next = prev.filter((r) => r.id !== deletedId);
            persistPurchaseReturnsNow(next);
            return next;
          });
        }
      );
    }

    return seedError
      ? { success: false, count: merged.length, error: seedError }
      : { success: true, count: merged.length };
  };

  const handleSyncKelolaProdukSupabase = async (): Promise<{
    success: boolean;
    medicinesCount?: number;
    disposalCount?: number;
    returnsCount?: number;
    needsDisposalTableSetup?: boolean;
    needsReturnTableSetup?: boolean;
    isDemo?: boolean;
    syncedSummary?: string;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    const [medRes, mutRes, disRes, retRes, facRes] = await Promise.all([
      handleSyncMedicinesSupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        error: err?.message || String(err)
      })),
      handleSyncStockMutationsSupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        error: err?.message || String(err)
      })),
      handleSyncDisposalHistorySupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        needsTableSetup: false,
        error: err?.message || String(err)
      })),
      handleSyncPurchaseReturnsSupabase().catch((err) => ({
        success: false,
        count: undefined as number | undefined,
        needsTableSetup: false,
        error: err?.message || String(err)
      })),
      fetchFacilityProfilesFromSupabase().catch(() => ({ data: null }))
    ]);

    if (facRes && facRes.data) {
      try {
        applyRemoteFacilityProfiles(facRes.data);
      } catch {}
    }

    const medTotal = medRes.count ?? medicinesRef.current.length;
    const disTotal = disRes.count ?? disposalRecordsRef.current.length;
    const retTotal = retRes.count ?? purchaseReturnsRef.current.length;
    const needsDisposalTableSetup = Boolean(disRes.needsTableSetup);
    const needsReturnTableSetup = Boolean(retRes.needsTableSetup);

    if (!medRes.success) {
      return {
        success: false,
        medicinesCount: medTotal,
        disposalCount: disTotal,
        returnsCount: retTotal,
        needsDisposalTableSetup,
        needsReturnTableSetup,
        error: medRes.error || 'Gagal menyinkronkan Master Obat dari Supabase.'
      };
    }

    if (needsDisposalTableSetup || needsReturnTableSetup) {
      const missingNames = [
        needsDisposalTableSetup ? getSupabaseConfig().disposalHistoryTable || 'pemusnahan_obat' : null,
        needsReturnTableSetup ? getSupabaseConfig().purchaseReturnTable || 'retur_pembelian' : null
      ]
        .filter(Boolean)
        .join(' & ');
      return {
        success: true,
        medicinesCount: medTotal,
        disposalCount: disTotal,
        returnsCount: retTotal,
        needsDisposalTableSetup,
        needsReturnTableSetup,
        syncedSummary: `Master Obat (${medTotal.toLocaleString('id-ID')} produk), Kartu Stok & Filter Masa ED tersinkronisasi. Jalankan Skema SQL untuk mengaktifkan tabel cloud ${missingNames}.`
      };
    }

    const nonTableErrors = [mutRes.error, disRes.error, retRes.error].filter(
      (e): e is string => typeof e === 'string' && e.length > 0
    );
    if (nonTableErrors.length > 0) {
      return {
        success: false,
        medicinesCount: medTotal,
        disposalCount: disTotal,
        returnsCount: retTotal,
        error: nonTableErrors[0]
      };
    }

    return {
      success: true,
      medicinesCount: medTotal,
      disposalCount: disTotal,
      returnsCount: retTotal,
      needsDisposalTableSetup: false,
      needsReturnTableSetup: false,
      syncedSummary: `Sinkronisasi Supabase Kelola Produk berhasil! Master Obat (${medTotal.toLocaleString('id-ID')} produk), Riwayat Pemusnahan (${disTotal}), Riwayat Retur (${retTotal}), Kartu Stok & Filter Masa ED tersinkronisasi 2-arah.`
    };
  };

  const syncPurchaseOrdersFnRef = React.useRef(handleSyncPurchaseOrdersSupabase);
  syncPurchaseOrdersFnRef.current = handleSyncPurchaseOrdersSupabase;
  const syncPurchaseInvoicesFnRef = React.useRef(handleSyncPurchaseInvoicesSupabase);
  syncPurchaseInvoicesFnRef.current = handleSyncPurchaseInvoicesSupabase;
  const syncDisposalFnRef = React.useRef(handleSyncDisposalHistorySupabase);
  syncDisposalFnRef.current = handleSyncDisposalHistorySupabase;
  const syncPurchaseReturnsFnRef = React.useRef(handleSyncPurchaseReturnsSupabase);
  syncPurchaseReturnsFnRef.current = handleSyncPurchaseReturnsSupabase;

  useEffect(() => {
    if (typeof window === 'undefined' || isDemoActive) return;
    const retryIfPending = () => {
      if (isDemoMode()) return;
      const hasPendingSync = getPendingSyncIdsSet('purchase_orders').size > 0;
      const hasPendingDelete = getPendingDeleteIds('purchase_orders').length > 0;
      if (hasPendingSync || hasPendingDelete) {
        void syncPurchaseOrdersFnRef.current();
      }
      if (
        getPendingSyncIdsSet('purchase_invoices').size > 0 ||
        getPendingDeleteIds('purchase_invoices').length > 0
      ) {
        void syncPurchaseInvoicesFnRef.current();
      }
      if (
        getPendingSyncIdsSet('disposal_records').size > 0 ||
        getPendingDeleteIds('disposal_records').length > 0
      ) {
        void syncDisposalFnRef.current();
      }
      if (
        getPendingSyncIdsSet('purchase_returns').size > 0 ||
        getPendingDeleteIds('purchase_returns').length > 0
      ) {
        void syncPurchaseReturnsFnRef.current();
      }
    };
    window.addEventListener('online', retryIfPending);
    return () => window.removeEventListener('online', retryIfPending);
  }, [isDemoActive]);

  // ================================================================
  // STRATEGI MARKETING — TWO-WAY SUPABASE SYNC HANDLERS
  // ================================================================
  const handleSaveMarketingCampaign = async (
    campaign: MarketingCampaign,
    isEdit: boolean
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    marketingCampaignsMutationEpochRef.current += 1;
    const enriched: MarketingCampaign = {
      ...campaign,
      branchId: campaign.branchId || currentBranch?.id || 'BR-01',
      createdBy: campaign.createdBy || userName,
      updatedAt: new Date().toISOString()
    };
    if (!isDemoActive && !isDemoMode() && !isDemoMarketingCampaignId(enriched.id)) {
      markIdsPendingSync('marketing_campaigns', [enriched.id]);
    }
    const nextList = isEdit
      ? marketingCampaignsRef.current.map((c) => (c.id === enriched.id ? enriched : c))
      : [enriched, ...marketingCampaignsRef.current];
    setMarketingCampaigns(nextList);
    persistMarketingCampaignsNow(nextList);

    addAuditLog(
      'Strategi Marketing',
      `${isEdit ? 'Perbarui' : 'Aktifkan'} kampanye strategi marketing: ${enriched.title}`
    );

    if (isDemoActive || isDemoMode() || isDemoMarketingCampaignId(enriched.id)) {
      return { success: true, isDemo: true };
    }

    const res = await syncMarketingCampaignToSupabase(enriched);
    setMarketingNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.success) {
      confirmCloudSync('marketing_campaigns', [enriched.id]);
    }
    return res;
  };

  const handleDeleteMarketingCampaign = async (
    id: string
  ): Promise<{ success: boolean; needsTableSetup?: boolean; isDemo?: boolean; error?: string }> => {
    marketingCampaignsMutationEpochRef.current += 1;
    const found = marketingCampaignsRef.current.find((c) => c.id === id);
    const nextList = marketingCampaignsRef.current.filter((c) => c.id !== id);
    setMarketingCampaigns(nextList);
    persistMarketingCampaignsNow(nextList);

    addAuditLog('Strategi Marketing', `Hapus kampanye strategi: ${found?.title || id}`);

    if (isDemoActive || isDemoMode() || isDemoMarketingCampaignId(id)) {
      return { success: true, isDemo: true };
    }

    markIdsDeleted('marketing_campaigns', [id]);
    const res = await deleteMarketingCampaignsFromSupabase([id]);
    setMarketingNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.success) {
      confirmCloudDeletes('marketing_campaigns', [id]);
    }
    return res;
  };

  const handleSyncMarketingCampaignsSupabase = async (): Promise<{
    success: boolean;
    count?: number;
    needsTableSetup?: boolean;
    isDemo?: boolean;
    error?: string;
  }> => {
    if (isDemoActive || isDemoMode()) {
      return {
        success: false,
        isDemo: true,
        error: 'Mode Demo / Sandbox aktif. Sinkronisasi Supabase produksi dinonaktifkan untuk isolasi data demo.'
      };
    }

    const pendingDeletes = getPendingDeleteIds('marketing_campaigns');
    if (pendingDeletes.length > 0) {
      const delRes = await deleteMarketingCampaignsFromSupabase(pendingDeletes);
      if (delRes.needsTableSetup) {
        setMarketingNeedsTableSetup(true);
        return { success: false, needsTableSetup: true, error: delRes.error };
      }
      if (delRes.success) {
        confirmCloudDeletes('marketing_campaigns', pendingDeletes);
      }
    }

    const res = await fetchMarketingCampaignsFromSupabase({ forceRefresh: true });
    setMarketingNeedsTableSetup(Boolean(res.needsTableSetup));
    if (res.needsTableSetup) {
      return { success: false, needsTableSetup: true, error: res.error };
    }
    if (res.error && (!res.data || res.data.length === 0)) {
      return { success: false, error: res.error };
    }

    const deletedSet = getDeletedIdsSet('marketing_campaigns');
    const pendingSyncSet = getPendingSyncIdsSet('marketing_campaigns');
    const remoteList = (res.data || []).filter(
      (c) => c.id && !isDemoMarketingCampaignId(c.id) && !deletedSet.has(c.id)
    );
    const remoteIds = new Set(remoteList.map((c) => c.id));
    const validLocal = marketingCampaignsRef.current.filter(
      (c) => c.id && !isDemoMarketingCampaignId(c.id) && !deletedSet.has(c.id)
    );
    const toUpload = validLocal.filter(
      (c) => pendingSyncSet.has(c.id) || !remoteIds.has(c.id)
    );

    let seedError: string | undefined;
    if (toUpload.length > 0) {
      const seedRes = await seedMarketingCampaignsToSupabase(toUpload);
      if (seedRes.success) {
        confirmCloudSync('marketing_campaigns', toUpload.map((c) => c.id));
      } else if (seedRes.error) {
        seedError = seedRes.error;
      }
    }

    const mergedMap = new Map<string, MarketingCampaign>();
    remoteList.forEach((c) => mergedMap.set(c.id, c));
    validLocal.forEach((c) => {
      if (!mergedMap.has(c.id) || pendingSyncSet.has(c.id)) mergedMap.set(c.id, c);
    });
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
    setMarketingCampaigns(merged);
    persistMarketingCampaignsNow(merged);
    markInitialCloudSyncCompleted('marketing_campaigns');

    if (seedError) {
      return { success: false, count: merged.length, error: seedError };
    }
    return { success: true, count: merged.length };
  };

  // ================================================================
  // MODE DEMO / SANDBOX LIFECYCLE HANDLERS (TOTAL ISOLATION)
  // ================================================================
  const applyDemoSeedToReactStates = (bundle: DemoSeedBundle, readFromDemoStorageFirst = false, targetRole?: StaffRole) => {
    const readJson = <T,>(key: string, fallback: T): T => {
      if (!readFromDemoStorageFirst) return fallback;
      try {
        const raw = demoGetItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
      } catch {
        return fallback;
      }
    };

    const nextBranches = readJson('latisha_branches', bundle.branches);
    const nextStaff = readJson('latisha_staff', bundle.staffList);
    const nextFee = readJson('latisha_fee_config', bundle.feeConfig);
    const nextRolePerms = readJson('latisha_role_permissions', bundle.rolePermissions);

    setBranches(nextBranches);
    setCurrentBranch(nextBranches[0] || bundle.branches[0]);
    setMedicines(readJson('latisha_medicines', bundle.medicines));
    setPatients(deduplicatePatients(readJson('latisha_patients', bundle.patients)));
    setStaffList(nextStaff);
    setDoctors([
      {
        ...INITIAL_DOCTORS[0],
        name: bundle.dpjProfile.name,
        sip: bundle.dpjProfile.sip,
        specialization: bundle.dpjProfile.specialization,
        schedule: bundle.dpjProfile.schedule,
        feePerPatient: nextFee.doctorFee || 25000
      }
    ]);
    setIcd10List(mergeIcd10Catalog(readJson('latisha_icd10_list', bundle.icd10List)));
    setQueue(readJson('latisha_queue', bundle.queue));
    setOnlineRegistrations(readJson('latisha_online_registrations', bundle.onlineRegistrations));
    const deletedRmeSet = getDeletedIdsSet('rme_records');
    setRmeRecords(
      readJson('latisha_rme_records', bundle.rmeRecords).filter(
        (r) => r?.id && !deletedRmeSet.has(String(r.id).trim())
      )
    );
    const deletedLabSet = getDeletedIdsSet('lab_records');
    setLabRecords(
      readJson('latisha_lab_records', bundle.labRecords).filter(
        (r) => r?.id && !deletedLabSet.has(String(r.id).trim())
      )
    );
    const deletedRxSet = getDeletedIdsSet('prescriptions');
    setPrescriptions(
      readJson('latisha_prescriptions', bundle.prescriptions).filter(
        (rx) => rx?.id && !deletedRxSet.has(String(rx.id).trim())
      )
    );
    const deletedTrxSet = getDeletedIdsSet('transactions');
    const deletedFeeSet = getDeletedIdsSet('fee_ledger');
    const deletedShiftSet = getDeletedIdsSet('cashier_shifts');
    const deletedMutSet = getDeletedIdsSet('stock_mutations');
    const deletedPoSet = getDeletedIdsSet('purchase_orders');
    setTransactions(
      readJson('latisha_transactions', bundle.transactions).filter(
        (t) => t?.id && !deletedTrxSet.has(t.id)
      )
    );
    setPurchaseInvoices(readJson('latisha_purchase_invoices', bundle.purchaseInvoices));
    setPurchaseOrders(
      readJson('latisha_purchase_orders', bundle.purchaseOrders).filter(
        (po) => po?.id && !deletedPoSet.has(po.id)
      )
    );
    setStockMutations(
      readJson('latisha_stock_mutations', bundle.stockMutations).filter(
        (m) => m?.id && !deletedMutSet.has(m.id)
      )
    );
    setTransfers(readJson('latisha_transfers', bundle.transfers));
    setAuditLogs(readJson('latisha_audit_logs', bundle.auditLogs));
    setFeeConfig(nextFee);
    setFeeLedger(
      readJson('latisha_fee_ledger', []).filter(
        (e: StaffFeeLedgerEntry) =>
          e?.id &&
          !deletedFeeSet.has(String(e.id).trim()) &&
          !deletedTrxSet.has(String(e.transaction_id || '').trim())
      )
    );
    setMitraList(readJson('latisha_mitra', bundle.mitraList));
    setSuppliers(readJson('latisha_suppliers', bundle.suppliers));
    setPurchaseReturns(readJson('latisha_purchase_returns', bundle.purchaseReturns));
    setDisposalRecords(readJson('latisha_product_disposal_history', []));
    const deletedOpnameSet = getDeletedIdsSet('opname_records');
    setOpnameRecords(
      readJson('latisha_stock_opname_records', bundle.opnameRecords).filter(
        (r) => r?.id && !deletedOpnameSet.has(String(r.id).trim())
      )
    );
    setCashierShifts(
      readJson('latisha_cashier_shifts', bundle.cashierShifts).filter(
        (s) => s?.id && !deletedShiftSet.has(s.id)
      )
    );
    setSchedules(readJson('latisha_schedules', bundle.schedules));
    setMorbidityReports(readJson('latisha_morbidity_reports', []));
    setMitraOrders(readJson('latisha_mitra_orders', bundle.mitraOrders));
    setSalesDiscounts(readJson('latisha_sales_discounts', []));
    setPromoAds(readJson('latisha_promo_ads', []));
    setMarketingCampaigns(readJson('latisha_marketing_campaigns', []));
    setPortalActivityLogs(readJson(PORTAL_ACTIVITY_STORAGE_KEY, []));
    setRolePermissions(nextRolePerms);
    setActivePrescriptionForPOS(null);
    const demoAckIds = (readJson<string[]>('latisha_restricted_alarm_ack_ids', []) || []).map((id) =>
      String(id).trim()
    );
    const demoAckSet = new Set(demoAckIds);
    acknowledgedRestrictedTrxIdsRef.current = demoAckIds;
    setAcknowledgedRestrictedTrxIds(demoAckIds);
    setRestrictedSaleAlarms(
      (readJson<RestrictedSaleAlarm[]>('latisha_restricted_sale_alarms', []) || []).filter(
        (a) => a?.trxId && !demoAckSet.has(String(a.trxId).trim())
      )
    );
    setInspectTransactionId(null);

    const matchedTargetStaff = targetRole
      ? nextStaff.find((s) => s.role === targetRole || s.roles?.includes(targetRole))
      : nextStaff[0];
    const resolvedRole: StaffRole = normalizeStaffRole(
      targetRole || matchedTargetStaff?.role,
      OWNER_ADMIN_ROLE
    );
    const resolvedId =
      matchedTargetStaff?.id ||
      (targetRole
        ? `DEMO-${resolvedRole.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`
        : 'STF-001');
    const resolvedName =
      matchedTargetStaff?.name ||
      (targetRole ? `Simulasi ${resolvedRole}` : 'apt. Mardin, S.Farm');

    setActiveStaffId(resolvedId);
    setActiveRole(resolvedRole);
    setUserName(resolvedName);
    setIsLoggedIn(true);
    setActiveTab('dashboard');
    setIsMobileMode(isPhoneDevice());
    setDemoResetVersion((v) => v + 1);
    window.dispatchEvent(new Event('latisha_profile_updated'));
  };

  const handleEnterDemoMode = async (targetRole?: StaffRole, openTargetPortal?: 'mitra' | 'pasien') => {
    activateDemoModeStorage();
    const { seedDemoSandboxStorage } = await import('./data/demoData');
    const bundle = seedDemoSandboxStorage(false);
    setIsDemoActive(true);
    applyDemoSeedToReactStates(bundle, true, targetRole);
    if (openTargetPortal === 'mitra') {
      setShowMitraPortal(true);
    } else if (openTargetPortal === 'pasien') {
      setShowPublicPortal(true);
    }
  };

  const handleResetDemoData = async () => {
    const { seedDemoSandboxStorage } = await import('./data/demoData');
    const freshBundle = seedDemoSandboxStorage(true);
    applyDemoSeedToReactStates(freshBundle, false, activeRole);
    setDemoResetToast('Data Demo berhasil di-reset ke kondisi awal! Database asli apotek tetap 100% aman.');
    setTimeout(() => setDemoResetToast(''), 4500);
  };

  const handleExitDemoMode = () => {
    deactivateDemoModeStorage();
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    url.searchParams.delete('demo');
    window.location.replace(`${url.pathname}${url.search}`);
  };

  const handleSwitchDemoRole = (nextRole: StaffRole) => {
    const matchStaff = staffList.find(
      (s) => s.role === nextRole || s.roles?.includes(nextRole)
    );
    if (matchStaff) {
      setActiveStaffId(matchStaff.id);
      setUserName(matchStaff.name);
    } else {
      setActiveStaffId(`DEMO-${nextRole.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`);
      setUserName(`Simulasi ${nextRole}`);
    }
    setActiveRole(nextRole);
    const nextPerms = resolveStaffEffectivePermissions(
      matchStaff || null,
      nextRole,
      rolePermissions
    );
    if (!nextPerms.includes(activeTab)) {
      setActiveTab(nextPerms[0] || 'dashboard');
    }
    setDemoResetToast(`Pratinjau peran dialihkan ke: ${nextRole}`);
    setTimeout(() => setDemoResetToast(''), 3000);
  };

  const handleCopyDemoShareLink = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'demo');
    navigator.clipboard?.writeText(url.toString()).then(() => {
      setCopiedDemoUrl(true);
      setTimeout(() => setCopiedDemoUrl(false), 2500);
    }).catch(() => {});
  };

  // Active Staff, Effective Doctors, Alarms, and Badge Counts memoized BEFORE early portal/login returns (Rules of Hooks)
  const activeStaffList = useMemo(
    () => staffList.filter((s) => s.status === 'Aktif'),
    [staffList]
  );
  const pendingValidationStaff = useMemo(
    () => staffList.filter((s) => s.status === 'Menunggu Validasi'),
    [staffList]
  );
  const pendingValidationMitraList = useMemo(
    () => mitraList.filter((m) => m.validationStatus === 'Pending'),
    [mitraList]
  );
  const effectiveStaffList = useMemo(
    () => (activeStaffList.length > 0 ? activeStaffList : staffList),
    [activeStaffList, staffList]
  );

  const effectiveDoctors: Doctor[] = useMemo(() => {
    const staffDoctors = effectiveStaffList.filter((s) =>
      getStaffActiveRoles(s, s.role).includes('Dokter')
    );

    if (staffDoctors.length > 0) {
      return staffDoctors.map((sd, idx) => {
        const matchedBase =
          doctors.find(
            (d) =>
              d.name.trim().toLowerCase() === sd.name.trim().toLowerCase() ||
              d.id === sd.id ||
              d.id === `DOC-${sd.id}`
          ) || (idx === 0 ? doctors[0] : undefined);
        return {
          id: matchedBase?.id || `DOC-${sd.id}`,
          name: sd.name,
          sip: sd.sipNumber?.trim() || matchedBase?.sip || `SIP/2026/${sd.id}`,
          specialization: matchedBase?.specialization || (sd.isDpj ? 'Dokter Umum · DPJ' : 'Dokter Umum / Klinis'),
          schedule: matchedBase?.schedule || 'Senin - Sabtu: 08.00 - 20.00 WIB',
          feePerPatient: matchedBase?.feePerPatient || feeConfig.doctorFee || 20000,
          commissionPercent: matchedBase?.commissionPercent ?? 5,
          phone: sd.phone || matchedBase?.phone || '0812-0000-0000',
          earnedCommission: matchedBase?.earnedCommission || 0,
          status: 'Aktif'
        };
      });
    }

    return [...doctors];
  }, [doctors, effectiveStaffList, feeConfig.doctorFee]);

  const currentDoctor = effectiveDoctors[0] || INITIAL_DOCTORS[0];

  const currentUserOpnameAlarmInfo = useMemo(() => {
    const d4 = new Date();
    d4.setMonth(d4.getMonth() - 4);
    const cutoffStr = `${d4.getFullYear()}-${String(d4.getMonth() + 1).padStart(2, '0')}-${String(d4.getDate()).padStart(2, '0')}`;
    const targetNorm = normalizeStr(stripTitles(userName || ''));

    const isSameOfficer = (petugasName?: string) => {
      if (!petugasName || !targetNorm) return false;
      const pNorm = normalizeStr(stripTitles(petugasName));
      if (!pNorm) return false;
      return (
        pNorm === targetNorm ||
        (pNorm.length >= 3 &&
          targetNorm.length >= 3 &&
          (pNorm.includes(targetNorm) || targetNorm.includes(pNorm)))
      );
    };

    let hasUserOpnameIn4Months = false;
    let lastUserOpnameDate = '';

    const deletedOpnameIdsSet = getDeletedIdsSet('opname_records');
    const cancelledOpnameRefsSet = getCancelledOrDeletedOpnameRefsSet(stockMutations);

    opnameRecords.forEach((rec) => {
      if (!rec?.id || deletedOpnameIdsSet.has(String(rec.id).trim())) return;
      const refKey = normalizeOpnameRefKey(rec.refNo);
      if (refKey && cancelledOpnameRefsSet.has(refKey)) return;
      if (!isSameOfficer(rec.petugas)) return;
      const rDate = rec.date ? rec.date.split('T')[0].split(' ')[0] : '';
      if (!rDate) return;
      if (!lastUserOpnameDate || rDate > lastUserOpnameDate) lastUserOpnameDate = rDate;
      if (rDate >= cutoffStr) hasUserOpnameIn4Months = true;
    });

    stockMutations
      .filter((m) => {
        if (m.type !== 'STOK_OPNAME') return false;
        const refKey = normalizeOpnameRefKey(m.refNo);
        return !refKey || !cancelledOpnameRefsSet.has(refKey);
      })
      .forEach((m) => {
        if (!isSameOfficer(m.petugas)) return;
        const mDate = m.date ? m.date.split('T')[0].split(' ')[0] : '';
        if (!mDate) return;
        if (!lastUserOpnameDate || mDate > lastUserOpnameDate) lastUserOpnameDate = mDate;
        if (mDate >= cutoffStr) hasUserOpnameIn4Months = true;
      });

    const canAccessOpname =
      allowedPermissions.includes('inv-stok-opname') ||
      allowedPermissions.includes('mobile-lapangan');

    return {
      shouldWarn: canAccessOpname && !hasUserOpnameIn4Months,
      lastUserOpnameDate,
      cutoffStr
    };
  }, [userName, opnameRecords, stockMutations, allowedPermissions]);

  // Lightweight Overdue Check-In Monitor (> 5 mins past scheduled start time) & Mandatory Check-In Gate (effective 2026-12-01)
  const [globalAttendanceRecords, setGlobalAttendanceRecords] = useState<StaffAttendanceRecord[]>(() =>
    loadLocalAttendanceRecords()
  );

  const liveBackupTablesRef = useRef<Record<string, any>>({});
  liveBackupTablesRef.current = {
    latisha_medicines: medicines,
    latisha_patients: patients,
    latisha_queue: queue,
    latisha_online_registrations: onlineRegistrations,
    latisha_rme_records: rmeRecords,
    latisha_prescriptions: prescriptions,
    latisha_transactions: transactions,
    latisha_purchase_invoices: purchaseInvoices,
    latisha_purchase_orders: purchaseOrders,
    latisha_purchase_returns: purchaseReturns,
    latisha_product_disposal_history: disposalRecords,
    latisha_stock_mutations: stockMutations,
    latisha_stock_opname_records: opnameRecords,
    latisha_transfers: transfers,
    latisha_audit_logs: auditLogs,
    latisha_fee_config: feeConfig,
    latisha_fee_ledger: feeLedger,
    latisha_mitra: mitraList,
    latisha_mitra_orders: mitraOrders,
    latisha_suppliers: suppliers,
    latisha_branches: branches,
    latisha_staff: staffList,
    latisha_role_permissions: rolePermissions,
    latisha_schedules: schedules,
    latisha_staff_attendance: globalAttendanceRecords,
    latisha_lab_records: labRecords,
    latisha_morbidity_reports: morbidityReports,
    latisha_sales_discounts: salesDiscounts,
    latisha_promo_ads: promoAds,
    latisha_marketing_campaigns: marketingCampaigns,
    latisha_cashier_shifts: cashierShifts,
    latisha_icd10_list: icd10List,
    latisha_consignment_receipts_v1: consignmentReceipts,
    latisha_consignment_sales_ledger_v1: consignmentSalesLedger,
    latisha_consignment_settlements_v1: consignmentSettlements,
    latisha_consignment_returns_v1: consignmentReturns,
    latisha_pharmacy_profile: getSavedPharmacyProfile(),
    latisha_apj_profile: getSavedAPJProfile(),
    latisha_dpj_profile: getSavedDPJProfile()
  };

  useEffect(() => {
    registerLiveBackupTablesProvider(() => liveBackupTablesRef.current);
    return () => {
      registerLiveBackupTablesProvider(null);
    };
  }, []);
  const [overdueCurrentUserSchedules, setOverdueCurrentUserSchedules] = useState<DutySchedule[]>([]);
  const [dismissedCheckInBanner, setDismissedCheckInBanner] = useState<boolean>(false);
  const [dismissedPreGateBanner, setDismissedPreGateBanner] = useState<boolean>(false);
  const [accountingEntriesForNotif, setAccountingEntriesForNotif] = useState<AccountingEntry[]>(() =>
    loadLocalAccountingEntries()
  );
  const [procurementAckRevision, setProcurementAckRevision] = useState<number>(0);
  const [dismissedProcurementIds, setDismissedProcurementIds] = useState<string[]>([]);

  useEffect(() => {
    const refreshEntries = () => setAccountingEntriesForNotif(loadLocalAccountingEntries());
    const refreshAck = () => setProcurementAckRevision((r) => r + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === getScopedStorageKey(ACCOUNTING_ENTRIES_STORAGE_KEY)) {
        setAccountingEntriesForNotif(refreshAccountingEntriesFromStorageEvent());
      } else if (e.key === getScopedStorageKey(PROCUREMENT_APPROVED_ACK_STORAGE_KEY)) {
        refreshAck();
      }
    };
    void hydrateAccountingEntriesFromIdb().then((idbEntries) => {
      if (idbEntries && idbEntries.length > 0) {
        setAccountingEntriesForNotif(idbEntries);
      }
    });
    window.addEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, refreshEntries);
    window.addEventListener(PROCUREMENT_ACK_UPDATED_EVENT, refreshAck);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ACCOUNTING_ENTRIES_UPDATED_EVENT, refreshEntries);
      window.removeEventListener(PROCUREMENT_ACK_UPDATED_EVENT, refreshAck);
      window.removeEventListener('storage', onStorage);
    };
  }, [isDemoActive]);

  const hasOwnPendingProcurement = useMemo(() => {
    if (!userName) return false;
    return accountingEntriesForNotif.some(
      (e) =>
        e.entryType === 'PENGAJUAN_PENGADAAN' &&
        (e.procurementStatus || 'PENDING') === 'PENDING' &&
        doesProcurementRequesterMatch(e.petugas, userName)
    );
  }, [accountingEntriesForNotif, userName]);

  const unackedApprovedProcurements = useMemo(() => {
    if (!isLoggedIn || !userName) return [];
    const base = getUnacknowledgedApprovedProcurements(accountingEntriesForNotif, userName);
    if (dismissedProcurementIds.length === 0) return base;
    const dismissedSet = new Set(dismissedProcurementIds);
    return base.filter((item) => !dismissedSet.has(item.id));
  }, [isLoggedIn, accountingEntriesForNotif, userName, procurementAckRevision, dismissedProcurementIds]);

  const pendingCorrectionProcurements = useMemo(() => {
    if (!isLoggedIn || !isOwnerAdminRole(activeRole)) return [];
    return accountingEntriesForNotif.filter(
      (e) =>
        e.entryType === 'PENGAJUAN_PENGADAAN' &&
        e.procurementStatus === 'APPROVED' &&
        e.procurementCorrectionStatus === 'PENDING_VALIDATION'
    );
  }, [isLoggedIn, activeRole, accountingEntriesForNotif]);

  // One-time lightweight delta sync of accounting entries (Biaya Lain, Pengajuan & Non-Modal) on login
  useEffect(() => {
    if (
      !isLoggedIn ||
      isDemoActive ||
      isDemoMode() ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration ||
      isOperationalHoursLocked ||
      shouldBlockNonApjNetworkSync()
    ) {
      return;
    }
    let cancelled = false;
    syncAllAccountingEntriesWithSupabase({ bypassCooldown: false, forceFull: false })
      .then((res) => {
        if (!cancelled && res.entries) {
          setAccountingEntriesForNotif(res.entries);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    isLoggedIn,
    isDemoActive,
    showPublicPortal,
    showMitraPortal,
    showStaffRegistration,
    isOperationalHoursLocked,
    shouldBlockNonApjNetworkSync
  ]);

  // Lightweight periodic check ONLY when the logged-in user currently has a PENDING procurement request
  useEffect(() => {
    if (
      !isLoggedIn ||
      !hasOwnPendingProcurement ||
      isDemoActive ||
      isDemoMode() ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration ||
      isOperationalHoursLocked ||
      shouldBlockNonApjNetworkSync()
    ) {
      return;
    }
    let cancelled = false;
    const pullIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (shouldBlockNonApjNetworkSync()) return;
      syncProcurementRequestsFromSupabase(false)
        .then((res) => {
          if (!cancelled && res.entries) {
            setAccountingEntriesForNotif(res.entries);
          }
        })
        .catch(() => {});
    };
    const timer = window.setInterval(pullIfVisible, 60000);
    window.addEventListener('focus', pullIfVisible);
    document.addEventListener('visibilitychange', pullIfVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', pullIfVisible);
      document.removeEventListener('visibilitychange', pullIfVisible);
    };
  }, [
    isLoggedIn,
    hasOwnPendingProcurement,
    isDemoActive,
    showPublicPortal,
    showMitraPortal,
    showStaffRegistration,
    isOperationalHoursLocked,
    shouldBlockNonApjNetworkSync
  ]);
  const [todayIsoForGate, setTodayIsoForGate] = useState<string>(() => getWibDateTimeSnapshot().isoDate);
  const [gateClockMinuteKey, setGateClockMinuteKey] = useState<string>(() => {
    const snap = getWibDateTimeSnapshot();
    return `${snap.isoDate}-${snap.hhmm}`;
  });

  useEffect(() => {
    const refreshIso = () => {
      const snap = getWibDateTimeSnapshot();
      setTodayIsoForGate((prev) => (prev === snap.isoDate ? prev : snap.isoDate));
      const nextMinuteKey = `${snap.isoDate}-${snap.hhmm}`;
      setGateClockMinuteKey((prev) => (prev === nextMinuteKey ? prev : nextMinuteKey));
    };
    const timer = window.setInterval(refreshIso, 30000);
    window.addEventListener('focus', refreshIso);
    document.addEventListener('visibilitychange', refreshIso);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshIso);
      document.removeEventListener('visibilitychange', refreshIso);
    };
  }, []);

  useEffect(() => {
    if (!isLoggedIn || isOperationalHoursLocked) return;
    setGlobalAttendanceRecords(loadLocalAttendanceRecords());
    const onAttUpdated = () => setGlobalAttendanceRecords(loadLocalAttendanceRecords());
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, onAttUpdated);

    // Immediately pull latest attendance records from Supabase on login (non-demo)
    // so check-in/check-out and APJ approvals performed on another device are recognized immediately.
    if (!isDemoActive && !isDemoMode() && !shouldBlockNonApjNetworkSync()) {
      syncAllAttendanceWithSupabase()
        .then((res) => {
          if (res.records) setGlobalAttendanceRecords(res.records);
          if (res.success || res.isDemo || res.needsTableSetup) {
            markInitialAttendanceCloudSyncCompleted();
          }
        })
        .catch(() => {});
    } else {
      markInitialAttendanceCloudSyncCompleted();
    }

    return () => {
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, onAttUpdated);
    };
  }, [isLoggedIn, isDemoActive, isOperationalHoursLocked, shouldBlockNonApjNetworkSync]);

  // Otomatis Check-Out 1 jam (60 menit) setelah jam akhir shift berakhir (misal 08.00–14.00 -> batas akhir Check-Out 15.00 WIB)
  const addAuditLogRef = useRef(addAuditLog);
  addAuditLogRef.current = addAuditLog;

  useEffect(() => {
    if (!isLoggedIn || showPublicPortal || showMitraPortal || showStaffRegistration) return;

    const runAutoCheckOutSweep = () => {
      const needsInitialCloudSync =
        !isDemoActive &&
        !isDemoMode() &&
        !isOperationalHoursLocked &&
        !shouldBlockNonApjNetworkSync();
      if (needsInitialCloudSync && !hasCompletedInitialAttendanceCloudSync()) {
        return;
      }
      const currentRecords = loadLocalAttendanceRecords();
      if (currentRecords.length === 0) return;
      const res = autoCheckOutExpiredAttendanceRecords({
        records: currentRecords,
        schedules,
        skipRemoteSync: isOperationalHoursLocked || shouldBlockNonApjNetworkSync()
      });
      if (res.autoCheckedOutRecords.length > 0) {
        setGlobalAttendanceRecords(res.records);
        res.autoCheckedOutRecords.forEach((closedRec) => {
          addAuditLogRef.current(
            'Kehadiran Pegawai',
            `Auto Check-Out (${closedRec.staffName} • ${closedRec.date} ${closedRec.checkOutTime} WIB melewati batas +1 jam akhir shift)`
          );
        });
      }
    };

    runAutoCheckOutSweep();
    const timer = window.setInterval(runAutoCheckOutSweep, 15000);
    window.addEventListener('focus', runAutoCheckOutSweep);
    document.addEventListener('visibilitychange', runAutoCheckOutSweep);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', runAutoCheckOutSweep);
      document.removeEventListener('visibilitychange', runAutoCheckOutSweep);
    };
  }, [
    isLoggedIn,
    showPublicPortal,
    showMitraPortal,
    showStaffRegistration,
    schedules,
    globalAttendanceRecords.length,
    isOperationalHoursLocked,
    shouldBlockNonApjNetworkSync
  ]);

  // Zero-Supabase Portal Mirror: Sinkronkan katalog obat & daftar mitra ERP ke server internal agar Portal Order Mandiri 0% kuota Supabase
  const lastPortalCatalogSigRef = useRef<string>('');
  useEffect(() => {
    if (
      !isLoggedIn ||
      isDemoActive ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration ||
      medicines.length === 0
    ) {
      return;
    }
    const sig = medicines
      .map(
        (m) =>
          `${m.id}:${m.name}:${m.stock}:${m.sellPrice}:${m.sellPriceMitra}:${m.hpp}:${m.hnaBesar}:${m.rasioKonversi}:${m.category}:${m.statusResep || ''}`
      )
      .join('|');
    if (sig === lastPortalCatalogSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPortalCatalogSigRef.current = sig;
      void pushPortalCatalogToServer(medicines);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, isDemoActive, showPublicPortal, showMitraPortal, showStaffRegistration, medicines]);

  const lastPortalMitraSigRef = useRef<string>('');
  useEffect(() => {
    if (
      !isLoggedIn ||
      isDemoActive ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration
    ) {
      return;
    }
    const sig = mitraList
      .map(
        (m) =>
          `${m.id}:${m.name}:${m.phone}:${m.licenseNo}:${m.validationStatus || ''}:${m.rejectionReason || ''}`
      )
      .join('|');
    if (sig === lastPortalMitraSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPortalMitraSigRef.current = sig;
      void pushPortalMitraDirectoryToServer(mitraList);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, isDemoActive, showPublicPortal, showMitraPortal, showStaffRegistration, mitraList]);

  // Zero-Supabase Portal Mirror: Sinkronkan jadwal praktik & indeks NIK pasien ke server internal agar Portal Pasien Online 0% Supabase
  const lastPortalSchedulesSigRef = useRef<string>('');
  useEffect(() => {
    if (
      !isLoggedIn ||
      isDemoActive ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration ||
      schedules.length === 0
    ) {
      return;
    }
    const sig = schedules
      .map((s) => `${s.id}:${s.day}:${s.scheduleDate || ''}:${s.staffName}:${s.startTime}-${s.endTime}:${s.status}`)
      .join('|');
    if (sig === lastPortalSchedulesSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPortalSchedulesSigRef.current = sig;
      void pushPortalSchedulesToServer(schedules);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, isDemoActive, showPublicPortal, showMitraPortal, showStaffRegistration, schedules]);

  const lastPortalPatientIndexSigRef = useRef<string>('');
  useEffect(() => {
    if (
      !isLoggedIn ||
      isDemoActive ||
      showPublicPortal ||
      showMitraPortal ||
      showStaffRegistration ||
      patients.length === 0
    ) {
      return;
    }
    const sig = `${patients.length}:${patients[0]?.id || ''}:${patients[patients.length - 1]?.id || ''}`;
    if (sig === lastPortalPatientIndexSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPortalPatientIndexSigRef.current = sig;
      void pushPortalPatientIndexToServer(patients);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, isDemoActive, showPublicPortal, showMitraPortal, showStaffRegistration, patients]);

  // Idle Tab Auto-Pause untuk Supabase Realtime: putus koneksi WebSocket Supabase jika tab tidak aktif > 90 detik, sambungkan kembali otomatis saat dibuka
  useEffect(() => {
    if (typeof document === 'undefined' || !isLoggedIn || isDemoActive) return;
    let pauseTimer: number | null = null;
    let pausedByIdle = false;

    const handleVisibility = () => {
      const client = getSupabaseClient();
      if (!client) return;
      if (document.visibilityState === 'hidden') {
        if (pauseTimer !== null) window.clearTimeout(pauseTimer);
        pauseTimer = window.setTimeout(() => {
          if (document.visibilityState === 'hidden') {
            pausedByIdle = true;
            try {
              void client.realtime.disconnect();
            } catch {}
          }
        }, 90_000);
      } else {
        if (pauseTimer !== null) {
          window.clearTimeout(pauseTimer);
          pauseTimer = null;
        }
        if (pausedByIdle) {
          pausedByIdle = false;
          try {
            client.realtime.connect();
          } catch {}
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (pauseTimer !== null) window.clearTimeout(pauseTimer);
    };
  }, [isLoggedIn, isDemoActive]);

  const attendanceGate = useMemo(
    () =>
      evaluateAttendanceAccessGate({
        records: globalAttendanceRecords,
        staffId: currentStaff?.id || activeStaffId || undefined,
        staffName: currentStaff?.name || userName,
        isOwnerAdmin:
          isOwnerAdminRole(activeRole) || currentStaffRoles.some((r) => isOwnerAdminRole(r)),
        isDemo: isDemoActive || isDemoMode(),
        todayIso: todayIsoForGate
      }),
    [
      globalAttendanceRecords,
      currentStaff?.id,
      currentStaff?.name,
      activeStaffId,
      userName,
      activeRole,
      currentStaffRoles,
      isDemoActive,
      todayIsoForGate,
      gateClockMinuteKey
    ]
  );

  // Real-Time Active Staff Monitoring, Supabase Quota Risk Detector & APJ Warning Broadcast (0% Supabase)
  const [isStaffMonitorOpen, setIsStaffMonitorOpen] = useState<boolean>(false);
  const isEffectiveOwnerAdmin =
    isOwnerAdminRole(activeRole) || currentStaffRoles.some((r) => isOwnerAdminRole(r));
  const staffPresence = useStaffPresenceMonitor({
    enabled:
      isLoggedIn &&
      !isDemoActive &&
      !showPublicPortal &&
      !showMitraPortal &&
      !showStaffRegistration,
    staffId: currentStaff?.id || activeStaffId || '',
    staffName: currentStaff?.name || userName || 'Petugas',
    role: activeRole,
    isOwnerAdmin: isEffectiveOwnerAdmin,
    branchName: currentBranch?.name || 'Pusat',
    isMobileMode,
    activeTab,
    onForcedLogout: (info) => {
      try {
        window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
      } catch {}
      setIsLoggedIn(false);
      setIsStaffMonitorOpen(false);
      setIsMobileMode(detectSmartphoneBrowser());
      setMobileInitialTab(undefined);
      setLoginNameInput('');
      setLoginIdInput('');
      demoSetItem('latisha_is_logged_in', 'false');
      setLoginErrorMessage(`${info.reason} (oleh ${info.issuedBy})`);
    }
  });

  // While desktop access is locked by the Attendance Gate, periodically sync from Supabase (60s, delta-synced, visible tab only)
  // so checking in on mobile automatically unlocks desktop without manual refresh.
  useEffect(() => {
    if (!isLoggedIn || isDemoActive || isDemoMode() || isOperationalHoursLocked || attendanceGate.canAccessDesktop) return;
    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (shouldBlockNonApjNetworkSync()) return;
      syncAllAttendanceWithSupabase()
        .then((res) => {
          if (res.records) setGlobalAttendanceRecords(res.records);
        })
        .catch(() => {});
    }, 60000);
    return () => window.clearInterval(interval);
  }, [isLoggedIn, isDemoActive, isOperationalHoursLocked, attendanceGate.canAccessDesktop, shouldBlockNonApjNetworkSync]);

  // Otomatis kunci tampilan paten HANYA Mode Mobile saat aplikasi dijalankan atau login melalui HP
  useEffect(() => {
    if (!isLoggedIn || showPublicPortal || showMitraPortal || showStaffRegistration) return;
    const enforcePhoneLock = () => {
      if (isPhoneDevice()) {
        setIsMobileMode(true);
      }
    };
    enforcePhoneLock();
    window.addEventListener('resize', enforcePhoneLock);
    window.addEventListener('orientationchange', enforcePhoneLock);
    return () => {
      window.removeEventListener('resize', enforcePhoneLock);
      window.removeEventListener('orientationchange', enforcePhoneLock);
    };
  }, [isLoggedIn, isMobileMode, showPublicPortal, showMitraPortal, showStaffRegistration]);

  // Enforce mobile-lapangan RBAC only on non-smartphone browsers when desktop is not gated.
  // On smartphones, all staff accounts are allowed to use Mode Mobile automatically (for hemat Supabase & UX HP).
  useEffect(() => {
    if (
      isMobileMode &&
      attendanceGate.canAccessDesktop &&
      !allowedPermissions.includes('mobile-lapangan') &&
      !isPhoneDevice()
    ) {
      setIsMobileMode(false);
    }
  }, [isMobileMode, attendanceGate.canAccessDesktop, allowedPermissions]);

  useEffect(() => {
    if (!isLoggedIn || showPublicPortal || showMitraPortal) {
      setOverdueCurrentUserSchedules((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const evaluateOverdue = () => {
      const next = findOverdueUncheckedSchedules({
        schedules,
        records: globalAttendanceRecords,
        now: new Date(),
        graceMinutes: 5,
        targetStaffId: currentStaff?.id,
        targetStaffName: userName
      });
      setOverdueCurrentUserSchedules((prev) => {
        if (
          prev.length === next.length &&
          prev.every((item, idx) => item.id === next[idx]?.id)
        ) {
          return prev;
        }
        return next;
      });
    };
    evaluateOverdue();
    const interval = window.setInterval(evaluateOverdue, 30000);
    return () => {
      window.clearInterval(interval);
    };
  }, [
    isLoggedIn,
    showPublicPortal,
    showMitraPortal,
    schedules,
    globalAttendanceRecords,
    currentStaff?.id,
    userName
  ]);

  useEffect(() => {
    if (overdueCurrentUserSchedules.length === 0) return;
    const todayIso = getTodayIsoLocal(new Date());
    const unalerted = overdueCurrentUserSchedules.filter(
      (s) => !hasTriggeredCheckInOverdueAlert(todayIso, s.id)
    );
    if (unalerted.length === 0) return;

    unalerted.forEach((s) => markTriggeredCheckInOverdueAlert(todayIso, s.id));
    setDismissedCheckInBanner(false);
    playCheckInOverdueAlarmAndVoice().catch(() => {});
  }, [overdueCurrentUserSchedules]);

  const activeCashierShift = useMemo(() => {
    const branchMatch = cashierShifts.find(
      (s) =>
        s.branchId === currentBranch.id &&
        !isCashierShiftFinalApproved(s) &&
        (s.status === 'Aktif' || s.status === 'Ditolak (Hitung Ulang)')
    );
    if (branchMatch) return branchMatch;
    return (
      cashierShifts.find(
        (s) =>
          !isCashierShiftFinalApproved(s) &&
          (s.status === 'Aktif' || s.status === 'Ditolak (Hitung Ulang)')
      ) || null
    );
  }, [cashierShifts, currentBranch.id]);

  const pendingShiftApprovalCount = useMemo(
    () => cashierShifts.filter((s) => isCashierShiftPendingApproval(s)).length,
    [cashierShifts]
  );

  // Satu kali penyesuaian otomatis riwayat shift kasir lama (mis. Shift Siang 14:00 - 21:00)
  // agar sesuai dengan Jadwal Petugas yang tercatat & batas jam operasional apotek maksimal 20:00 WIB
  const reconciledLegacyShiftKeyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isLoggedIn || cashierShifts.length === 0 || schedules.length === 0) return;
    const toSync: CashierShiftSession[] = [];
    let hasLocalUpdate = false;

    const updatedShifts = cashierShifts.map((sh) => {
      if (!isLegacyOrOvertimeShiftName(sh.shiftName)) return sh;
      const meta = resolveCashierShiftScheduleMeta(sh, effectiveStaffList, schedules);
      if (!meta.resolvedShiftName || meta.resolvedShiftName === sh.shiftName) return sh;
      const guardKey = `${sh.id}::${meta.resolvedShiftName}`;
      const nextShift: CashierShiftSession = { ...sh, shiftName: meta.resolvedShiftName };
      hasLocalUpdate = true;
      if (!reconciledLegacyShiftKeyRef.current.has(guardKey)) {
        reconciledLegacyShiftKeyRef.current.add(guardKey);
        toSync.push(nextShift);
      }
      return nextShift;
    });

    if (!hasLocalUpdate) return;
    setCashierShifts(updatedShifts);
    persistCashierShiftsNow(updatedShifts);

    if (
      toSync.length > 0 &&
      !isDemoActive &&
      !isDemoMode() &&
      !isOperationalHoursLocked &&
      !shouldBlockNonApjNetworkSync()
    ) {
      markIdsPendingSync(
        'cashier_shifts',
        toSync.map((s) => s.id)
      );
      seedCashierShiftsToSupabase(toSync)
        .then((res) => {
          if (res.success) {
            confirmCloudSync(
              'cashier_shifts',
              toSync.map((s) => s.id)
            );
          }
        })
        .catch(() => {});
    }
  }, [
    isLoggedIn,
    cashierShifts,
    schedules,
    effectiveStaffList,
    isDemoActive,
    isOperationalHoursLocked,
    shouldBlockNonApjNetworkSync
  ]);
  const pendingResepCount = useMemo(
    () => prescriptions.filter((p) => p.status === 'Pending Skrining').length,
    [prescriptions]
  );
  const pendingOnlineCount = useMemo(
    () => onlineRegistrations.filter((r) => r.status === 'Menunggu Verifikasi').length,
    [onlineRegistrations]
  );
  const pendingMitraOrdersCount = useMemo(
    () => mitraOrders.filter((o) => o.status === 'Pending').length,
    [mitraOrders]
  );

  // ================= NOTIFIKASI PRODUK PRIORITAS STOK OPNAME (STOK SISTEM MINUS < 0) =================
  const negativeStockMedicines = useMemo(
    () =>
      medicines
        .filter((m) => (Number(m.stock) || 0) < 0)
        .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0) || a.name.localeCompare(b.name)),
    [medicines]
  );

  const [opnameInitialStatusFilter, setOpnameInitialStatusFilter] = useState<'ALL' | 'PRIORITY_NEGATIVE'>('ALL');
  const [opnamePriorityFilterTrigger, setOpnamePriorityFilterTrigger] = useState<number>(0);
  const [mobilePriorityFilterTrigger, setMobilePriorityFilterTrigger] = useState<number>(0);

  const handleNavigateToPriorityOpname = useCallback(() => {
    if (isMobileMode) {
      setMobileInitialTab('stokopname');
      setMobilePriorityFilterTrigger((prev) => prev + 1);
      return;
    }
    if (attendanceGate.canAccessDesktop && (isSuperAdminLoggedIn || allowedPermissions.includes('inv-stok-opname'))) {
      setOpnameInitialStatusFilter('PRIORITY_NEGATIVE');
      setOpnamePriorityFilterTrigger((prev) => prev + 1);
      handleNavigateTab('inv-stok-opname');
      return;
    }
    if (allowedPermissions.includes('mobile-lapangan')) {
      setMobileInitialTab('stokopname');
      setMobilePriorityFilterTrigger((prev) => prev + 1);
      setIsMobileMode(true);
    }
  }, [
    isMobileMode,
    attendanceGate.canAccessDesktop,
    isSuperAdminLoggedIn,
    allowedPermissions,
    handleNavigateTab
  ]);

  useEffect(() => {
    if (activeTab !== 'inv-stok-opname' && pendingTabTarget !== 'inv-stok-opname') {
      setOpnameInitialStatusFilter('ALL');
      setOpnamePriorityFilterTrigger(0);
    }
  }, [activeTab, pendingTabTarget]);

  useEffect(() => {
    if (!isMobileMode) {
      setMobilePriorityFilterTrigger(0);
    }
  }, [isMobileMode]);

  // Automatic silent cross-feature background sync on tab switch, window focus & 25s interval (zero-refresh multi-device integration across all staff accounts)
  const silentDomainSyncHandlersRef = React.useRef({
    medicines: handleSyncMedicinesSupabase,
    transactions: handleSyncTransactionsSupabase,
    stockMutations: handleSyncStockMutationsSupabase,
    opnameRecords: handleSyncOpnameRecordsSupabase,
    purchaseInvoices: handleSyncPurchaseInvoicesSupabase,
    purchaseOrders: handleSyncPurchaseOrdersSupabase,
    purchaseReturns: handleSyncPurchaseReturnsSupabase,
    disposalHistory: handleSyncDisposalHistorySupabase,
    rme: () => handleSyncRmeSupabase({ silentAudit: true }),
    labRecords: handleSyncLabRecordsSupabase,
    prescriptions: handleSyncPrescriptionsSupabase,
    morbidity: handleSyncMorbiditySupabase,
    mitra: handleSyncMitraSupabase,
    promoDiscount: handleSyncPromoDiscountSupabase,
    feeConfig: handleSyncFeeConfigSupabase,
    feeLedger: handleSyncFeeLedgerSupabase,
    schedules: handleSyncSchedulesSupabase,
    consignment: handleSyncConsignmentSupabase,
    marketing: handleSyncMarketingCampaignsSupabase,
    facilityProfiles: handleSyncFacilityProfilesSupabase,
    staff: () => refreshStaffFromCloud({ silent: true }),
    patientsFrontOffice: handleSyncPatientsAndFrontOfficeSupabase,
    suppliersAndShifts: handleSyncSuppliersAndShiftsSupabase,
    debtReceivableCashFlow: handleSyncDebtReceivableCashFlowSupabase,
    branchTransfers: () =>
      fetchBranchTransfersFromSupabase({ forceRefresh: true })
        .then((res) => {
          if (res.data) setTransfers(res.data);
        })
        .catch(() => {}),
    accountingEntries: () =>
      syncAllAccountingEntriesWithSupabase({ bypassCooldown: false, forceFull: false })
        .then((res) => {
          if (res?.entries) setAccountingEntriesForNotif(res.entries);
          emitAccountingEntriesUpdated();
        })
        .catch(() => {}),
    attendance: () =>
      syncAllAttendanceWithSupabase()
        .then((attRes) => {
          if (attRes.records) setGlobalAttendanceRecords(attRes.records);
        })
        .catch(() => {})
  });
  silentDomainSyncHandlersRef.current = {
    medicines: handleSyncMedicinesSupabase,
    transactions: handleSyncTransactionsSupabase,
    stockMutations: handleSyncStockMutationsSupabase,
    opnameRecords: handleSyncOpnameRecordsSupabase,
    purchaseInvoices: handleSyncPurchaseInvoicesSupabase,
    purchaseOrders: handleSyncPurchaseOrdersSupabase,
    purchaseReturns: handleSyncPurchaseReturnsSupabase,
    disposalHistory: handleSyncDisposalHistorySupabase,
    rme: () => handleSyncRmeSupabase({ silentAudit: true }),
    labRecords: handleSyncLabRecordsSupabase,
    prescriptions: handleSyncPrescriptionsSupabase,
    morbidity: handleSyncMorbiditySupabase,
    mitra: handleSyncMitraSupabase,
    promoDiscount: handleSyncPromoDiscountSupabase,
    feeConfig: handleSyncFeeConfigSupabase,
    feeLedger: handleSyncFeeLedgerSupabase,
    schedules: handleSyncSchedulesSupabase,
    consignment: handleSyncConsignmentSupabase,
    marketing: handleSyncMarketingCampaignsSupabase,
    facilityProfiles: handleSyncFacilityProfilesSupabase,
    staff: () => refreshStaffFromCloud({ silent: true }),
    patientsFrontOffice: handleSyncPatientsAndFrontOfficeSupabase,
    suppliersAndShifts: handleSyncSuppliersAndShiftsSupabase,
    debtReceivableCashFlow: handleSyncDebtReceivableCashFlowSupabase,
    branchTransfers: () =>
      fetchBranchTransfersFromSupabase({ forceRefresh: true })
        .then((res) => {
          if (res.data) setTransfers(res.data);
        })
        .catch(() => {}),
    accountingEntries: () =>
      syncAllAccountingEntriesWithSupabase({ bypassCooldown: false, forceFull: false })
        .then((res) => {
          if (res?.entries) setAccountingEntriesForNotif(res.entries);
          emitAccountingEntriesUpdated();
        })
        .catch(() => {}),
    attendance: () =>
      syncAllAttendanceWithSupabase()
        .then((attRes) => {
          if (attRes.records) setGlobalAttendanceRecords(attRes.records);
        })
        .catch(() => {})
  };

  const lastDomainSyncAtRef = React.useRef<Record<string, number>>({});
  const inFlightDomainSyncRef = React.useRef<Set<string>>(new Set());

  const runSilentDomainSync = useCallback(
    (
      domains: Array<keyof typeof silentDomainSyncHandlersRef.current>,
      cooldownMs = 15000
    ) => {
      if (typeof window === 'undefined' || isDemoActive || isDemoMode() || !isLoggedIn) return;
      if (isOperationalHoursLocked || shouldBlockNonApjNetworkSync()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!getSupabaseClient()) return;

      const now = Date.now();
      for (const domain of domains) {
        const lastAt = lastDomainSyncAtRef.current[domain] || 0;
        if (now - lastAt < cooldownMs) continue;
        if (inFlightDomainSyncRef.current.has(domain)) continue;
        lastDomainSyncAtRef.current[domain] = now;
        inFlightDomainSyncRef.current.add(domain);
        const fn = silentDomainSyncHandlersRef.current[domain];
        Promise.resolve(fn())
          .catch(() => {})
          .finally(() => {
            inFlightDomainSyncRef.current.delete(domain);
          });
      }
    },
    [isDemoActive, isLoggedIn, isOperationalHoursLocked, shouldBlockNonApjNetworkSync]
  );

  const getDomainsForActiveTab = useCallback(
    (tabId: string): Array<keyof typeof silentDomainSyncHandlersRef.current> => {
      switch (tabId) {
        case 'dashboard':
          return ['medicines', 'transactions', 'opnameRecords', 'patientsFrontOffice', 'facilityProfiles', 'staff'];
        case 'fo-antrean':
        case 'fo-checkin':
        case 'fo-pasien':
        case 'fo-online':
          return ['patientsFrontOffice', 'facilityProfiles', 'schedules', 'staff', 'rme', 'labRecords'];
        case 'pos-kasir':
        case 'pos-resep':
          return ['medicines', 'promoDiscount', 'feeConfig', 'patientsFrontOffice', 'facilityProfiles', 'suppliersAndShifts', 'labRecords', 'prescriptions'];
        case 'pos-riwayat':
        case 'pos-mitra-orders':
        case 'pos-order-mitra':
          return ['transactions', 'medicines', 'mitra', 'promoDiscount', 'patientsFrontOffice', 'rme', 'staff', 'facilityProfiles'];
        case 'inv-stok':
          return ['medicines'];
        case 'inv-kelola-produk':
          return ['medicines', 'disposalHistory', 'purchaseReturns', 'purchaseInvoices', 'suppliersAndShifts'];
        case 'inv-kartu-stok':
          return ['stockMutations', 'medicines'];
        case 'inv-stok-opname':
          return ['opnameRecords', 'medicines', 'stockMutations'];
        case 'inv-faktur-beli':
          return ['purchaseInvoices', 'purchaseOrders', 'medicines', 'suppliersAndShifts', 'facilityProfiles'];
        case 'inv-retur-beli':
          return ['purchaseReturns', 'purchaseInvoices', 'medicines', 'suppliersAndShifts'];
        case 'inv-defecta':
          return ['medicines', 'purchaseOrders', 'purchaseInvoices', 'suppliersAndShifts'];
        case 'inv-konsinyasi':
          return ['consignment', 'medicines', 'suppliersAndShifts'];
        case 'keuangan-hutang-piutang':
          return ['purchaseInvoices', 'transactions', 'consignment', 'debtReceivableCashFlow', 'facilityProfiles'];
        case 'keuangan-labarugi':
          return ['transactions', 'purchaseInvoices', 'feeLedger', 'opnameRecords', 'disposalHistory', 'medicines', 'accountingEntries', 'debtReceivableCashFlow'];
        case 'keuangan-pencatatan':
          return ['transactions', 'feeLedger', 'accountingEntries', 'debtReceivableCashFlow', 'facilityProfiles'];
        case 'keuangan-pajak':
          return ['transactions', 'feeConfig', 'feeLedger', 'schedules', 'attendance', 'staff'];
        case 'rme-dokter':
        case 'rme-riwayat':
          return ['rme', 'labRecords', 'medicines', 'patientsFrontOffice', 'facilityProfiles', 'staff'];
        case 'rme-cek-lab':
        case 'rme-lab':
          return ['labRecords', 'medicines', 'patientsFrontOffice'];
        case 'rme-laporan':
          return ['rme', 'labRecords', 'morbidity', 'patientsFrontOffice'];
        case 'rme-jadwal':
          return ['schedules', 'staff', 'attendance'];
        case 'setup-mitra':
          return ['mitra'];
        case 'setup-supplier':
          return ['suppliersAndShifts'];
        case 'setup-diskon-promo':
        case 'setup-promo':
          return ['promoDiscount', 'medicines'];
        case 'setup-metode-pembayaran':
          return ['facilityProfiles'];
        case 'sys-marketing':
        case 'marketing-strategi':
          return ['marketing', 'promoDiscount', 'transactions', 'stockMutations', 'medicines', 'mitra', 'rme'];
        case 'setup-jasa':
          return ['feeConfig', 'feeLedger', 'staff'];
        case 'sys-cabang':
          return ['branchTransfers', 'facilityProfiles', 'staff', 'medicines', 'transactions'];
        case 'setup-database':
          return ['medicines', 'transactions', 'purchaseInvoices', 'rme', 'patientsFrontOffice', 'stockMutations'];
        case 'sys-audit':
          return ['facilityProfiles', 'staff', 'medicines', 'transactions'];
        default:
          return ['medicines', 'transactions', 'facilityProfiles', 'staff', 'patientsFrontOffice'];
      }
    },
    []
  );

  // Catat mode boot terakhir ('mobile' | 'desktop' | null) agar useEffect(activeTab) tidak memicu double-fetch
  // bersamaan dengan Wave 1 & 2 pada detik pertama boot atau saat berpindah mode.
  const lastBootSeedModeRef = React.useRef<'mobile' | 'desktop' | null>(null);

  const MOBILE_LITE_SYNC_DOMAINS = useMemo<Array<keyof typeof silentDomainSyncHandlersRef.current>>(
    () => ['medicines', 'opnameRecords', 'schedules', 'attendance', 'facilityProfiles'],
    []
  );

  // Silently synchronize relevant domain datasets when navigating between features (cooldown 5 menit untuk mencegah Egress berulang)
  useEffect(() => {
    if (!isLoggedIn || isDemoActive || isOperationalHoursLocked) {
      lastBootSeedModeRef.current = null;
      return;
    }
    const currentBootMode: 'mobile' | 'desktop' = isMobileMode ? 'mobile' : 'desktop';
    if (lastBootSeedModeRef.current !== currentBootMode) {
      lastBootSeedModeRef.current = currentBootMode;
      const now = Date.now();
      const bootSeededDomains: Array<keyof typeof silentDomainSyncHandlersRef.current> = isMobileMode
        ? ['facilityProfiles', 'staff', 'medicines', 'schedules', 'opnameRecords', 'attendance']
        : [
            'facilityProfiles',
            'staff',
            'medicines',
            'patientsFrontOffice',
            'transactions',
            'prescriptions',
            'promoDiscount',
            'attendance'
          ];
      bootSeededDomains.forEach((d) => {
        if (!lastDomainSyncAtRef.current[d]) {
          lastDomainSyncAtRef.current[d] = now;
        }
      });
    }
    const domains = isMobileMode ? MOBILE_LITE_SYNC_DOMAINS : getDomainsForActiveTab(activeTab);
    runSilentDomainSync(domains, 300000);
    if (!isMobileMode && (activeTab === 'pos-kasir' || activeTab === 'rme-cek-lab' || activeTab === 'rme-dokter')) {
      runSilentDomainSync(['labRecords', 'prescriptions', 'rme'], 120000);
    }
  }, [activeTab, isLoggedIn, isDemoActive, isOperationalHoursLocked, isMobileMode, MOBILE_LITE_SYNC_DOMAINS, getDomainsForActiveTab, runSilentDomainSync]);

  // Egress-safe fallback sync for active operational tabs (10 menit; profil fasilitas sudah real-time via server internal WS)
  useEffect(() => {
    if (typeof window === 'undefined' || !isLoggedIn || isDemoActive || isOperationalHoursLocked || isMobileMode) return;
    if (activeTab !== 'rme-dokter' && activeTab !== 'fo-antrean' && activeTab !== 'pos-resep' && activeTab !== 'pos-kasir') {
      return;
    }
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (shouldBlockNonApjNetworkSync()) return;
      if (activeTab === 'rme-dokter' || activeTab === 'fo-antrean') {
        runSilentDomainSync(['labRecords'], 600000);
      } else if (activeTab === 'pos-kasir' || activeTab === 'pos-resep') {
        runSilentDomainSync(['labRecords', 'prescriptions'], 600000);
      }
    }, 600000);
    return () => window.clearInterval(intervalId);
  }, [activeTab, isLoggedIn, isDemoActive, isOperationalHoursLocked, isMobileMode, runSilentDomainSync, shouldBlockNonApjNetworkSync]);

  // Silently re-sync active feature data when returning to the browser tab/window (cooldown 10 menit) atau segera saat koneksi internet pulih ('online')
  useEffect(() => {
    if (typeof window === 'undefined' || !isLoggedIn || isDemoActive || isOperationalHoursLocked) return;
    const handleReturnToApp = () => {
      if (document.visibilityState === 'hidden') return;
      if (shouldBlockNonApjNetworkSync()) return;
      const domains = isMobileMode ? MOBILE_LITE_SYNC_DOMAINS : getDomainsForActiveTab(activeTab);
      runSilentDomainSync(domains, 600000);
    };
    const handleReconnectOnline = () => {
      if (shouldBlockNonApjNetworkSync()) return;
      const domains: Array<keyof typeof silentDomainSyncHandlersRef.current> = isMobileMode
        ? MOBILE_LITE_SYNC_DOMAINS
        : Array.from(
            new Set<keyof typeof silentDomainSyncHandlersRef.current>([
              ...getDomainsForActiveTab(activeTab),
              'patientsFrontOffice',
              'medicines',
              'transactions'
            ])
          );
      runSilentDomainSync(domains, 15000);
    };
    window.addEventListener('focus', handleReturnToApp);
    window.addEventListener('online', handleReconnectOnline);
    document.addEventListener('visibilitychange', handleReturnToApp);
    return () => {
      window.removeEventListener('focus', handleReturnToApp);
      window.removeEventListener('online', handleReconnectOnline);
      document.removeEventListener('visibilitychange', handleReturnToApp);
    };
  }, [activeTab, isLoggedIn, isDemoActive, isOperationalHoursLocked, isMobileMode, MOBILE_LITE_SYNC_DOMAINS, getDomainsForActiveTab, runSilentDomainSync, shouldBlockNonApjNetworkSync]);

  if (showMitraPortal || showPublicPortal) {
    const initialUnifiedSection: 'order' | 'pasien' = showPublicPortal ? 'pasien' : 'order';
    return (
      <Suspense fallback={<TabLoadingFallback />}>
        <UnifiedCustomerPortalView
          initialSection={initialUnifiedSection}
          initialOrderRoom={unifiedOrderRoom}
          isDemoSandbox={isDemoActive}
          onResetDemo={handleResetDemoData}
          onExitDemo={handleExitDemoMode}
          allowReturnToStaffPreview={isLoggedIn && !openedViaDirectCustomerUrl}
          onBackToStaffPreview={() => {
            setShowMitraPortal(false);
            setShowPublicPortal(false);
            setPortalActivityLogs(loadPortalActivityLogs());
          }}
          onSwitchToStaffMobileMode={() => {
            try {
              window.sessionStorage.removeItem('latisha_mobile_manual_desktop_override');
            } catch {}
            stripStaleMobileUrlParamOnTabletOrDesktop();
            setShowMitraPortal(false);
            setShowPublicPortal(false);
            setIsMobileMode(isPhoneDevice());
          }}
          mitraList={mitraList}
          initialMedicines={medicines}
          initialPromos={promoAds}
          initialDiscounts={salesDiscounts}
          onRegisterMitra={(m) => handleAddMitra(m, { alreadySyncedToCloud: true })}
          onOrderSubmitted={(newOrd) => {
            setMitraOrders((prev) => {
              if (prev.some((o) => o.id === newOrd.id)) return prev;
              return [newOrd, ...prev];
            });
            setPortalActivityLogs(loadPortalActivityLogs());
          }}
          schedules={schedules}
          initialPatients={patients}
          onNewRegistrationSuccess={(newReg) => {
            setOnlineRegistrations((prev) => [newReg, ...prev]);
          }}
        />
      </Suspense>
    );
  }

  const syncDoctorStaffToDpjProfile = async (
    savedStaff: Staff,
    liveRolePerms: Record<string, string[]> = rolePermissions
  ) => {
    const staffRoles = getStaffActiveRoles(savedStaff, savedStaff.role);
    if (!staffRoles.includes('Dokter') || savedStaff.isDpj !== true) {
      return;
    }
    const currentDpj = getSavedDPJProfile();
    const nextDpj: DPJProfile = {
      ...currentDpj,
      name: savedStaff.name.trim(),
      phone: savedStaff.phone.trim() || currentDpj.phone,
      ...(savedStaff.sipNumber?.trim() ? { sip: savedStaff.sipNumber.trim() } : {}),
      ...(savedStaff.estrNumber?.trim() ? { idi: savedStaff.estrNumber.trim() } : {})
    };
    try {
      demoSetItem('latisha_dpj_profile', JSON.stringify(nextDpj));
      syncFacilityProfileToServer({
        pharmacy: getSavedPharmacyProfile(),
        apj: getSavedAPJProfile(),
        dpj: nextDpj
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('latisha_profile_updated', { detail: { source: 'dpj_registration' } })
        );
      }
    } catch {}

    setDoctors((prev) =>
      prev.map((doc, idx) =>
        idx === 0
          ? {
              ...doc,
              name: nextDpj.name,
              sip: nextDpj.sip || doc.sip,
              phone: nextDpj.phone || doc.phone,
              specialization: nextDpj.specialization || doc.specialization,
              schedule: nextDpj.schedule || doc.schedule
            }
          : doc
      )
    );

    if (!isDemoActive && !isDemoMode() && getSupabaseClient()) {
      await syncFacilityProfilesToSupabase({
        pharmacy: getSavedPharmacyProfile(),
        apj: getSavedAPJProfile(),
        dpj: nextDpj,
        rolePermissions: normalizeRolePermissionsMap(liveRolePerms)
      }).catch(() => {});
    }
  };

  const handleSelfRegisterStaff = async (incomingStaff: Staff): Promise<Staff> => {
    const finalRole = normalizeStaffRole(incomingStaff.role, 'Apoteker');
    const liveRolePermissions = demoGetItem('latisha_role_permissions')
      ? getSavedRolePermissions()
      : normalizeRolePermissionsMap(rolePermissions);
    const assignedPermissions = resolveRoleDefaultPermissions(finalRole, liveRolePermissions);

    const buildStaffWithId = (resolvedId: string): Staff =>
      ensurePrimaryOwnerStaffRole({
        ...incomingStaff,
        id: resolvedId,
        role: finalRole,
        roles: [finalRole],
        permissions: assignedPermissions,
        status: 'Menunggu Validasi',
        registeredAt: incomingStaff.registeredAt || new Date().toISOString()
      }).staff;

    let savedStaff: Staff;

    if (!isDemoActive && !isDemoMode()) {
      const regRes = await registerNewStaffToSupabase(buildStaffWithId, staffListRef.current);
      if (regRes.allCloudStaff && regRes.allCloudStaff.length > 0) {
        const pendingDeleteSet = new Set(getPendingDeleteIds('staff'));
        const syncedList = regRes.allCloudStaff
          .filter((s) => s?.id && !pendingDeleteSet.has(String(s.id).trim()))
          .map((s) => ensurePrimaryOwnerStaffRole(s).staff);
        if (syncedList.length > 0) {
          saveStaffListLocally(syncedList);
          setStaffList(syncedList);
        }
      }
      if (!regRes.success || !regRes.staff) {
        throw new Error(
          regRes.error ||
            'Pendaftaran gagal tersimpan ke database Supabase. Silakan periksa koneksi internet dan coba lagi.'
        );
      }
      savedStaff = regRes.staff;
      confirmCloudSync('staff', [savedStaff.id]);
    } else {
      const uniqueId = staffListRef.current.some(
        (s) => s.id.toLowerCase() === incomingStaff.id.toLowerCase()
      )
        ? generateNextStaffId(staffListRef.current)
        : incomingStaff.id;
      savedStaff = buildStaffWithId(uniqueId);
      setStaffList((prev) => {
        if (prev.some((s) => s.id.toLowerCase() === savedStaff.id.toLowerCase())) {
          return prev;
        }
        const nextList = [...prev, savedStaff];
        saveStaffListLocally(nextList);
        return nextList;
      });
      confirmCloudSync('staff', [savedStaff.id]);
    }

    addAuditLog(
      'Pegawai',
      `Registrasi mandiri akun pegawai ${savedStaff.name} (ID: ${savedStaff.id}, Role: ${savedStaff.role}, ${savedStaff.permissions?.length || 0} modul${savedStaff.isDpj ? ', Calon DPJ' : ''}) — menunggu validasi APJ / Owner`
    );
    return savedStaff;
  };

  const handleValidateStaffAccount = async (targetStaff: Staff) => {
    const validatedStaff: Staff = ensurePrimaryOwnerStaffRole({
      ...targetStaff,
      status: 'Aktif',
      validatedAt: new Date().toISOString(),
      validatedBy: userName || 'APJ / Owner'
    }).staff;

    markIdsPendingSync('staff', [validatedStaff.id]);
    setStaffList((prev) => {
      const nextList = prev.map((s) => (s.id === validatedStaff.id ? validatedStaff : s));
      saveStaffListLocally(nextList);
      return nextList;
    });

    if (!isDemoActive && !isDemoMode()) {
      await syncStaffToSupabase(validatedStaff)
        .then((res) => {
          if (res.success) confirmCloudSync('staff', [validatedStaff.id]);
        })
        .catch(() => {});
    } else {
      confirmCloudSync('staff', [validatedStaff.id]);
    }

    const validatedRoles = getStaffActiveRoles(validatedStaff, validatedStaff.role);
    if (validatedRoles.includes('Dokter') && validatedStaff.isDpj === true) {
      const liveRolePerms = demoGetItem('latisha_role_permissions')
        ? getSavedRolePermissions()
        : normalizeRolePermissionsMap(rolePermissions);
      await syncDoctorStaffToDpjProfile(validatedStaff, liveRolePerms);
    }

    setConfirmRejectPendingStaffId(null);
    addAuditLog(
      'Validasi Pegawai',
      `APJ / Owner (${userName}) memvalidasi & mengaktifkan akun pegawai ${validatedStaff.name} (ID: ${validatedStaff.id}, Role: ${validatedStaff.role}). Pegawai kini dapat login ke sistem.`
    );
    setStaffValidationToast(
      `Akun ${validatedStaff.name} (${validatedStaff.id}) telah divalidasi dan sekarang dapat login ke sistem.`
    );
    setTimeout(() => {
      setStaffValidationToast((prev) =>
        prev && prev.includes(validatedStaff.id) ? null : prev
      );
    }, 5000);
  };

  const handleRejectPendingStaff = async (targetStaff: Staff) => {
    const rejectedStaff: Staff = {
      ...targetStaff,
      status: 'Non-Aktif',
      validatedAt: new Date().toISOString(),
      validatedBy: userName || 'APJ / Owner'
    };

    markIdsPendingSync('staff', [rejectedStaff.id]);
    setStaffList((prev) => {
      const nextList = prev.map((s) => (s.id === rejectedStaff.id ? rejectedStaff : s));
      saveStaffListLocally(nextList);
      return nextList;
    });

    if (!isDemoActive && !isDemoMode()) {
      await syncStaffToSupabase(rejectedStaff)
        .then((res) => {
          if (res.success) confirmCloudSync('staff', [rejectedStaff.id]);
        })
        .catch(() => {});
    } else {
      confirmCloudSync('staff', [rejectedStaff.id]);
    }

    setConfirmRejectPendingStaffId(null);
    addAuditLog(
      'Validasi Pegawai',
      `APJ / Owner (${userName}) menolak / menonaktifkan pendaftaran akun pegawai ${rejectedStaff.name} (ID: ${rejectedStaff.id}).`
    );
    setStaffValidationToast(
      `Pendaftaran ${rejectedStaff.name} (${rejectedStaff.id}) ditolak (status Non-Aktif).`
    );
    setTimeout(() => {
      setStaffValidationToast((prev) =>
        prev && prev.includes(rejectedStaff.id) ? null : prev
      );
    }, 4500);
  };

  if (showStaffRegistration) {
    return (
      <Suspense fallback={<TabLoadingFallback />}>
        <PublicStaffRegistrationView
          staffList={staffList}
          branches={branches}
          rolePermissions={rolePermissions}
          isDemoSandbox={isDemoActive}
          isLoadingCloudStaff={isLoadingCloudStaff}
          cloudSyncError={cloudStaffSyncError}
          onRefreshCloudStaff={async () => {
            await refreshStaffFromCloud();
          }}
          onRegisterStaff={handleSelfRegisterStaff}
          onBackToLogin={(prefillStaff) => {
            setShowStaffRegistration(false);
            if (typeof window !== 'undefined') {
              try {
                const url = new URL(window.location.href);
                if (url.searchParams.get('view')?.toLowerCase() === 'registrasi-pegawai') {
                  url.searchParams.delete('view');
                  window.history.replaceState({}, '', url.toString());
                }
              } catch {}
            }
            if (prefillStaff) {
              setLoginNameInput(prefillStaff.name);
              setLoginIdInput(prefillStaff.id);
              setLoginErrorMessage('');
            }
          }}
        />
      </Suspense>
    );
  }

  // Login Screen if logged out
  const matchedLoginStaff = verifyStaffCredentials(loginNameInput, loginIdInput, staffList);
  const loginDeviceClass = detectDeviceClass();
  const isPhoneLoginDevice = loginDeviceClass === 'phone';

  if (!isLoggedIn) {
    return (
      <div className="fixed inset-0 bg-slate-950 overflow-y-auto custom-scrollbar z-50">
        <div className="min-h-full w-full flex flex-col items-center justify-start sm:justify-center p-3 sm:p-6">
          <div className="my-auto bg-white rounded-2xl sm:rounded-3xl w-full max-w-md md:max-w-3xl lg:max-w-4xl shadow-2xl overflow-hidden border border-slate-800">
            {/* Compact Responsive Brand Header */}
            <div className="px-4 py-4 sm:px-7 sm:py-5 bg-slate-900 border-b border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
              <div className="flex flex-col sm:flex-row items-center gap-3">
                <div className="w-12 h-12 sm:w-14 sm:h-14 bg-white p-1.5 rounded-2xl flex items-center justify-center shadow-lg shrink-0 overflow-hidden">
                  <img
                    src={`${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`}
                    alt="Logo Aplikasi Latisha Farma"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <h1 className="text-lg sm:text-xl font-black text-white tracking-wide leading-tight">
                    LATISHA FARMA
                  </h1>
                  <p className="text-[11px] sm:text-xs text-sky-400 font-bold uppercase tracking-wider mt-0.5">
                    Enterprise Pharmacy &amp; Clinic System
                  </p>
                </div>
              </div>
              <div className="hidden md:flex items-center gap-2 text-[11px] font-semibold text-slate-300 bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-700">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Portal Autentikasi Pegawai &amp; Akses Publik</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-100">
              {/* Left / Primary Column: Staff Login Form */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const demoBypass = isDemoActive || isDemoMode();

                  // Fast-path hemat kuota: jika akun non-APJ sudah terdeteksi secara lokal di luar jam operasional (07.00 - 20.30 WIB),
                  // langsung blokir login tanpa melakukan permintaan jaringan ke Supabase.
                  if (!demoBypass && !isWithinNonApjOperationalHours()) {
                    const localMatched = verifyStaffCredentials(loginNameInput, loginIdInput, staffList);
                    if (localMatched) {
                      const localRoles = getStaffActiveRoles(localMatched, localMatched.role);
                      const localHoursCheck = evaluateOperationalHoursAccess({
                        role: localMatched.role,
                        roles: localRoles,
                        staff: localMatched,
                        isDemo: false
                      });
                      if (localHoursCheck.isLocked) {
                        setLoginErrorMessage(localHoursCheck.lockReason);
                        return;
                      }
                    }
                  }

                  let candidateList = staffList;
                  let latestRolePerms = rolePermissions;
                  if (!demoBypass) {
                    const refreshedStaff = await refreshStaffFromCloud({ silent: true }).catch(() => null);
                    if (refreshedStaff && refreshedStaff.length > 0) {
                      candidateList = refreshedStaff;
                    }
                  }
                  const matched = verifyStaffCredentials(loginNameInput, loginIdInput, candidateList);
                  if (!matched) {
                    setLoginErrorMessage(
                      'Nama atau ID tidak ditemukan. Pastikan nama petugas (boleh nama saja atau dengan gelar) dan ID pegawai sesuai dengan data yang tersimpan di sistem.'
                    );
                    return;
                  }
                  if (matched.status === 'Menunggu Validasi') {
                    setLoginErrorMessage(
                      `Akun pegawai ${matched.name} (${matched.id}) sedang menunggu validasi oleh APJ / Owner. Anda baru dapat login ke sistem setelah data divalidasi.`
                    );
                    return;
                  }
                  if (matched.status !== 'Aktif') {
                    setLoginErrorMessage(
                      `Akun pegawai ${matched.name} (${matched.id}) saat ini berstatus Non-Aktif. Silakan hubungi APJ / Owner.`
                    );
                    return;
                  }

                  const roles = getStaffActiveRoles(matched, matched.role);
                  const primaryRole: StaffRole = roles.some((r) => isOwnerAdminRole(r))
                    ? 'APJ / Owner'
                    : roles[0];

                  // Enforce aturan jam operasional petugas non-APJ (07.00 - 20.30 WIB) sebelum mengunduh profil fasilitas / membuka sesi ERP
                  const loginHoursCheck = evaluateOperationalHoursAccess({
                    role: primaryRole,
                    roles,
                    staff: matched,
                    isDemo: demoBypass
                  });
                  if (loginHoursCheck.isLocked) {
                    setLoginErrorMessage(loginHoursCheck.lockReason);
                    return;
                  }

                  if (!demoBypass) {
                    const remoteProfiles = await fetchFacilityProfilesFromSupabase().catch(() => null);
                    if (remoteProfiles?.data) {
                      const applied = applyRemoteFacilityProfiles(remoteProfiles.data);
                      if (applied.rolePermissions) {
                        latestRolePerms = applied.rolePermissions;
                        setRolePermissions(applied.rolePermissions);
                      }
                      if (
                        Array.isArray(remoteProfiles.data.pharmacy?.liveQueue) ||
                        remoteProfiles.data.pharmacy?.liveQueueTombstones
                      ) {
                        const merged = mergeLiveQueues({
                          localQueue: queueRef.current,
                          remoteQueue: remoteProfiles.data.pharmacy?.liveQueue,
                          localTombstones: queueTombstonesRef.current,
                          remoteTombstones: remoteProfiles.data.pharmacy?.liveQueueTombstones,
                          localUpdatedAt: lastLocalQueueUpdatedAtRef.current,
                          remoteUpdatedAt: remoteProfiles.data.pharmacy?.liveQueueUpdatedAt
                        });
                        queueTombstonesRef.current = merged.tombstones;
                        const cleanedRemote = pruneCompletedQueueItems(
                          merged.queue,
                          rmeRecordsRef.current
                        );
                        lastRemoteQueueJsonRef.current = JSON.stringify(cleanedRemote);
                        if (merged.updatedAt) {
                          lastLocalQueueUpdatedAtRef.current = merged.updatedAt;
                        }
                        setQueue(cleanedRemote);
                      }
                    }
                  }

                  const nextPerms = resolveStaffEffectivePermissions(
                    matched,
                    primaryRole,
                    latestRolePerms
                  );

                  stripStaleMobileUrlParamOnTabletOrDesktop();
                  const shouldLockToMobile = isPhoneDevice();
                  lastDomainSyncAtRef.current = {};
                  setLoginErrorMessage('');
                  setActiveStaffId(matched.id);
                  setUserName(matched.name);
                  setActiveRole(primaryRole);
                  if (!nextPerms.includes(activeTab)) {
                    setActiveTab(nextPerms[0] || 'dashboard');
                  }
                  setIsMobileMode(shouldLockToMobile);
                  setMobileInitialTab(undefined);
                  setIsLoggedIn(true);
                  demoSetItem('latisha_is_logged_in', 'true');
                  addAuditLog(
                    'Auth',
                    `Pengguna ${matched.name} (ID: ${matched.id}) berhasil masuk dengan peran ${primaryRole} (${shouldLockToMobile ? 'Mode Mobile HP' : 'Mode Browser Komputer'})`
                  );
                }}
                className="md:col-span-7 p-4 sm:p-6 lg:p-7 space-y-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-100">
                  <span className="font-extrabold text-slate-800 text-xs sm:text-sm uppercase tracking-wide">
                    Login Pegawai / Petugas
                  </span>
                  {isPhoneLoginDevice ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-sky-800 bg-sky-50 px-2 py-0.5 rounded border border-sky-200">
                      <Smartphone className="w-3 h-3 shrink-0" />
                      Mode Mobile (HP)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      <Monitor className="w-3 h-3 shrink-0" />
                      Mode Browser Komputer ({loginDeviceClass === 'tablet' ? 'Tablet' : 'PC'})
                    </span>
                  )}
                </div>

                {isPhoneLoginDevice && (
                  <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl text-sky-900 text-[11px] flex items-start gap-2">
                    <Smartphone className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                    <span className="leading-snug">
                      Anda mengakses dari <strong>HP</strong>. Login melalui HP hanya diperbolehkan masuk ke <strong>Mode Mobile Pegawai</strong>.
                    </span>
                  </div>
                )}

                {/* Notification alert if rejected */}
                {loginErrorMessage && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl text-rose-800 text-xs flex items-start gap-2.5 animate-in fade-in">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <strong className="block font-bold">Autentikasi Gagal</strong>
                      <span className="leading-snug block break-words">{loginErrorMessage}</span>
                    </div>
                  </div>
                )}

                {/* 1. Nama Petugas */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <label className="block font-bold text-slate-700">Nama Petugas *</label>
                    <span className="text-[10px] text-slate-500 font-semibold">
                      Boleh nama saja atau dengan gelar
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="Masukkan nama petugas"
                      value={loginNameInput}
                      onChange={(e) => {
                        setLoginNameInput(e.target.value);
                        if (loginErrorMessage) setLoginErrorMessage('');
                      }}
                      className="w-full min-h-[44px] py-2.5 pr-3 pl-9 border rounded-xl font-bold bg-white text-slate-800 border-slate-300 focus:ring-2 focus:ring-sky-500 outline-none text-base sm:text-xs"
                    />
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  </div>
                </div>

                {/* 2. ID Pegawai */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <label className="block font-bold text-slate-700">ID Pegawai *</label>
                    <span className="text-[10px] text-slate-500 font-semibold">
                      Diinput manual (Kerahasiaan Terjaga)
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="Masukkan ID pegawai"
                      value={loginIdInput}
                      onChange={(e) => {
                        setLoginIdInput(e.target.value);
                        if (loginErrorMessage) setLoginErrorMessage('');
                      }}
                      className="w-full min-h-[44px] py-2.5 pr-3 pl-9 border rounded-xl font-mono font-bold bg-white text-slate-800 border-slate-300 focus:ring-2 focus:ring-sky-500 outline-none uppercase text-base sm:text-xs"
                    />
                    <IdCard className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  </div>
                </div>

                {/* 3. Hak Akses */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <label className="font-bold text-slate-700">Hak Akses (Peran / Jabatan)</label>
                    <span className="text-[10px] text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-flex items-center gap-1">
                      <Lock className="w-3 h-3 text-amber-600" /> Kolom Terkunci
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={
                        matchedLoginStaff
                          ? getStaffActiveRoles(matchedLoginStaff, matchedLoginStaff.role).join(', ')
                          : loginNameInput.trim() && loginIdInput.trim()
                          ? 'Nama atau ID tidak ditemukan'
                          : 'Otomatis terisi saat Nama & ID valid...'
                      }
                      readOnly
                      disabled
                      className={`w-full min-h-[44px] py-2.5 pr-3 pl-9 border rounded-xl font-bold cursor-not-allowed select-none transition text-xs ${
                        matchedLoginStaff
                          ? matchedLoginStaff.status === 'Aktif'
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                            : matchedLoginStaff.status === 'Menunggu Validasi'
                            ? 'bg-amber-50 text-amber-900 border-amber-300'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                          : loginNameInput.trim() && loginIdInput.trim()
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}
                    />
                    <ShieldCheck
                      className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                        matchedLoginStaff
                          ? matchedLoginStaff.status === 'Aktif'
                            ? 'text-emerald-600'
                            : matchedLoginStaff.status === 'Menunggu Validasi'
                            ? 'text-amber-600'
                            : 'text-rose-600'
                          : 'text-slate-400'
                      }`}
                    />
                  </div>
                  {matchedLoginStaff ? (
                    matchedLoginStaff.status === 'Menunggu Validasi' ? (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Akun <strong>{matchedLoginStaff.name}</strong> terdaftar namun berstatus{' '}
                          <strong>Menunggu Validasi APJ / Owner</strong>. Akses login dibuka setelah
                          data divalidasi.
                        </span>
                      </div>
                    ) : matchedLoginStaff.status !== 'Aktif' ? (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11px] font-bold text-rose-700">
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        <span>
                          Akun pegawai {matchedLoginStaff.name} berstatus Non-Aktif. Hubungi APJ /
                          Owner.
                        </span>
                      </div>
                    ) : (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11px] font-bold text-emerald-700">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>
                          Pegawai terverifikasi: {matchedLoginStaff.name} (
                          {
                            resolveStaffEffectivePermissions(
                              matchedLoginStaff,
                              matchedLoginStaff.role,
                              rolePermissions
                            ).length
                          }{' '}
                          Modul Akses)
                        </span>
                      </div>
                    )
                  ) : loginNameInput.trim() && loginIdInput.trim() ? (
                    <div className="mt-1.5 flex items-start gap-1.5 text-[11px] font-bold text-rose-600">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                      <span>Nama atau ID tidak ditemukan di data sistem</span>
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-400 mt-1">
                      Kolom ini otomatis mendeteksi peran resmi pegawai terdaftar dan terkunci untuk
                      keamanan.
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[46px] py-3 px-4 bg-sky-600 hover:bg-sky-700 text-white font-black rounded-xl shadow-lg transition text-xs tracking-wider uppercase cursor-pointer active:scale-[0.99] mt-1"
                >
                  Masuk ke Sistem Latisha Farma
                </button>

                {/* Link Registrasi Akun Pegawai */}
                <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowStaffRegistration(true)}
                    className="inline-flex items-center justify-center sm:justify-start gap-1.5 py-2 px-3 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 font-extrabold text-[11px] transition cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                    <span>Registrasi Akun Pegawai Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const shareUrl = getStaffRegistrationShareUrl(isDemoActive);
                      navigator.clipboard?.writeText(shareUrl).then(() => {
                        setCopiedStaffRegUrl(true);
                        setTimeout(() => setCopiedStaffRegUrl(false), 2200);
                      });
                    }}
                    className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 text-[11px] font-bold text-slate-600 hover:text-violet-700 hover:bg-slate-50 rounded-lg transition cursor-pointer"
                    title="Salin link halaman registrasi akun pegawai untuk dibagikan"
                  >
                    {copiedStaffRegUrl ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedStaffRegUrl ? 'Link Disalin!' : 'Salin Link Registrasi'}</span>
                  </button>
                </div>
              </form>

              {/* Right / Secondary Column: Mode Demo & Public / Mitra Portals */}
              <div className="md:col-span-5 p-4 sm:p-6 lg:p-7 bg-slate-50/70 flex flex-col justify-between gap-3 text-xs">
                {/* MODE DEMO / CLIENT PREVIEW SANDBOX ENTRY */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-amber-50 via-amber-50/70 to-orange-50 border border-amber-300 space-y-2.5 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <FlaskConical className="w-4 h-4 text-amber-700 shrink-0" />
                      <span className="font-black text-amber-950 text-[11px] uppercase tracking-wide">
                        Mode Demo / Klien Preview
                      </span>
                    </div>
                    <span className="px-2 py-0.5 bg-amber-300 text-amber-950 font-black text-[9px] rounded border border-amber-500 uppercase">
                      Sandbox Aman
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-900/90 leading-snug">
                    Coba seluruh fitur POS, E-Resep, Stok Opname multi-batch, &amp; Portal Mitra
                    dengan data contoh tanpa memengaruhi database produksi.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => handleEnterDemoMode('APJ / Owner')}
                      className="w-full min-h-[42px] py-2.5 px-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl transition text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <span>Masuk Mode Demo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEnterDemoMode('APJ / Owner', 'mitra')}
                      className="w-full min-h-[42px] py-2.5 px-3 bg-white hover:bg-amber-100 text-amber-950 font-bold rounded-xl border border-amber-300 transition text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Store className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>Demo Portal Mitra</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px]">
                    <span className="text-amber-800 font-semibold">
                      URL Klien:{' '}
                      <code className="bg-amber-200/60 px-1 py-0.5 rounded font-mono">
                        ?mode=demo
                      </code>
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyDemoShareLink}
                      className="inline-flex items-center gap-1 py-1 font-bold text-amber-900 hover:text-amber-950 underline cursor-pointer"
                    >
                      {copiedDemoUrl ? (
                        <Check className="w-3 h-3 text-emerald-700" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedDemoUrl ? 'Tautan Disalin!' : 'Salin Link Demo'}</span>
                    </button>
                  </div>
                </div>

                {/* APLIKASI MOBILE PEGAWAI / STAF LAPANGAN (PWA LITE) */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900 text-white border border-sky-500/40 space-y-2.5 shadow-sm">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="font-black text-white text-[11px] uppercase tracking-wide">
                        Aplikasi Mobile Pegawai (HP)
                      </span>
                    </div>
                    <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 font-mono font-bold text-[9px] rounded border border-emerald-400/40 uppercase">
                      Hemat Supabase
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">
                    Khusus Staf Apotek (Absensi GPS, Cek Stok &amp; Stok Opname). Instal dari tombol di bawah ini agar ikon aplikasi di layar HP langsung membuka <strong>Mode Mobile Pegawai</strong> (bukan Portal Pelanggan).
                  </p>
                  <div className="flex flex-col gap-2">
                    <PWAInstallButton
                      launchMode="mobile-staff"
                      label="Instal Aplikasi Mobile Pegawai di HP"
                    />
                  </div>
                </div>

                {/* Unified Customer & Patient Portal + QR Code */}
                <div className="space-y-2">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Aplikasi Pelanggan &amp; Pasien (PWA)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setUnifiedOrderRoom('REGULER');
                      setShowPublicPortal(false);
                      setShowMitraPortal(true);
                    }}
                    className="w-full min-h-[44px] py-2.5 px-3 bg-gradient-to-r from-emerald-600 to-sky-600 hover:from-emerald-700 hover:to-sky-700 text-white font-extrabold rounded-xl transition text-xs flex items-center justify-center gap-2 cursor-pointer shadow-sm text-center"
                  >
                    <Globe className="w-4 h-4 shrink-0" />
                    <span>Buka Aplikasi Pelanggan &amp; Pasien</span>
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setUnifiedOrderRoom('MITRA');
                        setShowPublicPortal(false);
                        setShowMitraPortal(true);
                      }}
                      className="min-h-[38px] py-2 px-2.5 bg-sky-50 hover:bg-sky-100 text-sky-900 font-bold rounded-xl border border-sky-200 transition text-[11px] flex items-center justify-center gap-1.5 cursor-pointer text-center"
                    >
                      <Store className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      <span>Order Mitra</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMitraPortal(false);
                        setShowPublicPortal(true);
                      }}
                      className="min-h-[38px] py-2 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold rounded-xl border border-emerald-200 transition text-[11px] flex items-center justify-center gap-1.5 cursor-pointer text-center"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Daftar Pasien</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowQrPortalModal(true)}
                    className="w-full min-h-[38px] py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl transition text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>QR Code &amp; Poster Apotek</span>
                  </button>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1 pt-0.5">
                    <a
                      href={buildPortalUrl({ view: 'portal-pelanggan' }, isDemoActive)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-600 hover:text-sky-800 font-bold hover:underline py-1"
                    >
                      ?view=portal-pelanggan ↗
                    </a>
                    <a
                      href={buildPortalUrl({ view: 'portal-mitra' }, isDemoActive)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-700 hover:text-emerald-900 font-bold hover:underline py-1"
                    >
                      /portal-mitra ↗
                    </a>
                    <a
                      href={getStaffRegistrationShareUrl(isDemoActive)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-violet-700 hover:text-violet-900 font-bold hover:underline py-1 inline-flex items-center gap-0.5"
                    >
                      <span>?view=registrasi-pegawai</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {showQrPortalModal && (
          <Suspense fallback={null}>
            <PortalQRGeneratorModal
              isOpen={showQrPortalModal}
              onClose={() => setShowQrPortalModal(false)}
              defaultTarget="unified"
              onOpenPortalPreview={(target) => {
                if (target === 'pasien') {
                  setShowMitraPortal(false);
                  setShowPublicPortal(true);
                } else {
                  setUnifiedOrderRoom(target === 'mitra' ? 'MITRA' : 'REGULER');
                  setShowPublicPortal(false);
                  setShowMitraPortal(true);
                }
              }}
            />
          </Suspense>
        )}
      </div>
    );
  }

  // Kunci akses otomatis di luar jam operasional (07.00 - 20.30 WIB) untuk seluruh petugas non-APJ
  // di browser desktop maupun mobile/PWA (menghentikan seluruh mount komponen & trafik Supabase).
  if (isOperationalHoursLocked) {
    return (
      <OperationalHoursLockView
        access={operationalHoursAccess}
        pharmacyName={getSavedPharmacyProfile().name || currentBranch.name || 'Apotek Latisha Farma'}
        userName={userName}
        activeRole={activeRole}
        onRecheckTime={() => setOperationalClockTick(Date.now())}
        onLogout={() => {
          try {
            window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
          } catch {}
          setIsLoggedIn(false);
          setIsMobileMode(detectSmartphoneBrowser());
          setMobileInitialTab(undefined);
          setLoginNameInput('');
          setLoginIdInput('');
          setLoginErrorMessage('');
          demoSetItem('latisha_is_logged_in', 'false');
        }}
      />
    );
  }

  // Derived staff, doctor, alarm, and badge values are memoized above early portal returns.

  return (
    <RoleAccessProvider activeRole={activeRole}>
    <div key={`workspace-${isDemoActive}-${demoResetVersion}`} className="flex flex-col h-screen overflow-hidden bg-slate-100 text-slate-800">
      {/* Persistent Sandbox / Demo Mode Indicator Banner */}
      {isDemoActive && (
        <div className="bg-gradient-to-r from-amber-400 via-amber-300 to-yellow-300 text-slate-950 border-b-2 border-amber-500 px-4 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0 z-40 shadow-sm text-xs">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 bg-slate-950 text-amber-300 px-2.5 py-1 rounded-lg font-black text-[11px] uppercase tracking-wider shadow-xs">
              <FlaskConical className="w-3.5 h-3.5" />
              MODE DEMO / SANDBOX
            </span>
            <span className="font-bold text-slate-900">
              Lingkungan uji coba terisolasi aktif — transaksi, resep, stok, & pesanan mitra tidak mengubah database asli apotek.
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 bg-white/85 px-2.5 py-1 rounded-lg border border-amber-600/30">
              <span className="text-[10px] font-bold text-slate-600 uppercase">Simulasi Peran:</span>
              <select
                value={activeRole}
                onChange={(e) => handleSwitchDemoRole(e.target.value as StaffRole)}
                className="bg-transparent text-slate-950 font-extrabold text-xs outline-none cursor-pointer"
              >
                <option value="APJ / Owner">APJ / Owner</option>
                <option value="Dokter">Dokter</option>
                <option value="Apoteker">Apoteker</option>
                <option value="Perawat">Perawat</option>
                <option value="Bidan">Bidan</option>
                <option value="Kasir & Front Office">Kasir & Front Office</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleResetDemoData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-50 text-slate-950 font-black border border-amber-700/40 shadow-xs transition cursor-pointer"
              title="Hapus semua perubahan demo & kembalikan dummy data awal"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
              <span>Reset Demo</span>
            </button>

            <button
              type="button"
              onClick={handleCopyDemoShareLink}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-950/10 hover:bg-amber-950/20 text-slate-950 font-bold border border-amber-700/30 transition cursor-pointer"
              title="Salin tautan khusus calon pelanggan (?mode=demo)"
            >
              {copiedDemoUrl ? <Check className="w-3.5 h-3.5 text-emerald-800" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedDemoUrl ? 'Link Disalin' : 'Salin Link Demo'}</span>
            </button>

            <button
              type="button"
              onClick={handleExitDemoMode}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-xs transition cursor-pointer"
              title="Keluar dari Mode Demo Sandbox & kembali ke sistem produksi"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar Demo</span>
            </button>
          </div>
        </div>
      )}

      {/* Non-blocking Demo Notification Toast */}
      {demoResetToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl border border-amber-400 flex items-center gap-2.5 text-xs font-bold">
          <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{demoResetToast}</span>
        </div>
      )}



      {/* Top Header (hidden in dedicated Latisha Mobile Lite mode for permanent mobile-only UX) */}
      {!isMobileMode && (
      <Header
        currentBranch={currentBranch}
        branches={branches}
        onSelectBranch={(b) => {
          setCurrentBranch(b);
          addAuditLog('Navigasi Cabang', `Beralih ke cabang ${b.name}`);
        }}
        activeRole={activeRole}
        userName={userName}
        currentStaff={currentStaff}
        allowedPermissions={allowedPermissions}
        isMobileMode={isMobileMode}
        onToggleMobileMode={() => {
          if (isPhoneDevice()) {
            setIsMobileMode(true);
            return;
          }
          if (!attendanceGate.canAccessDesktop) {
            if (isMobileMode) {
              setIsMobileMode(false);
              setMobileInitialTab(undefined);
            } else {
              setMobileInitialTab(attendanceGate.state === 'CHECKED_OUT' ? 'cekstok' : 'absensi');
              setIsMobileMode(true);
            }
            return;
          }
          const nextMobile = !isMobileMode;
          try {
            if (nextMobile) {
              window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
            } else {
              window.sessionStorage.setItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY, '1');
            }
          } catch {}
          setMobileInitialTab(undefined);
          setIsMobileMode(nextMobile);
        }}
        onLogout={() => {
          try {
            window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
          } catch {}
          setIsLoggedIn(false);
          setIsMobileMode(detectSmartphoneBrowser());
          setMobileInitialTab(undefined);
          setLoginNameInput('');
          setLoginIdInput('');
          setLoginErrorMessage('');
          demoSetItem('latisha_is_logged_in', 'false');
        }}
        onSyncNow={handleSyncNow}
        isSyncing={isSyncing}
        onOpenLiveMonitor={() => {
          if (attendanceGate.canAccessDesktop) handleNavigateTab('fo-antrean');
        }}
        onOpenSettings={(tab) => {
          if (!attendanceGate.canAccessDesktop) return;
          setSettingsInitialTab(tab || 'apotek');
          setIsSettingsModalOpen(true);
        }}
        pendingShiftApprovalCount={pendingShiftApprovalCount}
        onNavigateToCashierShiftApproval={() => {
          if (attendanceGate.canAccessDesktop) handleNavigateTab('pos-kasir');
        }}
        negativeStockPriorityCount={negativeStockMedicines.length}
        onNavigateToPriorityOpname={handleNavigateToPriorityOpname}
        pendingStaffValidationCount={pendingValidationStaff.length}
        onOpenStaffValidation={() => {
          if (!attendanceGate.canAccessDesktop) return;
          setSettingsInitialTab('pegawai');
          setIsSettingsModalOpen(true);
        }}
        pendingMitraValidationCount={pendingValidationMitraList.length}
        onNavigateToMitraValidation={() => {
          if (attendanceGate.canAccessDesktop) handleNavigateTab('setup-mitra');
        }}
        isDemoMode={isDemoActive}
        onResetDemo={handleResetDemoData}
        onExitDemo={handleExitDemoMode}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
        isDesktopSidebarCollapsed={isDesktopSidebarCollapsed}
        onToggleDesktopSidebar={() => {
          setIsDesktopSidebarCollapsed((prev) => {
            const next = !prev;
            demoSetItem('latisha_desktop_sidebar_collapsed', String(next));
            return next;
          });
        }}
        activeCashierShift={activeCashierShift}
        schedules={schedules}
        staffList={effectiveStaffList}
        onNavigateToCashier={() => {
          if (attendanceGate.canAccessDesktop) handleNavigateTab('pos-kasir');
        }}
        onlineStaffCount={staffPresence.snapshot.onlineCount}
        quotaRiskLevel={staffPresence.snapshot.diagnostics.riskLevel}
        hasActiveStaffWarning={Boolean(staffPresence.activeAlert)}
        onOpenStaffMonitor={
          isEffectiveOwnerAdmin
            ? () => {
                setIsStaffMonitorOpen(true);
                staffPresence.refreshSnapshot();
              }
            : undefined
        }
      />
      )}

      {/* Modal Pemantauan Petugas Aktif, Deteksi Kuota Supabase & Pesan Peringatan (Khusus APJ / Owner) */}
      {isEffectiveOwnerAdmin && (
        <StaffActivityMonitorModal
          isOpen={isStaffMonitorOpen}
          onClose={() => setIsStaffMonitorOpen(false)}
          isWsConnected={staffPresence.isWsConnected}
          snapshot={staffPresence.snapshot}
          activeAlert={staffPresence.activeAlert}
          staffList={staffList}
          currentSessionId={staffPresence.currentSessionId}
          currentDeviceId={staffPresence.currentDeviceId}
          onRefresh={staffPresence.refreshSnapshot}
          onPublishAlert={staffPresence.publishAlert}
          onClearAlert={staffPresence.clearAlert}
          onForceLogoutSession={async (targetSessionId, targetStaffName, isLegacyClient) => {
            const res = await staffPresence.forceLogoutSession(
              targetSessionId,
              'Sesi Anda ditutup oleh APJ / Owner dari Pemantauan Petugas Aktif.'
            );
            if (res.ok) {
              addAuditLog(
                'Keamanan Sesi',
                `APJ mengeluarkan sesi ${targetStaffName} (${targetSessionId})${isLegacyClient ? ' [klien versi sebelumnya]' : ''}`
              );
            }
            return res;
          }}
        />
      )}

      {/* Global Super Admin Audio & Visual Alarm for Non-Clinic Psikotropik / Antibiotik Sales (All Modes) */}
      {isSuperAdminLoggedIn && activeRestrictedSaleAlarms.length > 0 && (
        <div
          role="alert"
          aria-live="assertive"
          data-restricted-alarm-banner="true"
          className="bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 text-white border-b-2 border-amber-300 px-3 sm:px-5 py-2.5 shadow-lg z-40 shrink-0"
        >
          <div className="max-w-7xl mx-auto space-y-2">
            {activeRestrictedSaleAlarms.map((alarm, idx) => (
              <div
                key={alarm.id}
                className={`flex flex-col md:flex-row md:items-center justify-between gap-2.5 ${
                  idx > 0 ? 'pt-2 border-t border-white/20' : ''
                }`}
              >
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <span className="p-2 bg-white/20 rounded-xl shrink-0 animate-pulse border border-white/30">
                    <Siren className="w-5 h-5 text-amber-200" />
                  </span>
                  <div className="min-w-0 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-amber-300 text-slate-950 font-black text-[10px] uppercase tracking-wider">
                        ALARM OBAT TERBATAS
                      </span>
                      <span className="font-black text-xs sm:text-sm tracking-tight text-white">
                        Akun {alarm.cashierName} melakukan penjualan {alarm.categoryLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-rose-100 mt-0.5 break-words">
                      No. Transaksi <strong className="font-mono text-white">#{alarm.trxId}</strong> · Jalur{' '}
                      <strong className="text-amber-200">{alarm.trxType}</strong> (Di luar jalur Pasien Klinik) ·{' '}
                      <span>{alarm.timestampLabel}</span> · Obat:{' '}
                      <strong className="text-white">
                        {alarm.flaggedItems
                          .map((it) => `${it.name} (${it.qty} ${it.unit})`)
                          .join(', ')}
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {idx === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isAlarmAudioMuted) {
                          setIsAlarmAudioMuted(false);
                        } else {
                          stopRestrictedSaleAlarmAudio();
                          setIsAlarmAudioMuted(true);
                        }
                      }}
                      className="px-2.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                      title={
                        isAlarmAudioMuted
                          ? 'Aktifkan kembali suara alarm peringatan'
                          : 'Bisukan suara alarm sementara'
                      }
                    >
                      {isAlarmAudioMuted ? (
                        <VolumeX className="w-3.5 h-3.5 text-amber-200" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-amber-200 animate-pulse" />
                      )}
                      <span>{isAlarmAudioMuted ? 'Bunyikan Alarm' : 'Bisukan Suara'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleAcknowledgeRestrictedAlarm(alarm, true)}
                    className="px-4 py-2 rounded-xl bg-amber-300 hover:bg-amber-200 text-slate-950 font-black text-xs shadow-md inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Silahkan Cek</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notifikasi Validasi Akun Pegawai Baru (Khusus APJ / Owner) */}
      {isSuperAdminLoggedIn && pendingValidationStaff.length > 0 && (
        <div
          role="region"
          aria-label="Notifikasi validasi akun pegawai baru"
          className="bg-gradient-to-r from-amber-50 via-amber-100/90 to-orange-50 text-amber-950 border-b-2 border-amber-400 px-3 sm:px-5 py-2.5 shadow-sm z-30 shrink-0"
        >
          <div className="max-w-7xl mx-auto space-y-2">
            {pendingValidationStaff.map((pendingSt, idx) => {
              const pendingRoles = getStaffActiveRoles(pendingSt, pendingSt.role);
              const isConfirmingReject = confirmRejectPendingStaffId === pendingSt.id;
              return (
                <div
                  key={pendingSt.id}
                  className={`flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                    idx > 0 ? 'pt-2 border-t border-amber-300/70' : ''
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <span className="p-2 bg-amber-500 text-white rounded-xl shrink-0 shadow-2xs">
                      <Bell className="w-4 h-4 animate-bounce" />
                    </span>
                    <div className="min-w-0 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white font-black text-[10px] uppercase tracking-wider">
                          VALIDASI PEGAWAI BARU
                        </span>
                        <span className="font-mono font-black text-sky-800 bg-white px-2 py-0.5 rounded border border-sky-300 text-[10px]">
                          {pendingSt.id}
                        </span>
                        <span className="font-black text-xs sm:text-sm text-slate-900">
                          {pendingSt.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-violet-100 text-violet-900 border border-violet-300 font-bold text-[10px]">
                          {pendingRoles.join(', ')}
                        </span>
                        {pendingSt.isDpj && pendingRoles.includes('Dokter') && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-[10px]">
                            Calon DPJ
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-amber-900 mt-0.5 break-words">
                        Pegawai mendaftar mandiri dan menunggu validasi APJ / Owner sebelum dapat login ke sistem.
                        {' · '}WA/HP: <strong className="font-mono">{pendingSt.phone}</strong>
                        {pendingSt.sipNumber && (
                          <>
                            {' · '}SIP: <strong className="font-mono">{pendingSt.sipNumber}</strong>
                          </>
                        )}
                        {pendingSt.estrNumber && (
                          <>
                            {' · '}E-STR: <strong className="font-mono">{pendingSt.estrNumber}</strong>
                          </>
                        )}
                        {pendingSt.sipbNumber && (
                          <>
                            {' · '}SIPB/E-STR: <strong className="font-mono">{pendingSt.sipbNumber}</strong>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleValidateStaffAccount(pendingSt)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <CheckCircle className="w-4 h-4" />
                      <span>Validasi &amp; Aktifkan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsInitialTab('pegawai');
                        setIsSettingsModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-amber-50 text-amber-950 border border-amber-300 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Tinjau Data</span>
                    </button>
                    {isConfirmingReject ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleRejectPendingStaff(pendingSt)}
                          className="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] cursor-pointer transition"
                        >
                          Yakin Tolak
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRejectPendingStaffId(null)}
                          className="px-2 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-[11px] cursor-pointer transition"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRejectPendingStaffId(pendingSt.id)}
                        className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] cursor-pointer transition"
                      >
                        Tolak
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notifikasi Validasi Pendaftaran Mitra Baru dari Portal Mitra */}
      {pendingValidationMitraList.length > 0 &&
        (isSuperAdminLoggedIn || allowedPermissions.includes('setup-mitra')) &&
        activeTab !== 'setup-mitra' && (
          <div
            role="region"
            aria-label="Notifikasi pendaftaran mitra baru dari Portal Mitra"
            className="bg-gradient-to-r from-emerald-50 via-teal-50/90 to-amber-50 text-slate-900 border-b-2 border-emerald-400 px-3 sm:px-5 py-2.5 shadow-sm z-30 shrink-0"
          >
            <div className="max-w-7xl mx-auto space-y-2">
              {pendingValidationMitraList.map((pendingMitra, idx) => (
                <div
                  key={pendingMitra.id}
                  className={`flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                    idx > 0 ? 'pt-2 border-t border-emerald-300/70' : ''
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <span className="p-2 bg-emerald-600 text-white rounded-xl shrink-0 shadow-2xs">
                      <Handshake className="w-4 h-4 animate-bounce" />
                    </span>
                    <div className="min-w-0 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white font-black text-[10px] uppercase tracking-wider">
                          PENDAFTARAN MITRA BARU · PORTAL MITRA
                        </span>
                        <span className="font-mono font-black text-indigo-800 bg-white px-2 py-0.5 rounded border border-indigo-300 text-[10px]">
                          {pendingMitra.id}
                        </span>
                        <span className="font-black text-xs sm:text-sm text-slate-900">
                          {pendingMitra.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-[10px]">
                          {pendingMitra.category || 'Klinik Pratama'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700 mt-0.5 break-words">
                        Menunggu pemeriksaan dokumen file izin operasional &amp; validasi pendaftaran.
                        {' · '}No. Izin: <strong className="font-mono">{pendingMitra.licenseNo}</strong>
                        {' · '}Telp/WA: <strong className="font-mono">{pendingMitra.phone}</strong>
                        {pendingMitra.picName ? ` · PIC: ${pendingMitra.picName}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const nowIso = new Date().toISOString();
                        handleUpdateMitra({
                          ...pendingMitra,
                          validationStatus: 'Tervalidasi',
                          validatedAt: nowIso,
                          validatedBy: userName,
                          rejectionReason: undefined
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <CheckCircle className="w-4 h-4" />
                      <span>Validasi &amp; Setujui</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavigateTab('setup-mitra')}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 text-emerald-950 border border-emerald-300 font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Lihat File Izin &amp; Tinjau Data</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Toast Konfirmasi Validasi Pegawai (APJ / Owner) */}
      {isSuperAdminLoggedIn && staffValidationToast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 left-4 z-50 max-w-md w-[calc(100vw-2rem)] animate-in fade-in slide-in-from-bottom-2"
        >
          <div className="rounded-2xl border border-emerald-400 bg-slate-900 text-white shadow-xl p-3.5 flex items-start gap-3 text-xs">
            <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-300 shrink-0">
              <CheckCircle className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-black text-xs text-emerald-300">Validasi Pegawai Diperbarui</div>
              <p className="text-[11px] text-slate-200 mt-0.5 leading-relaxed break-words">
                {staffValidationToast}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStaffValidationToast(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              aria-label="Tutup notifikasi validasi pegawai"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Notifikasi Toast Backup Otomatis Harian (APJ / Owner) */}
      {isSuperAdminLoggedIn && autoBackupToast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 right-4 z-50 max-w-md w-[calc(100vw-2rem)] animate-in fade-in slide-in-from-bottom-2"
        >
          <div
            className={`rounded-2xl border shadow-xl p-3.5 flex items-start gap-3 text-xs ${
              autoBackupToast.type === 'success'
                ? 'bg-slate-900 text-white border-emerald-500/50'
                : 'bg-rose-950 text-rose-50 border-rose-500/60'
            }`}
          >
            <div
              className={`p-2 rounded-xl shrink-0 ${
                autoBackupToast.type === 'success'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              <FolderArchive className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-black text-xs flex items-center gap-1.5">
                <span>
                  {autoBackupToast.type === 'success'
                    ? 'Backup Otomatis Harian Selesai'
                    : 'Backup Otomatis Harian Gagal'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed break-words">
                {autoBackupToast.message}
              </p>
              <div className="flex items-center gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('setup-database');
                    setAutoBackupToast(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] transition cursor-pointer"
                >
                  Lihat Folder Backups
                </button>
                <button
                  type="button"
                  onClick={() => setAutoBackupToast(null)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-bold text-[11px] transition cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAutoBackupToast(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              aria-label="Tutup notifikasi backup"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main View Area */}
      <div className="flex flex-1 overflow-hidden min-w-0">
        {/* Sidebar Navigation (hidden in Mobile Mode or while Desktop Access is locked by Attendance Gate) */}
        {!isMobileMode && attendanceGate.canAccessDesktop && (
          <Sidebar
            activeTab={pendingTabTarget || activeTab}
            setActiveTab={handleNavigateTab}
            pendingResepCount={pendingResepCount}
            pendingOnlineCount={pendingOnlineCount}
            pendingMitraOrdersCount={pendingMitraOrdersCount}
            pendingMitraValidationCount={pendingValidationMitraList.length}
            activeRole={activeRole}
            allowedPermissions={allowedPermissions}
            staffRoles={currentStaffRoles}
            isMobileDrawerOpen={isSidebarOpen}
            onCloseMobileDrawer={() => setIsSidebarOpen(false)}
            isDesktopCollapsed={isDesktopSidebarCollapsed}
            apjStaffAlert={staffPresence.visibleSidebarAlertForNonApj}
          />
        )}

        {/* Viewport Content */}
        <main
          className={
            isMobileMode
              ? 'flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden p-2 sm:p-4 pb-20 custom-scrollbar bg-slate-100 print:p-0 print:bg-white'
              : 'flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden p-3 sm:p-4 lg:p-6 pb-24 sm:pb-20 lg:pb-20 custom-scrollbar bg-slate-100 print:p-0 print:bg-white'
          }
        >
          {/* Pesan Peringatan APJ untuk pengguna Non-APJ yang sedang membuka Mode Mobile (karena Sidebar Desktop disembunyikan) */}
          {isMobileMode &&
            !isEffectiveOwnerAdmin &&
            staffPresence.visibleSidebarAlertForNonApj && (
              <div
                role="alert"
                className={`no-print print:hidden mb-3 p-3 rounded-2xl border shadow-xs text-xs ${
                  staffPresence.visibleSidebarAlertForNonApj.severity === 'danger'
                    ? 'bg-rose-50 border-rose-300 text-rose-950'
                    : staffPresence.visibleSidebarAlertForNonApj.severity === 'info'
                    ? 'bg-sky-50 border-sky-300 text-sky-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <div className="font-black text-[11px] uppercase tracking-wider">
                  {staffPresence.visibleSidebarAlertForNonApj.severity === 'danger'
                    ? 'Peringatan Penting APJ / Owner'
                    : staffPresence.visibleSidebarAlertForNonApj.severity === 'info'
                    ? 'Informasi APJ / Owner'
                    : 'Peringatan APJ / Owner'}
                </div>
                <p className="mt-1 font-semibold leading-relaxed whitespace-pre-wrap">
                  {staffPresence.visibleSidebarAlertForNonApj.message}
                </p>
              </div>
            )}
          {/* Pre-Enforcement Notice Banner (before 1 Desember 2026) for all non-APJ/Owner accounts in non-Demo mode */}
          {!isMobileMode && attendanceGate.state === 'PRE_ENFORCEMENT' && !dismissedPreGateBanner && (
            <div className="no-print print:hidden mb-4 p-3.5 rounded-2xl bg-slate-900 text-white border border-teal-500/50 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5">
                <span className="p-2 bg-teal-500/20 text-teal-300 rounded-xl shrink-0">
                  <Clock className="w-4 h-4" />
                </span>
                <div>
                  <p className="font-black text-teal-300 text-xs sm:text-sm">
                    Pemberitahuan Kebijakan Wajib Check-In Absensi — Efektif 1 Desember 2026
                  </p>
                  <p className="text-[11px] text-slate-200 mt-0.5 leading-relaxed">
                    Mulai <strong>1 Desember 2026</strong>, seluruh akun petugas (non-APJ/Owner) wajib melakukan{' '}
                    <strong>Check-In absensi</strong> sebelum dapat mengakses aplikasi Latisha Enterprise.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!attendanceGate.todayRecord?.checkInTime && (
                  <button
                    type="button"
                    onClick={() => {
                      if (allowedPermissions.includes('rme-jadwal')) {
                        handleNavigateTab('rme-jadwal');
                      } else {
                        setMobileInitialTab('absensi');
                        setIsMobileMode(true);
                      }
                    }}
                    className="px-3 py-1.5 bg-teal-500 hover:bg-teal-400 text-slate-950 rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Check-In Hari Ini</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDismissedPreGateBanner(true)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer transition"
                  title="Tutup pemberitahuan"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Global User Alarm Banner when user has not done Stock Opname in the last 4 months (shown outside StockOpnameView since StockOpnameView renders its own detailed alarm) */}
          {!isMobileMode && attendanceGate.canAccessDesktop && activeTab !== 'inv-stok-opname' && currentUserOpnameAlarmInfo.shouldWarn && (
            <div className="no-print print:hidden mb-4 p-3.5 rounded-2xl bg-gradient-to-r from-rose-600 via-red-600 to-rose-700 text-white border-2 border-rose-300 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5">
                <span className="p-2 bg-white/20 rounded-xl shrink-0 animate-bounce">
                  <AlertCircle className="w-5 h-5 text-amber-200" />
                </span>
                <div>
                  <p className="font-black text-xs sm:text-sm tracking-wide uppercase">
                    PERINGATAN ! ANDA BELUM MELAKUKAN STOK OPNAME. SEGERA LAKUKAN OPNAME !!!
                  </p>
                  <p className="text-[11px] text-rose-100 mt-0.5">
                    Akun <strong>{userName}</strong> belum tercatat melakukan kegiatan Stok Opname dalam 4 bulan terakhir
                    {currentUserOpnameAlarmInfo.lastUserOpnameDate
                      ? ` (terakhir: ${currentUserOpnameAlarmInfo.lastUserOpnameDate})`
                      : ''}
                    .
                  </p>
                </div>
              </div>
              {allowedPermissions.includes('inv-stok-opname') && (
                <button
                  type="button"
                  onClick={() => handleNavigateTab('inv-stok-opname')}
                  className="px-3.5 py-2 bg-white hover:bg-amber-100 text-rose-700 rounded-xl font-black text-xs shrink-0 shadow-xs cursor-pointer transition"
                >
                  Buka Stok Opname Sekarang &rarr;
                </button>
              )}
            </div>
          )}

          {/* Global Overdue Check-In Alert (> 5 mins past shift start) for logged-in user */}
          {attendanceGate.canAccessDesktop && overdueCurrentUserSchedules.length > 0 && !dismissedCheckInBanner && activeTab !== 'rme-jadwal' && (
            <div className="no-print print:hidden mb-4 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5">
                <span className="p-2 bg-rose-600 text-white rounded-xl shrink-0">
                  <AlertCircle className="w-4 h-4" />
                </span>
                <div>
                  <p className="font-black text-rose-900 text-xs sm:text-sm">
                    Anda Belum Check-In Absensi ({overdueCurrentUserSchedules[0].staffName})
                  </p>
                  <p className="text-[11px] text-amber-900 mt-0.5">
                    Jadwal shift Anda mulai pukul{' '}
                    <strong>{overdueCurrentUserSchedules[0].startTime} WIB</strong> telah lewat lebih dari 5 menit dan belum tercatat check-in.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playCheckInOverdueAlarmAndVoice().catch(() => {});
                  }}
                  className="px-3 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold text-[11px] flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Putar Suara</span>
                </button>
                {allowedPermissions.includes('rme-jadwal') && (
                  <button
                    type="button"
                    onClick={() => handleNavigateTab('rme-jadwal')}
                    className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Check-In Sekarang</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDismissedCheckInBanner(true)}
                  className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-100 cursor-pointer transition"
                  title="Tutup peringatan sementara"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Global Notification Banner: Approved Procurement Requests for Submitting Staff */}
          {!isMobileMode &&
            attendanceGate.canAccessDesktop &&
            unackedApprovedProcurements.length > 0 &&
            activeTab !== 'keuangan-pencatatan' && (
              <div className="no-print print:hidden mb-4 p-3.5 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-300 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-start sm:items-center gap-2.5">
                  <span className="p-2 bg-emerald-600 text-white rounded-xl shrink-0">
                    <CheckCircle className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="font-black text-emerald-950 text-xs sm:text-sm">
                      {unackedApprovedProcurements.length === 1
                        ? `Pengajuan Pengadaan Anda Disetujui APJ / Owner (${unackedApprovedProcurements[0].description})`
                        : `${unackedApprovedProcurements.length} Pengajuan Pengadaan Anda Telah Disetujui APJ / Owner`}
                    </p>
                    <p className="text-[11px] text-emerald-900 mt-0.5">
                      {unackedApprovedProcurements.length === 1 ? (
                        <>
                          Nominal disetujui:{' '}
                          <strong className="font-mono">
                            Rp{' '}
                            {Math.round(
                              Number(
                                unackedApprovedProcurements[0].procurementApprovedAmount ??
                                  unackedApprovedProcurements[0].amount
                              ) || 0
                            ).toLocaleString('id-ID')}
                          </strong>{' '}
                          (Tgl Pengajuan: {unackedApprovedProcurements[0].date}) • Disetujui oleh{' '}
                          <strong>
                            {unackedApprovedProcurements[0].procurementReviewedBy || 'APJ / Owner'}
                          </strong>
                          {unackedApprovedProcurements[0].procurementReviewNote
                            ? ` • Catatan: "${unackedApprovedProcurements[0].procurementReviewNote}"`
                            : ''}
                        </>
                      ) : (
                        <>
                          {unackedApprovedProcurements
                            .slice(0, 2)
                            .map((item) => item.description)
                            .join(', ')}
                          {unackedApprovedProcurements.length > 2
                            ? ` (+${unackedApprovedProcurements.length - 2} lainnya)`
                            : ''}{' '}
                          telah disetujui APJ / Owner.
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(isOwnerAdminRole(activeRole) ||
                    allowedPermissions.includes('keuangan-pencatatan') ||
                    allowedPermissions.includes('keuangan-pencatatan-biaya')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountingInitialBiayaSubView('pengajuan');
                        setAccountingInitialProcurementFilter('APPROVED');
                        setAccountingInitialBiayaSubViewTrigger((t) => t + 1);
                        handleNavigateTab('keuangan-pencatatan');
                      }}
                      className="px-3.5 py-1.5 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <span>Lihat Pengajuan</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const idsToDismiss = unackedApprovedProcurements.map((item) => item.id);
                      setDismissedProcurementIds((prev) =>
                        Array.from(new Set([...prev, ...idsToDismiss]))
                      );
                      acknowledgeApprovedProcurementsForStaff(unackedApprovedProcurements, userName);
                      setProcurementAckRevision((r) => r + 1);
                    }}
                    className="relative z-10 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 shadow-xs cursor-pointer transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Tandai Sudah Dibaca</span>
                  </button>
                </div>
              </div>
            )}

          {/* Global Notification Banner for APJ / Owner: Pending Procurement Corrections */}
          {!isMobileMode &&
            attendanceGate.canAccessDesktop &&
            pendingCorrectionProcurements.length > 0 &&
            activeTab !== 'keuangan-pencatatan' && (
              <div className="no-print print:hidden mb-4 p-3.5 rounded-2xl bg-gradient-to-r from-violet-50 via-fuchsia-50 to-violet-50 border border-violet-300 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-start sm:items-center gap-2.5">
                  <span className="p-2 bg-violet-600 text-white rounded-xl shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="font-black text-violet-950 text-xs sm:text-sm">
                      {pendingCorrectionProcurements.length === 1
                        ? `1 Koreksi Pengadaan Pasca-Pembelian Menunggu Validasi APJ (${pendingCorrectionProcurements[0].description})`
                        : `${pendingCorrectionProcurements.length} Koreksi Pengadaan Pasca-Pembelian Menunggu Validasi APJ`}
                    </p>
                    <p className="text-[11px] text-violet-900 mt-0.5">
                      Petugas telah mengirim penyesuaian harga/jumlah aktual setelah pembelian barang. Segera validasi agar catatan Biaya Lain-Lain akurat.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAccountingInitialBiayaSubView('pengajuan');
                    setAccountingInitialProcurementFilter('CORRECTION_PENDING');
                    setAccountingInitialBiayaSubViewTrigger((t) => t + 1);
                    handleNavigateTab('keuangan-pencatatan');
                  }}
                  className="px-3.5 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-xl font-extrabold text-[11px] flex items-center gap-1.5 shrink-0 shadow-xs cursor-pointer transition"
                >
                  <span>Validasi Koreksi</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

          {/* Mobile Field Staff Mode View */}
          <div className={isTabTransitionPending ? 'opacity-80 transition-opacity duration-150' : ''}>
          <Suspense fallback={<TabLoadingFallback />}>
          {isMobileMode ? (
            <MobileFieldStaffView
              medicines={medicines}
              queue={queue}
              transactions={transactions}
              onApplyStockOpname={handleApplyStockOpname}
              onCloseMobileMode={() => {
                if (detectSmartphoneBrowser()) return;
                setIsMobileMode(false);
                setMobileInitialTab(undefined);
              }}
              onLogout={() => {
                try {
                  window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
                } catch {}
                setIsLoggedIn(false);
                setIsMobileMode(detectSmartphoneBrowser());
                setMobileInitialTab(undefined);
                setLoginNameInput('');
                setLoginIdInput('');
                setLoginErrorMessage('');
                demoSetItem('latisha_is_logged_in', 'false');
              }}
              staffName={userName}
              opnameRecords={opnameRecords}
              stockMutations={stockMutations}
              staffList={effectiveStaffList}
              schedules={schedules}
              currentStaffId={currentStaff?.id}
              currentBranch={currentBranch}
              onAuditLog={addAuditLog}
              initialTab={mobileInitialTab}
              initialOpnameStatusFilter={mobilePriorityFilterTrigger > 0 ? 'PRIORITY_NEGATIVE' : 'ALL'}
              priorityFilterTrigger={mobilePriorityFilterTrigger}
              isDemoSandbox={isDemoActive}
            />
          ) : !attendanceGate.canAccessDesktop ? (
            <AttendanceAccessGateView
              gate={attendanceGate}
              staff={currentStaff || null}
              userName={userName}
              activeRole={activeRole}
              currentBranch={currentBranch}
              schedules={schedules}
              onAttendanceRecordsUpdated={(records) => setGlobalAttendanceRecords(records)}
              onOpenMobileCekStok={() => {
                setMobileInitialTab('cekstok');
                setIsMobileMode(true);
              }}
              onOpenMobileAbsensi={() => {
                setMobileInitialTab('absensi');
                setIsMobileMode(true);
              }}
              onLogout={() => {
                try {
                  window.sessionStorage.removeItem(MOBILE_DESKTOP_OVERRIDE_SESSION_KEY);
                } catch {}
                setIsLoggedIn(false);
                setIsMobileMode(false);
                setMobileInitialTab(undefined);
                setLoginNameInput('');
                setLoginIdInput('');
                setLoginErrorMessage('');
                demoSetItem('latisha_is_logged_in', 'false');
              }}
              onAuditLog={addAuditLog}
            />
          ) : !hasTabPermission(allowedPermissions, activeTab) ? (
            <div className="max-w-lg mx-auto mt-12 p-8 bg-white rounded-3xl border border-rose-200 shadow-lg text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center">
                <Lock className="w-7 h-7" />
              </div>
              <h3 className="text-base font-black text-slate-900 uppercase">
                Modul Tidak Diizinkan untuk Peran Ini
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Akun pegawai <strong>{userName}</strong> dengan peran aktif{' '}
                <strong className="text-violet-700">{activeRole}</strong> tidak memiliki hak akses
                ke modul ini. Silakan pilih menu yang tersedia pada navigasi samping atau hubungi{' '}
                <strong>APJ / Owner</strong>.
              </p>
              <button
                type="button"
                onClick={() => handleNavigateTab(resolveFirstAccessibleTab(allowedPermissions))}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-extrabold cursor-pointer transition"
              >
                Kembali ke Beranda Akses
              </button>
            </div>
          ) : (
            <>
              {/* Desktop Dashboard */}
              {activeTab === 'dashboard' && (
                <DashboardView
                  transactions={transactions}
                  medicines={medicines}
                  queue={queue}
                  prescriptions={prescriptions}
                  currentBranch={currentBranch}
                  disposalRecords={disposalRecords}
                  stockMutations={stockMutations}
                  onNavigateTab={handleNavigateTab}
                />
              )}

              {/* Module 1: Front Office & Antrean */}
              {activeTab === 'fo-antrean' && (
                <LiveMonitorView
                  queue={queue}
                  onUpdateQueueStatus={handleUpdateQueueStatus}
                  onCallNext={handleCallNext}
                  clinicName={currentBranch.name}
                  doctorName={
                    queue.find((q) => q.status === 'Diperiksa')?.doctorName ||
                    queue.find((q) => q.status === 'Menunggu')?.doctorName ||
                    currentDoctor.name
                  }
                />
              )}

              {activeTab === 'fo-pasien' && (
                <PatientMasterView
                  patients={patients}
                  rmeRecords={rmeRecords}
                  labRecords={labRecords}
                  queue={queue}
                  isDemoSandbox={isDemoActive}
                  onAddPatient={async (p) => {
                    setPatients((prev) => {
                      if (prev.some((item) => isSamePatientRecord(item, p))) {
                        return deduplicatePatients(prev.map((item) => (isSamePatientRecord(item, p) ? p : item)));
                      }
                      return deduplicatePatients([p, ...prev]);
                    });
                    addAuditLog('Master Pasien', `Registrasi pasien baru ${p.name} (${p.id})`);
                    if (isDemoActive || isDemoMode()) return { success: true };
                    // Outbound sync to Supabase
                    const syncRes = await syncPatientToSupabase(p).catch((err) => {
                      console.warn('Supabase outbound sync error:', err);
                      return { success: false, error: err?.message || String(err) };
                    });
                    if (syncRes.success) {
                      enqueuePatientSatuSehatBackground(p, (patId, ihs) => {
                        setPatients((prev) =>
                          prev.map((item) =>
                            item.dbId === patId || item.id === patId
                              ? {
                                  ...item,
                                  ihsNumber: ihs,
                                  syncSatusehat: 'sent',
                                  satusehatSyncedAt: new Date().toISOString()
                                }
                              : item
                          )
                        );
                      });
                    }
                    return syncRes;
                  }}
                  onUpdatePatient={async (p) => {
                    setPatients((prev) => {
                      const matched = prev.some((item) => isSamePatientRecord(item, p));
                      const next = matched
                        ? prev.map((item) => (isSamePatientRecord(item, p) ? p : item))
                        : [p, ...prev];
                      return deduplicatePatients(next);
                    });
                    addAuditLog('Master Pasien', `Update data pasien ${p.name} (${p.id})`);
                    if (isDemoActive || isDemoMode()) return { success: true };
                    // Outbound strict in-place update to Supabase
                    const updateRes = await updatePatientInSupabase(p).catch((err) => {
                      console.warn('Supabase outbound update error:', err);
                      return { success: false, error: err?.message || String(err) };
                    });
                    if (updateRes.success) {
                      enqueuePatientSatuSehatBackground(p, (patId, ihs) => {
                        setPatients((prev) =>
                          prev.map((item) =>
                            item.dbId === patId || item.id === patId
                              ? {
                                  ...item,
                                  ihsNumber: ihs,
                                  syncSatusehat: 'sent',
                                  satusehatSyncedAt: new Date().toISOString()
                                }
                              : item
                          )
                        );
                      });
                    }
                    return updateRes;
                  }}
                  onDeletePatient={async (id) => {
                    const cleanId = String(id || '').trim();
                    const matched = patients.find(
                      (p) => p.id === cleanId || p.dbId === cleanId || p.noRm === cleanId
                    );
                    const idsToTombstone = Array.from(
                      new Set(
                        [cleanId, matched?.id, matched?.dbId, matched?.noRm]
                          .map((v) => String(v || '').trim())
                          .filter(Boolean)
                      )
                    );
                    markIdsDeleted('patients', idsToTombstone);
                    setPatients((prev) =>
                      prev.filter((p) => p.id !== cleanId && p.dbId !== cleanId && p.noRm !== cleanId)
                    );
                    addAuditLog('Master Pasien', `Hapus data pasien ${cleanId}`);
                    if (isDemoActive || isDemoMode()) {
                      confirmCloudDeletes('patients', idsToTombstone);
                      return { success: true };
                    }
                    const delRes = await deletePatientFromSupabase(cleanId).catch((err) => {
                      console.warn('Supabase outbound delete error:', err);
                      return { success: false, error: err?.message || String(err) };
                    });
                    if (delRes.success) {
                      confirmCloudDeletes('patients', idsToTombstone);
                    }
                    return delRes;
                  }}
                  onReloadFromSupabase={async () => {
                    const deletedPatientSet = getDeletedIdsSet('patients');
                    const res = await fetchPatientsFromSupabase();
                    if (res.data && res.data.length > 0) {
                      const remoteClean = res.data.filter(
                        (p) =>
                          ![p.id, p.dbId, p.noRm].some(
                            (k) => k && deletedPatientSet.has(String(k).trim())
                          )
                      );
                      setPatients((prev) =>
                        mergePatientLists(
                          prev.filter(
                            (p) =>
                              ![p.id, p.dbId, p.noRm].some(
                                (k) => k && deletedPatientSet.has(String(k).trim())
                              )
                          ),
                          remoteClean
                        )
                      );
                      return { success: true, count: remoteClean.length };
                    }
                    return { success: false, error: res.error || 'Tidak ada data di Supabase' };
                  }}
                />
              )}

              {activeTab === 'fo-checkin' && (
                <CheckinView
                  patients={patients}
                  doctors={effectiveDoctors}
                  staffList={effectiveStaffList}
                  queue={queue}
                  onAddToQueue={(q) => {
                    const enrichedQueue: PatientQueue = {
                      ...q,
                      checkinDate:
                        q.checkinDate ||
                        (() => {
                          const d = new Date();
                          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                        })(),
                      checkedInAtIso: q.checkedInAtIso || new Date().toISOString()
                    };
                    setQueue((prev) => [...prev, enrichedQueue]);
                    addAuditLog('Check-in', `Pasien ${q.name} check-in dengan nomor antrean ${q.nomor}`);
                  }}
                  onNavigateToMonitor={() => handleNavigateTab('fo-antrean')}
                  onRegisterNewPatient={(newPat) => {
                    setPatients((prev) => {
                      if (!prev.some((p) => isSamePatientRecord(p, newPat))) {
                        return deduplicatePatients([newPat, ...prev]);
                      }
                      return deduplicatePatients(prev);
                    });
                  }}
                />
              )}

              {activeTab === 'fo-online' && (
                <OnlineRegistrationView
                  registrations={onlineRegistrations}
                  schedules={schedules}
                  onAddRegistration={(reg) => {
                    setOnlineRegistrations((prev) => [reg, ...prev]);
                    addAuditLog('Online Booking', `Pendaftaran online baru ${reg.name} (${reg.bookingCode})`);
                    saveOnlineRegistrationToServer(reg).catch((err) => console.warn('Internal server reg add error:', err));
                  }}
                  onUpdateStatus={(id, status) => {
                    setOnlineRegistrations((prev) => {
                      const updated = prev.map((r) => (r.id === id ? { ...r, status } : r));
                      const target = updated.find((r) => r.id === id);
                      if (target) {
                        saveOnlineRegistrationToServer(target).catch((err) => console.warn('Internal server reg status update error:', err));
                      }
                      return updated;
                    });
                    addAuditLog('Online Booking', `Status pendaftaran #${id} diperbarui menjadi ${status}`);
                  }}
                  onReloadFromSupabase={async () => {
                    const res = await fetchOnlineRegistrationsFromServer();
                    if (res.data) {
                      setOnlineRegistrations((prev) => {
                        const map = new Map<string, OnlineRegistration>();
                        prev.forEach((r) => map.set(r.id, r));
                        res.data!.forEach((r) => map.set(r.id, r));
                        return Array.from(map.values());
                      });
                      return { success: true, count: res.data.length };
                    }
                    return { success: false, error: res.error || 'Gagal memuat pendaftaran online dari server internal' };
                  }}
                  onAcceptToQueue={handleAcceptOnlineRegistrationToQueue}
                  doctors={effectiveDoctors}
                  patients={patients}
                />
              )}

              {/* Module 2: Pelayanan Dokter & RME */}
              {activeTab === 'rme-pemeriksaan' && (
                <DoctorSOAPView
                  queue={queue}
                  patients={patients}
                  medicines={medicines}
                  activeDoctor={currentDoctor}
                  doctors={effectiveDoctors}
                  icd10List={icd10List}
                  onSaveRME={handleSaveRME}
                  onFinishQueue={handleFinishDoctorQueue}
                  onUpdateQueuePatient={handleUpdateQueuePatient}
                  staffList={effectiveStaffList}
                  feeConfig={feeConfig}
                  labRecords={labRecords}
                  onAddIcd10={(newItem) => {
                    setIcd10List((prev) => {
                      if (!prev.some((i) => i.code.toLowerCase() === newItem.code.toLowerCase())) {
                        return [...prev, newItem];
                      }
                      return prev;
                    });
                    syncICD10ToSupabase(newItem).catch((err) => console.warn('Supabase ICD10 sync error:', err));
                  }}
                  onReloadIcd10FromSupabase={async () => {
                    const res = await fetchICD10FromSupabase();
                    if (res.data && res.data.length > 0) {
                      const merged = mergeIcd10Catalog(res.data, rmeRecords);
                      setIcd10List(merged);
                      return { success: true, count: merged.length };
                    }
                    return { success: false, error: res.error || 'Gagal memuat data ICD-10 dari Supabase' };
                  }}
                />
              )}

              {activeTab === 'rme-cek-lab' && (
                <LabTestView
                  labRecords={labRecords}
                  patients={patients}
                  doctors={effectiveDoctors}
                  staffList={effectiveStaffList}
                  medicines={medicines}
                  stockMutations={stockMutations}
                  transactions={transactions}
                  onAddLabRecord={handleAddLabRecord}
                  onUpdateLabRecord={handleUpdateLabRecord}
                  onDeleteLabRecord={handleDeleteLabRecord}
                  onSyncLabFollowUpStock={executeLabFollowUpStockSync}
                  onSyncSupabase={handleSyncLabRecordsSupabase}
                  needsTableSetup={labRecordsNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                />
              )}

              {activeTab === 'rme-riwayat' && (
                <RMEHistoryView
                  rmeRecords={rmeRecords}
                  patients={patients}
                  doctors={effectiveDoctors}
                  staffList={effectiveStaffList}
                  medicines={medicines}
                  icd10List={icd10List}
                  currentBranchId={currentBranch.id}
                  feeConfig={feeConfig}
                  onToggleStaffFeeEnabled={async (enabled) => {
                    const updatedConfig = {
                      ...feeConfig,
                      rmeStaffFeeEnabled: enabled
                    };
                    await handleSaveFeeConfig(updatedConfig);
                  }}
                  onAddRecord={handleAddManualRME}
                  onUpdateRecord={handleUpdateRME}
                  onDeleteRecord={handleDeleteRME}
                  onBulkDeleteRecords={handleBulkDeleteRME}
                  onSyncRmeSupabase={handleSyncRmeSupabase}
                  onAddIcd10={(newItem) => {
                    setIcd10List((prev) => {
                      if (!prev.some((i) => i.code.toLowerCase() === newItem.code.toLowerCase())) {
                        return [...prev, newItem];
                      }
                      return prev;
                    });
                    syncICD10ToSupabase(newItem).catch((err) => console.warn('Supabase ICD10 sync error:', err));
                  }}
                  needsTableSetup={rmeNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  onSyncRmeFromSupabase={(newRecs) => {
                    const deletedSet = getDeletedIdsSet('rme_records');
                    const cleanList = newRecs.filter(
                      (r) => r?.id && !deletedSet.has(String(r.id).trim())
                    );
                    setRmeRecords(cleanList);
                    persistRmeNow(cleanList);
                  }}
                />
              )}

              {activeTab === 'rme-laporan' && (
                <RMEReportsView
                  rmeRecords={rmeRecords}
                  labRecords={labRecords}
                  morbidityReports={morbidityReports}
                  onSaveMorbidityReport={handleSaveMorbidityReport}
                  onDeleteMorbidityReport={handleDeleteMorbidityReport}
                  onSyncSupabase={handleSyncMorbiditySupabase}
                  needsTableSetup={morbidityNeedsTableSetup}
                  needsRmeTableSetup={rmeNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  currentUserName={userName}
                  currentBranchId={currentBranch.id}
                />
              )}

              {activeTab === 'rme-jadwal' && (
                <DutyScheduleView
                  schedules={schedules}
                  staffList={effectiveStaffList}
                  onAddSchedule={handleAddSchedule}
                  onUpdateSchedule={handleUpdateSchedule}
                  onDeleteSchedule={handleDeleteSchedule}
                  onResetDefault={handleResetSchedules}
                  onSyncSupabase={handleSyncSchedulesSupabase}
                  needsTableSetup={schedulesNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  currentUserName={userName}
                  currentStaffId={currentStaff?.id}
                  currentBranchId={currentBranch.id}
                  onAuditLog={addAuditLog}
                />
              )}

              {activeTab === 'pos-kasir' && (
                <POSCashierView
                  medicines={medicines}
                  suppliers={suppliers}
                  patients={patients}
                  doctors={effectiveDoctors}
                  mitraList={mitraList}
                  staffList={effectiveStaffList}
                  schedules={schedules}
                  transactions={transactions}
                  onSaveTransaction={handleSaveTransaction}
                  onAddMedicine={handleAddMasterMedicine}
                  activePrescription={activePrescriptionForPOS}
                  onClearActivePrescription={() => setActivePrescriptionForPOS(null)}
                  currentCashierName={userName}
                  activeRole={activeRole}
                  branchId={currentBranch.id}
                  feeConfig={feeConfig}
                  labRecords={labRecords}
                  stockMutations={stockMutations}
                  cashierShifts={cashierShifts}
                  onOpenShift={handleOpenCashierShift}
                  onCloseShift={handleCloseCashierShift}
                  onApproveRejectShift={handleApproveRejectCashierShift}
                  onDeleteShift={handleDeleteCashierShift}
                  onClearShiftHistory={handleClearCashierShiftHistory}
                  onSyncShiftsSupabase={handleSyncCashierShiftsSupabase}
                  shiftsNeedsTableSetup={cashierShiftsNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  salesDiscounts={salesDiscounts}
                  prescriptions={prescriptions}
                  onSelectPrescriptionFromQueue={handleSelectPrescriptionForPOS}
                  onUpdatePrescriptionInQueue={handleUpdatePrescriptionInPosQueue}
                  onDeletePrescriptionFromQueue={handleDeletePrescriptionFromPosQueue}
                  onSyncPrescriptionsSupabase={handleSyncPrescriptionsSupabase}
                  onSyncLabRecordsSupabase={handleSyncLabRecordsSupabase}
                />
              )}

              {activeTab === 'pos-resep' && (
                <EPrescriptionQueueView
                  prescriptions={prescriptions}
                  rmeRecords={rmeRecords}
                  patients={patients}
                  medicines={medicines}
                  branchId={currentBranch.id}
                  feeConfig={feeConfig}
                  onApproveToPOS={handleApprovePrescriptionToPOS}
                  onGoToPOSCashier={() => handleNavigateTab('pos-kasir')}
                  onRejectPrescription={handleRejectPrescription}
                  onSaveExternalPrescription={(newExternalRx) => {
                    setPrescriptions((prev) => {
                      const next = [newExternalRx, ...prev.filter((p) => p.id !== newExternalRx.id)];
                      persistPrescriptionsNow(next);
                      return next;
                    });
                    if (!isDemoActive && !isDemoMode()) {
                      markIdsPendingSync('prescriptions', [newExternalRx.id]);
                      syncPrescriptionToSupabase(newExternalRx)
                        .then((res) => {
                          if (res.success) confirmCloudSync('prescriptions', [newExternalRx.id]);
                        })
                        .catch((err) =>
                          console.warn('Supabase external prescription sync error:', err)
                        );
                    }
                    addAuditLog(
                      'Skrining Resep Luar',
                      `Simpan Resep Dokter Luar #${newExternalRx.id} — Pasien: ${newExternalRx.patientName}, Dokter: ${newExternalRx.doctorName} (${newExternalRx.items.length} item obat)`
                    );
                  }}
                  onSyncPrescriptionsFromSupabase={(list) => {
                    const deletedSet = getDeletedIdsSet('prescriptions');
                    const cleanList = list.filter(
                      (p) => p?.id && !deletedSet.has(String(p.id).trim())
                    );
                    setPrescriptions(cleanList);
                    persistPrescriptionsNow(cleanList);
                    addAuditLog(
                      'Skrining Resep',
                      `Sinkronisasi 2-arah Riwayat Skrining Resep dengan Supabase (${cleanList.length} data).`
                    );
                  }}
                  onSyncPrescriptionsSupabase={handleSyncPrescriptionsSupabase}
                  onDeletePrescriptionHistory={handleDeletePrescriptionHistory}
                />
              )}

              {(activeTab === 'pos-riwayat' || activeTab === 'pos-mitra-orders') && (
                <SalesHistoryView
                  transactions={transactions}
                  onUpdateTransaction={handleUpdateTransaction}
                  onCorrectTransactionItems={handleCorrectSalesTransactionItems}
                  onChangeTransactionDate={handleChangeTransactionDate}
                  onAddTransaction={handleAddSalesInvoice}
                  onSaveDraftInvoice={handleSaveDraftSalesInvoice}
                  onDeleteDraftInvoice={handleDeleteDraftSalesInvoice}
                  medicines={medicines}
                  onRestockFromCancelOrReturn={handleRestockFromCancelOrReturn}
                  currentBranch={currentBranch}
                  branches={branches}
                  staffList={staffList}
                  userName={userName}
                  mitraList={mitraList}
                  patients={patients}
                  rmeRecords={rmeRecords}
                  prescriptions={prescriptions}
                  activeRole={activeRole}
                  onDeleteTransactions={handleDeleteTransactions}
                  onSyncSupabase={handleSyncTransactionsSupabase}
                  needsTableSetup={transactionsNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  inspectTransactionId={inspectTransactionId}
                  onClearInspectTransaction={handleClearInspectTransaction}
                  initialSubTab={
                    activeTab === 'pos-mitra-orders' ? 'pesanan-penjualan' : 'riwayat'
                  }
                  pendingPesananCount={pendingMitraOrdersCount}
                  pesananPenjualanNode={
                    <MitraOrdersView
                      orders={mitraOrders}
                      medicines={medicines}
                      mitraList={mitraList}
                      patients={patients}
                      currentBranchId={currentBranch.id}
                      userName={userName}
                      onSaveManualPO={handleSaveManualCustomerPO}
                      onUpdateStatus={handleUpdateMitraOrderStatus}
                      onValidatePayment={handleValidateMitraOrderPayment}
                      onConvertToPOS={handleConvertMitraOrderToPOS}
                      onDeleteOrder={handleDeleteMitraOrder}
                      onOpenPublicPortal={() => setShowMitraPortal(true)}
                      onNavigateToSalesHistory={(trxId) => {
                        if (trxId) {
                          setInspectTransactionId(trxId);
                        }
                        handleNavigateTab('pos-riwayat');
                      }}
                      onRefreshSupabase={async () => {
                        if (!isDemoActive && !isDemoMode()) {
                          const pendingDeletes = getPendingDeleteIds('mitra_orders');
                          for (const delId of pendingDeletes) {
                            const dRes = await deletePortalOrderFromServer(delId).catch(() => ({
                              success: false
                            }));
                            if (dRes.success) confirmCloudDeletes('mitra_orders', [delId]);
                          }
                          const pendingPushIds = getPendingSyncIdsSet('mitra_orders');
                          const pendingLocalOrders = mitraOrdersRef.current.filter(
                            (o) => o.id && pendingPushIds.has(o.id)
                          );
                          if (pendingLocalOrders.length > 0) {
                            await Promise.all(
                              pendingLocalOrders.map((ord) =>
                                savePortalOrderToServer(ord)
                                  .then((sRes) => {
                                    if (sRes.success && sRes.cloudSynced !== false) confirmCloudSync('mitra_orders', [ord.id]);
                                  })
                                  .catch(() => {})
                              )
                            );
                          }
                        }
                        const res = await fetchPortalOrdersFromServer();
                        if (res.data) {
                          const deletedSet = getDeletedIdsSet('mitra_orders');
                          const pendingSyncSet = getPendingSyncIdsSet('mitra_orders');
                          const stubbornIds = res.data
                            .filter((o) => o.id && deletedSet.has(o.id))
                            .map((o) => o.id);
                          if (stubbornIds.length > 0 && !isDemoActive && !isDemoMode()) {
                            await Promise.all(
                              stubbornIds.map((sid) =>
                                deletePortalOrderFromServer(sid)
                                  .then((dRes) => {
                                    if (dRes.success) confirmCloudDeletes('mitra_orders', [sid]);
                                  })
                                  .catch(() => {})
                              )
                            );
                          }
                          const remoteClean = res.data.filter((o) => o.id && !deletedSet.has(o.id));
                          const localClean = mitraOrdersRef.current.filter(
                            (o) => o.id && !deletedSet.has(o.id)
                          );
                          const localPending = localClean.filter((o) => pendingSyncSet.has(o.id));
                          const merged = mergeMitraOrdersMonotonic(
                            mergeMitraOrdersMonotonic(localClean, remoteClean),
                            localPending
                          );
                          const trxRecon = reconcileMitraOrdersWithTransactions(
                            merged,
                            transactionsRef.current
                          );
                          const authoritative = trxRecon.nextOrders;
                          if (
                            trxRecon.reconciledOrders.length > 0 &&
                            !isDemoActive &&
                            !isDemoMode()
                          ) {
                            markIdsPendingSync(
                              'mitra_orders',
                              trxRecon.reconciledOrders.map((o) => o.id)
                            );
                            await Promise.all(
                              trxRecon.reconciledOrders.map((repaired) =>
                                savePortalOrderToServer(repaired)
                                  .then((sRes) => {
                                    if (sRes.success && sRes.cloudSynced !== false) {
                                      confirmCloudSync('mitra_orders', [repaired.id]);
                                    }
                                  })
                                  .catch(() => {})
                              )
                            );
                          }
                          setMitraOrders(authoritative);
                          persistMitraOrdersNow(authoritative);
                          return { success: true, count: authoritative.length };
                        }
                        return {
                          success: false,
                          error: res.error || 'Gagal memuat pesanan dari server internal'
                        };
                      }}
                    />
                  }
                />
              )}

              {/* Module 4: Inventaris & Logistik Pusat */}
              {activeTab === 'inv-master' && (
                <InventoryView
                  medicines={medicines}
                  suppliers={suppliers}
                  mitraList={mitraList}
                  opnameRecords={opnameRecords}
                  stockMutations={stockMutations}
                  purchaseOrders={purchaseOrders}
                  activeRole={activeRole}
                  onSyncSupabase={handleSyncMedicinesSupabase}
                  needsTableSetup={medicinesNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  onAddMedicine={async (m, options) => {
                    void options;
                    const prevMed = medicinesRef.current.find((item) => item.id === m.id);
                    const normalizedPreview = normalizeUniqueMedicines([m, ...medicinesRef.current]);
                    const finalMed = normalizedPreview.items.find((item) => item.id === m.id) || normalizedPreview.items[0] || m;
                    medicinesRef.current = normalizedPreview.items;
                    setMedicines(normalizedPreview.items);
                    if (prevMed && hasMedicinePricingChanged(prevMed, finalMed)) {
                      syncPendingMitraOrdersRef.current?.(
                        [finalMed],
                        new Set([finalMed.id]),
                        'Master Data Obat'
                      );
                    }
                    const res = await syncMedicineWithTracking(finalMed).catch((err) => {
                      console.warn('Supabase medicine add error:', err);
                      return { success: false, error: err?.message || String(err) };
                    });
                    addAuditLog('Master Obat', `Tambah obat baru ${finalMed.name} (${finalMed.id})`);
                    return res;
                  }}
                  onUpdateMedicine={async (m, options) => {
                    const prevMed = medicinesRef.current.find((item) => item.id === m.id);
                    const priceChanged = hasMedicinePricingChanged(prevMed, m);
                    const preserveLiveStock = options?.preserveLiveStock !== false;
                    const preserveLiveBatches = Boolean(options?.preserveLiveBatches);

                    // Pastikan edit Master Obat tidak pernah merusak Stok Saat Ini, batch live (jika batch tidak diubah),
                    // maupun rekap Stok Awal (hasil opname STOK_AWAL)
                    const mergedMed: Medicine = {
                      ...m,
                      ...(prevMed && preserveLiveStock ? { stock: prevMed.stock } : {}),
                      ...(prevMed && preserveLiveBatches
                        ? {
                            batchNo: prevMed.batchNo,
                            expDate: prevMed.expDate,
                            batches: prevMed.batches
                          }
                        : {}),
                      initialStock: prevMed?.initialStock ?? m.initialStock,
                      initialStockUpdatedAt: prevMed?.initialStockUpdatedAt ?? m.initialStockUpdatedAt,
                      initialStockUpdatedBy: prevMed?.initialStockUpdatedBy ?? m.initialStockUpdatedBy,
                      initialStockRefNo: prevMed?.initialStockRefNo ?? m.initialStockRefNo,
                      initialStockBatches: prevMed?.initialStockBatches ?? m.initialStockBatches
                    };

                    const nextMedsList = medicinesRef.current.some((item) => item.id === mergedMed.id)
                      ? medicinesRef.current.map((item) => (item.id === mergedMed.id ? mergedMed : item))
                      : [mergedMed, ...medicinesRef.current];
                    medicinesRef.current = nextMedsList;
                    setMedicines(nextMedsList);

                    let syncedPendingOrdersCount = 0;
                    if (priceChanged) {
                      syncedPendingOrdersCount =
                        syncPendingMitraOrdersRef.current?.(
                          [mergedMed],
                          new Set([mergedMed.id]),
                          `Update Harga Master Obat (${mergedMed.name})`
                        ) || 0;
                    }

                    // Otomatis hitung ulang HPP & profit transaksi terdampak jika rasio konversi / HPP / satuan diperbarui
                    let reconciledTransactionsCount = 0;
                    const ratioOrHppChanged =
                      !prevMed ||
                      Math.max(1, Number(prevMed.rasioKonversi) || 1) !==
                        Math.max(1, Number(mergedMed.rasioKonversi) || 1) ||
                      Math.round(Number(prevMed.hpp) || 0) !==
                        Math.round(Number(mergedMed.hpp) || 0) ||
                      Math.round(Number(prevMed.hnaBesar) || 0) !==
                        Math.round(Number(mergedMed.hnaBesar) || 0) ||
                      String(prevMed.satuanBesar || '').trim().toLowerCase() !==
                        String(mergedMed.satuanBesar || '').trim().toLowerCase() ||
                      String(prevMed.satuanKecil || '').trim().toLowerCase() !==
                        String(mergedMed.satuanKecil || '').trim().toLowerCase();

                    if (ratioOrHppChanged || Math.max(1, Number(mergedMed.rasioKonversi) || 1) > 1) {
                      const { changedTransactions, reconciledList } =
                        reconcileTransactionsWithMedicinesHppGuard(
                          transactionsRef.current,
                          nextMedsList
                        );
                      if (changedTransactions.length > 0) {
                        reconciledTransactionsCount = changedTransactions.length;
                        persistTransactionsNow(reconciledList);
                        setTransactions(reconciledList);
                        if (!isDemoMode()) {
                          Promise.all(
                            changedTransactions.map((trx) =>
                              syncTransactionToSupabase(trx).catch((err) => {
                                console.warn('Auto-reconcile transaction sync error:', trx.id, err);
                              })
                            )
                          ).catch(() => {});
                        }
                        addAuditLog(
                          'Master Obat',
                          `Rekonsiliasi otomatis HPP & profit pada ${changedTransactions.length} transaksi terkait ${mergedMed.name}`
                        );
                      }
                    }

                    saveLocalMedicineConsignmentMeta(mergedMed.id, {
                      ownershipType: mergedMed.ownershipType || 'MILIK_SENDIRI',
                      consignorId: mergedMed.consignorId,
                      consignorName: mergedMed.consignorName,
                      consignorType: mergedMed.consignorType,
                      consignmentCostPerUnit: mergedMed.consignmentCostPerUnit,
                      consignmentCommissionPercent: mergedMed.consignmentCommissionPercent
                    });
                    const res = await updateMedicineWithTracking(mergedMed, {
                      preserveLiveStock,
                      preserveLiveBatches
                    }).catch((err) => {
                      console.warn('Supabase medicine update error:', err);
                      return { success: false, error: err?.message || String(err) };
                    });
                    addAuditLog('Master Obat', `Update master obat ${mergedMed.name} (${mergedMed.id})`);
                    return { ...res, syncedPendingOrdersCount, reconciledTransactionsCount };
                  }}
                  onDeleteMedicine={(id) => {
                    setMedicines((prev) => prev.filter((m) => m.id !== id));
                    deleteMedicineWithTracking(id).catch((err) =>
                      console.warn('Supabase medicine delete error:', err)
                    );
                    addAuditLog('Master Obat', `Hapus obat ID: ${id}`);
                  }}
                  onClearMedicines={() => {
                    const existingIds = medicinesRef.current.map((m) => m.id).filter(Boolean);
                    setMedicines([]);
                    demoRemoveItem('latisha_medicines');
                    if (!isDemoActive && !isDemoMode()) {
                      clearPendingMedicineOps();
                      try {
                        demoSetItem(MEDICINES_CLOUD_SYNCED_KEY, 'true');
                      } catch {}
                      clearMedicinesFromSupabase()
                        .then((res) => {
                          if (res.needsTableSetup) {
                            setMedicinesNeedsTableSetup(true);
                          } else if (!res.success && existingIds.length > 0) {
                            existingIds.forEach((id) => enqueueMedicineDelete(id));
                          }
                        })
                        .catch(() => {
                          existingIds.forEach((id) => enqueueMedicineDelete(id));
                        });
                    }
                    addAuditLog('Master Obat', 'Bersihkan seluruh data master obat & harga bertingkat');
                  }}
                />
              )}

              {activeTab === 'inv-kelola-produk' && (
                <ProductManagementView
                  medicines={medicines}
                  suppliers={suppliers}
                  staffList={effectiveStaffList}
                  purchaseInvoices={purchaseInvoices}
                  disposalHistory={disposalRecords}
                  stockMutations={stockMutations}
                  currentBranch={currentBranch}
                  userName={userName}
                  onProcessDisposal={handleProcessExpiryDisposal}
                  onProcessReturn={handleProcessExpiryReturn}
                  onUpdateDisposalRecord={handleUpdateDisposalRecord}
                  onDeleteDisposalRecord={handleDeleteDisposalRecord}
                  onSyncMedicinesSupabase={handleSyncMedicinesSupabase}
                  onSyncKelolaProdukSupabase={handleSyncKelolaProdukSupabase}
                  needsDisposalTableSetup={disposalRecordsNeedsTableSetup}
                  needsReturnTableSetup={purchaseReturnsNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  onNavigateTab={handleNavigateTab}
                />
              )}

              {activeTab === 'inv-kartu-stok' && (
                <StockCardView
                  medicines={medicines}
                  stockMutations={stockMutations}
                  transactions={transactions}
                  purchaseInvoices={purchaseInvoices}
                  opnameRecords={opnameRecords}
                  activeRole={activeRole}
                  onAddManualMutation={handleAddManualStockMutation}
                  onDeleteMutations={handleDeleteStockMutations}
                  onSyncSupabase={handleSyncStockMutationsSupabase}
                  needsTableSetup={stockMutationsNeedsTableSetup}
                  needsBatchColumnMigration={stockMutationsNeedsBatchMigration}
                  isDemoSandbox={isDemoActive}
                />
              )}

              {activeTab === 'inv-stok-opname' && (
                <StockOpnameView
                  medicines={medicines}
                  transactions={transactions}
                  currentBranch={currentBranch}
                  userName={userName}
                  staffList={effectiveStaffList}
                  canVerifyOpname={canVerifyStockOpname}
                  rolePermissions={rolePermissions}
                  onToggleStaffVerifyOpnamePermission={handleToggleStaffVerifyOpnamePermission}
                  onApplyStockOpname={handleApplyStockOpname}
                  onApprovePendingOpname={handleApprovePendingOpname}
                  onRejectPendingOpname={handleRejectPendingOpname}
                  opnameRecords={opnameRecords}
                  stockMutations={stockMutations}
                  onDeleteOpnameRecord={handleDeleteOpnameRecord}
                  onSyncSupabase={handleSyncOpnameRecordsSupabase}
                  needsTableSetup={opnameRecordsNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  initialStatusFilter={opnameInitialStatusFilter}
                  priorityFilterTrigger={opnamePriorityFilterTrigger}
                />
              )}

              {activeTab === 'inv-pembelian' && (
                <PurchaseInvoiceView
                  invoices={purchaseInvoices}
                  medicines={medicines}
                  suppliers={suppliers}
                  mitraList={mitraList}
                  purchaseOrders={purchaseOrders}
                  staffList={effectiveStaffList}
                  userName={userName}
                  activeRole={activeRole}
                  currentBranch={currentBranch}
                  isDemoSandbox={isDemoActive}
                  onAddMedicine={handleAddMasterMedicine}
                  onSyncSupabase={handleSyncReceivingSupabase}
                  onSavePurchaseOrder={handleSavePurchaseOrder}
                  onAddInvoice={handleAddPurchaseInvoice}
                  onUpdateInvoice={handleUpdatePurchaseInvoice}
                  onDeleteInvoice={handleDeletePurchaseInvoice}
                  onProcessReturn={handleProcessReturn}
                  onUpdateInvoiceStatus={(id, status) => {
                    purchaseInvoicesMutationEpochRef.current += 1;
                    const existing = purchaseInvoicesRef.current.find((i) => i.id === id);
                    if (!existing) return;
                    const updatedInvoice: PurchaseInvoice = { ...existing, status };
                    const nextInvoices = purchaseInvoicesRef.current.map((i) =>
                      i.id === id ? updatedInvoice : i
                    );
                    setPurchaseInvoices(nextInvoices);
                    persistPurchaseInvoicesNow(nextInvoices);
                    if (!isDemoActive && !isDemoMode() && !isDemoPurchaseInvoiceId(id)) {
                      markIdsPendingSync('purchase_invoices', [id]);
                      syncPurchaseInvoiceToSupabase(updatedInvoice)
                        .then((res) => {
                          if (res.success) confirmCloudSync('purchase_invoices', [id]);
                        })
                        .catch((err) => console.warn('Supabase invoice status sync error:', err));
                    }
                    addAuditLog('Faktur PBF', `Status faktur #${existing.invoiceNo || id} diubah menjadi ${status}`);
                  }}
                />
              )}

              {activeTab === 'inv-retur-riwayat' && (
                <PurchaseReturnHistoryView
                  returns={purchaseReturns}
                  invoices={purchaseInvoices}
                  userName={userName}
                  staffList={effectiveStaffList}
                  activeRole={activeRole}
                  onDeleteReturn={handleDeletePurchaseReturn}
                  onProcessReturn={handleProcessReturn}
                  onUpdateReturn={handleUpdatePurchaseReturn}
                />
              )}

              {activeTab === 'inv-defecta' && (
                <DefectaView
                  medicines={medicines}
                  suppliers={suppliers}
                  purchaseOrders={purchaseOrders}
                  transactions={transactions}
                  stockMutations={stockMutations}
                  purchaseInvoices={purchaseInvoices}
                  currentBranch={currentBranch}
                  userName={userName}
                  activeRole={activeRole}
                  onSavePurchaseOrder={handleSavePurchaseOrder}
                  onDeletePurchaseOrder={handleDeletePurchaseOrder}
                  onSyncSupabase={handleSyncDefectaAllSupabase}
                  needsTableSetup={purchaseOrdersNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                />
              )}

              {activeTab === 'inv-konsinyasi' && (
                <ConsignmentView
                  medicines={medicines}
                  suppliers={suppliers}
                  mitraList={mitraList}
                  staffList={effectiveStaffList}
                  stockMutations={stockMutations}
                  receipts={consignmentReceipts}
                  salesLedger={consignmentSalesLedger}
                  settlements={consignmentSettlements}
                  returns={consignmentReturns}
                  activeRole={activeRole}
                  activeStaffName={userName}
                  branchId={currentBranch.id}
                  isDemoSandbox={isDemoActive}
                  needsTableSetup={consignmentNeedsTableSetup}
                  onSaveReceipt={handleSaveConsignmentReceipt}
                  onSettleConsignment={handleSettleConsignment}
                  onProcessReturn={handleProcessConsignmentReturn}
                  onUpdateMedicineOwnership={handleUpdateMedicineOwnership}
                  onAddMedicine={handleAddMasterMedicine}
                  onSyncSupabase={handleSyncConsignmentSupabase}
                  onNavigateToDebt={() => setActiveTab('keuangan-hutang-piutang')}
                />
              )}

              {/* Module 5: Keuangan & Akuntansi */}
              {activeTab === 'keuangan-labarugi' && (
                <FinancialReportsView
                  transactions={transactions}
                  medicines={medicines}
                  purchaseInvoices={purchaseInvoices}
                  rmeRecords={rmeRecords}
                  doctors={effectiveDoctors}
                  staffList={effectiveStaffList}
                  opnameRecords={opnameRecords}
                  disposalRecords={disposalRecords}
                  stockMutations={stockMutations}
                  feeConfig={feeConfig}
                  schedules={schedules}
                  feeLedger={feeLedger}
                  consignmentSalesLedger={consignmentSalesLedger}
                  initialTab="laba-rugi"
                  onNavigateToPencatatan={
                    isOwnerAdminRole(activeRole) ||
                    hasTabPermission(allowedPermissions, 'keuangan-pencatatan')
                      ? () => setActiveTab('keuangan-pencatatan')
                      : undefined
                  }
                />
              )}

              {activeTab === 'keuangan-pencatatan' && (
                <AccountingRecordingView
                  transactions={transactions}
                  feeLedger={feeLedger}
                  externalEntries={accountingEntriesForNotif}
                  activeStaffName={userName}
                  branchId={currentBranch.id}
                  isOwnerAdmin={isOwnerAdminRole(activeRole)}
                  onAddAuditLog={addAuditLog}
                  canAccessBiayaLain={
                    isOwnerAdminRole(activeRole) ||
                    allowedPermissions.includes('keuangan-pencatatan') ||
                    allowedPermissions.includes('keuangan-pencatatan-biaya')
                  }
                  canAccessPendapatanNonModal={
                    isOwnerAdminRole(activeRole) ||
                    allowedPermissions.includes('keuangan-pencatatan') ||
                    allowedPermissions.includes('keuangan-pencatatan-nonmodal')
                  }
                  onNavigateToLabaRugi={
                    isOwnerAdminRole(activeRole) || allowedPermissions.includes('keuangan-labarugi')
                      ? () => setActiveTab('keuangan-labarugi')
                      : undefined
                  }
                  initialBiayaSubView={accountingInitialBiayaSubView}
                  initialBiayaSubViewTrigger={accountingInitialBiayaSubViewTrigger}
                  initialProcurementFilter={accountingInitialProcurementFilter}
                />
              )}

              {activeTab === 'keuangan-hutang-piutang' && (
                <DebtReceivableView
                  purchaseInvoices={purchaseInvoices}
                  transactions={transactions}
                  suppliers={suppliers}
                  mitraList={mitraList}
                  branches={branches}
                  currentBranch={currentBranch}
                  onUpdatePurchaseInvoices={(updated, options) => {
                    const prevMap = new Map(purchaseInvoicesRef.current.map((inv) => [inv.id, inv]));
                    setPurchaseInvoices(updated);
                    persistPurchaseInvoicesNow(updated);
                    if (!options?.skipRemoteUpload && !isDemoActive && !isDemoMode()) {
                      const changed = updated.filter((inv) => {
                        const prev = prevMap.get(inv.id);
                        return !prev || JSON.stringify(prev) !== JSON.stringify(inv);
                      });
                      const changedIds = changed
                        .map((inv) => inv.id)
                        .filter((id) => Boolean(id) && !isDemoPurchaseInvoiceId(id));
                      if (changed.length > 0 && changedIds.length > 0) {
                        markIdsPendingSync('purchase_invoices', changedIds);
                        seedPurchaseInvoicesToSupabase(changed)
                          .then((res) => {
                            if (res.success) confirmCloudSync('purchase_invoices', changedIds);
                          })
                          .catch((err) =>
                            console.warn('Supabase hutang PBF invoice update error:', err)
                          );
                      }
                    }
                  }}
                  onDeleteOpeningDebtRecord={(id) => {
                    const target = purchaseInvoicesRef.current.find((inv) => inv.id === id);
                    const next = purchaseInvoicesRef.current.filter((inv) => inv.id !== id);
                    setPurchaseInvoices(next);
                    persistPurchaseInvoicesNow(next);
                    markIdsDeleted('purchase_invoices', [id]);
                    if (!isDemoActive && !isDemoMode()) {
                      deletePurchaseInvoiceFromSupabase(id)
                        .then((res) => {
                          if (res.success) confirmCloudDeletes('purchase_invoices', [id]);
                        })
                        .catch((err) =>
                          console.warn('Supabase opening debt delete error:', err)
                        );
                    } else {
                      confirmCloudDeletes('purchase_invoices', [id]);
                    }
                    if (target) {
                      addAuditLog(
                        'Hutang & Piutang',
                        `Hapus pencatatan hutang awal distributor #${target.invoiceNo} (${target.pbfName})`
                      );
                    }
                  }}
                  onUpdateTransactions={(updated, options) => {
                    transactionsMutationEpochRef.current += 1;
                    const prevMap = new Map(transactionsRef.current.map((t) => [t.id, t]));
                    setTransactions(updated);
                    persistTransactionsNow(updated);
                    if (!options?.skipRemoteUpload && !isDemoActive && !isDemoMode()) {
                      const changed = updated.filter((t) => {
                        const prev = prevMap.get(t.id);
                        return !prev || JSON.stringify(prev) !== JSON.stringify(t);
                      });
                      if (changed.length > 0) {
                        const changedIds = changed.map((t) => t.id);
                        markIdsPendingSync('transactions', changedIds);
                        seedTransactionsToSupabase(changed)
                          .then((res) => {
                            if (res.success) confirmCloudSync('transactions', changedIds);
                          })
                          .catch((err) =>
                            console.warn('Supabase piutang transaction update error:', err)
                          );
                      }
                    }
                  }}
                  onDeleteOpeningReceivableRecord={(id) => {
                    transactionsMutationEpochRef.current += 1;
                    const target = transactionsRef.current.find((t) => t.id === id);
                    const next = transactionsRef.current.filter((t) => t.id !== id);
                    setTransactions(next);
                    persistTransactionsNow(next);
                    markIdsDeleted('transactions', [id]);
                    if (!isDemoActive && !isDemoMode()) {
                      deleteTransactionsFromSupabase([id])
                        .then((res) => {
                          if (res.success) confirmCloudDeletes('transactions', [id]);
                        })
                        .catch((err) =>
                          console.warn('Supabase opening receivable delete error:', err)
                        );
                    } else {
                      confirmCloudDeletes('transactions', [id]);
                    }
                    if (target) {
                      addAuditLog(
                        'Hutang & Piutang',
                        `Hapus pencatatan piutang awal #${target.id} (${target.customerName})`
                      );
                    }
                  }}
                  userName={userName}
                  onAddAuditLog={addAuditLog}
                  isDemoSandbox={isDemoActive}
                  consignmentSalesLedger={consignmentSalesLedger}
                  consignmentSettlements={consignmentSettlements}
                  onSettleConsignment={handleSettleConsignment}
                  onNavigateToConsignment={() => setActiveTab('inv-konsinyasi')}
                />
              )}

              {activeTab === 'keuangan-setting' && (
                <FeeSettingsView
                  feeConfig={feeConfig}
                  staffList={effectiveStaffList}
                  rolePermissions={rolePermissions}
                  onSaveFeeConfig={handleSaveFeeConfig}
                  onSyncSupabase={handleSyncFeeConfigSupabase}
                  needsTableSetup={feeConfigNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  feeLedger={feeLedger}
                  transactions={transactions}
                  onUpdateFeeLedgerStatus={handleUpdateFeeLedgerStatus}
                  onSyncFeeLedgerSupabase={handleSyncFeeLedgerSupabase}
                  ledgerNeedsTableSetup={feeLedgerNeedsTableSetup}
                  currentUserName={userName}
                  attendanceRecords={globalAttendanceRecords}
                />
              )}

              {activeTab === 'keuangan-pph' && (
                <TaxEstimationView
                  transactions={transactions}
                  staffList={effectiveStaffList}
                  branches={branches}
                  feeConfig={feeConfig}
                  schedules={schedules}
                  feeLedger={feeLedger}
                  currentBranch={currentBranch.id}
                  userName={userName}
                  isDemoSandbox={isDemoActive}
                  onUpdateStaff={(updated) => {
                    setStaffList((prev) => {
                      const next = prev.map((s) => (s.id === updated.id ? updated : s));
                      saveStaffListLocally(next, { broadcast: true });
                      return next;
                    });
                    if (!isDemoActive && !isDemoMode()) {
                      markIdsPendingSync('staff', [updated.id]);
                      syncStaffToSupabase(updated)
                        .then((res) => {
                          if (res.success) confirmCloudSync('staff', [updated.id]);
                        })
                        .catch((err) => console.warn('Supabase tax staff update error:', err));
                    }
                    addAuditLog(
                      'Estimasi PPh (WP OP)',
                      `Update profil pajak petugas ${updated.name} (PTKP ${updated.ptkpStatus || 'TK/0'})`
                    );
                  }}
                  onAddAuditLog={addAuditLog}
                />
              )}

              {/* Module 6: Sistem & Multi-Cabang */}
              {activeTab === 'sys-cabang' && (
                <BranchSyncView
                  branches={branches}
                  currentBranch={currentBranch}
                  onSelectBranch={setCurrentBranch}
                  medicines={medicines}
                  transfers={transfers}
                  onAddTransfer={handleAddTransfer}
                  onDeleteTransfer={handleDeleteTransfer}
                  onSyncAllBranches={handleSyncNow}
                  isSyncing={isSyncing}
                  onExportBackup={handleExportBackup}
                  onAddBranch={handleAddBranch}
                  onUpdateBranch={handleUpdateBranch}
                  onDeleteBranch={handleDeleteBranch}
                  staffList={effectiveStaffList}
                  userName={userName}
                  isDemoSandbox={isDemoActive}
                  needsTableSetup={multiCabangNeedsTableSetup}
                />
              )}

              {activeTab === 'sys-satusehat' && (
                <SatuSehatView
                  patients={patients}
                  isDemoSandbox={isDemoActive}
                  onPatientIhsUpdated={(patId, ihs) => {
                    setPatients((prev) =>
                      prev.map((item) =>
                        item.dbId === patId || item.id === patId
                          ? {
                              ...item,
                              ihsNumber: ihs,
                              syncSatusehat: 'sent',
                              satusehatSyncedAt: new Date().toISOString()
                            }
                          : item
                      )
                    );
                  }}
                />
              )}

              {activeTab === 'sys-audit' && (
                <AuditTrailView logs={auditLogs} />
              )}

              {activeTab === 'sys-marketing' && (
                <MarketingStrategyView
                  transactions={transactions}
                  stockMutations={stockMutations}
                  medicines={medicines}
                  patients={patients}
                  mitraList={mitraList}
                  mitraOrders={mitraOrders}
                  rmeRecords={rmeRecords}
                  salesDiscounts={salesDiscounts}
                  promoAds={promoAds}
                  purchaseOrders={purchaseOrders}
                  purchaseInvoices={purchaseInvoices}
                  branches={branches}
                  currentBranch={currentBranch}
                  suppliers={suppliers}
                  interactionRules={marketingInteractionRules}
                  marketingCampaigns={marketingCampaigns}
                  portalActivityLogs={portalActivityLogs}
                  needsTableSetup={marketingNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  userName={userName}
                  onSaveCampaign={handleSaveMarketingCampaign}
                  onDeleteCampaign={handleDeleteMarketingCampaign}
                  onSyncCampaignsSupabase={handleSyncMarketingCampaignsSupabase}
                  onRefreshAnalyticsSources={async () => {
                    await Promise.allSettled([
                      handleSyncTransactionsSupabase(),
                      handleSyncStockMutationsSupabase(),
                      handleSyncMedicinesSupabase(),
                      handleSyncPromoDiscountSupabase()
                    ]);
                  }}
                  onSaveDiscount={handleSaveDiscount}
                  onSavePromo={handleSavePromo}
                  onSavePurchaseOrder={handleSavePurchaseOrder}
                  onNavigateTab={handleNavigateTab}
                  onOpenMitraPortal={() => setShowMitraPortal(true)}
                />
              )}

              {/* Module 7: Setup */}
              {activeTab === 'setup-mitra' && (
                <SetupMitraView
                  mitraList={mitraList}
                  onAddMitra={handleAddMitra}
                  onUpdateMitra={handleUpdateMitra}
                  onDeleteMitra={handleDeleteMitra}
                  onSyncSupabase={handleSyncMitraSupabase}
                  isDemoSandbox={isDemoActive}
                  validatorName={userName}
                />
              )}

              {activeTab === 'setup-supplier' && (
                <SetupSupplierView
                  suppliers={suppliers}
                  onAddSupplier={handleAddSupplier}
                  onUpdateSupplier={handleUpdateSupplier}
                  onDeleteSupplier={handleDeleteSupplier}
                  onSyncSupabase={handleSyncSuppliersSupabase}
                  needsTableSetup={suppliersNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                />
              )}

              {activeTab === 'setup-diskon-promo' && (
                <DiscountPromoView
                  discounts={salesDiscounts}
                  promos={promoAds}
                  medicines={medicines}
                  onSaveDiscount={handleSaveDiscount}
                  onDeleteDiscount={handleDeleteDiscount}
                  onToggleDiscountActive={handleToggleDiscountActive}
                  onSavePromo={handleSavePromo}
                  onDeletePromo={handleDeletePromo}
                  onTogglePromoActive={handleTogglePromoActive}
                  onSyncSupabase={handleSyncPromoDiscountSupabase}
                  needsTableSetup={promoDiscountNeedsTableSetup}
                  isDemoSandbox={isDemoActive}
                  onOpenPortalPreview={() => setShowMitraPortal(true)}
                />
              )}

              {activeTab === 'setup-metode-pembayaran' && (
                <SetupPaymentMethodsView
                  isDemoSandbox={isDemoActive}
                  onAuditLog={addAuditLog}
                />
              )}

              {activeTab === 'setup-database' && (
                <DatabaseBackupView
                  onDatabaseRestored={() => window.location.reload()}
                  currentUserName={userName}
                  onAuditLog={addAuditLog}
                  liveCounts={{
                    medicines: medicines.length,
                    patients: patients.length,
                    transactions: transactions.length,
                    purchaseInvoices: purchaseInvoices.length,
                    rmeRecords: rmeRecords.length,
                    queue: queue.length
                  }}
                />
              )}
            </>
          )}
          </Suspense>
          </div>
        </main>
      </div>

      {/* Pharmacy & APJ Settings Modal (Accessible via Header Settings Icon - APJ / Owner Only) */}
      {isSettingsModalOpen && (
        <Suspense fallback={null}>
          <PharmacySettingsModal
            isOpen={isSettingsModalOpen}
        initialTab={settingsInitialTab}
        onClose={() => setIsSettingsModalOpen(false)}
        activeRole={activeRole}
        userName={userName}
        activeStaffId={currentStaff?.id}
        staffList={staffList}
        branches={branches}
        rolePermissions={rolePermissions}
        onUpdateRolePermissions={(updated, changedMeta) => {
          const normalizedMap = saveRolePermissionsLocally(updated);
          setRolePermissions(normalizedMap);

          if (changedMeta) {
            const { nextStaffList, updatedStaffMembers } = reconcileStaffPermissionsWithRoleChange(
              staffList,
              normalizedMap,
              changedMeta
            );
            if (updatedStaffMembers.length > 0) {
              saveStaffListLocally(nextStaffList);
              setStaffList(nextStaffList);
              if (!isDemoActive && !isDemoMode()) {
                updatedStaffMembers.forEach((st) => {
                  void syncStaffToSupabase(st);
                });
              }
            }
          }

          if (!isDemoActive && !isDemoMode() && getSupabaseClient()) {
            void syncFacilityProfilesToSupabase({
              pharmacy: getSavedPharmacyProfile(),
              apj: getSavedAPJProfile(),
              dpj: getSavedDPJProfile(),
              rolePermissions: normalizedMap
            });
          }

          addAuditLog(
            'Hak Akses',
            changedMeta
              ? `Checkbox hak akses modul "${changedMeta.permId}" untuk peran ${changedMeta.role} ${changedMeta.enabled ? 'diaktifkan' : 'dinonaktifkan'} & disinkronkan ke pegawai.`
              : 'Konfigurasi checkbox hak akses peran diperbarui oleh APJ / Owner.'
          );
        }}
        onAddStaff={(s) => {
          markIdsPendingSync('staff', [s.id]);
          setStaffList((prev) => {
            const nextList = [...prev, s];
            saveStaffListLocally(nextList);
            return nextList;
          });
          if (!isDemoActive && !isDemoMode()) {
            syncStaffToSupabase(s)
              .then((res) => {
                if (res.success) confirmCloudSync('staff', [s.id]);
              })
              .catch(() => {});
          } else {
            confirmCloudSync('staff', [s.id]);
          }
          addAuditLog('Pegawai', `Registrasi staf baru ${s.name} (${s.role})`);
        }}
        onUpdateStaff={(updated, previousId) => {
          const canRenameStaffId =
            isOwnerAdminRole(activeRole) ||
            currentStaffRoles.some((r) => isOwnerAdminRole(r));
          const cleanPrevId = String(previousId || '').trim();
          const requestedNewId = String(updated.id || '').trim();
          const isRenamingId =
            Boolean(cleanPrevId) &&
            Boolean(requestedNewId) &&
            cleanPrevId !== requestedNewId &&
            canRenameStaffId;

          const lookupId = isRenamingId ? cleanPrevId : requestedNewId;
          const prevRecord = staffList.find((s) => s.id === lookupId);

          let finalUpdated: Staff = updated;
          if (isRenamingId) {
            const check = validateCustomStaffId(requestedNewId, staffList, cleanPrevId);
            if (!check.valid) {
              const errMsg = check.error || 'ID Pegawai tidak valid atau sudah digunakan.';
              setStaffValidationToast(errMsg);
              setTimeout(() => {
                setStaffValidationToast((prev) => (prev === errMsg ? null : prev));
              }, 5000);
              return;
            }
            finalUpdated = { ...updated, id: check.normalizedId };
          } else if (cleanPrevId && !canRenameStaffId) {
            finalUpdated = { ...updated, id: cleanPrevId };
          }

          const becameActive =
            prevRecord?.status === 'Menunggu Validasi' && finalUpdated.status === 'Aktif';
          const enriched: Staff = becameActive
            ? {
                ...finalUpdated,
                validatedAt: finalUpdated.validatedAt || new Date().toISOString(),
                validatedBy: finalUpdated.validatedBy || userName || 'APJ / Owner'
              }
            : finalUpdated;

          markIdsPendingSync('staff', [enriched.id]);
          if (isRenamingId) {
            markIdsDeleted('staff', [cleanPrevId]);
          }

          setStaffList((prev) => {
            const nextList = prev.map((s) => (s.id === lookupId ? enriched : s));
            saveStaffListLocally(nextList);
            return nextList;
          });

          if (isRenamingId) {
            // Keep active logged-in session in sync if APJ / Owner changed their own ID
            if (activeStaffId === cleanPrevId) {
              setActiveStaffId(enriched.id);
              demoSetItem('latisha_active_staff_id', enriched.id);
            }

            // Re-link local duty schedules & payroll salary rows without triggering extra Supabase bulk writes
            setSchedules((prev) => {
              let changed = false;
              const next = prev.map((sch) => {
                if (sch.staffId === cleanPrevId) {
                  changed = true;
                  return { ...sch, staffId: enriched.id, staffName: enriched.name };
                }
                return sch;
              });
              return changed ? next : prev;
            });

            try {
              const currentPayroll = loadLocalPayrollConfig(feeConfig);
              if (currentPayroll.staffSalaries.some((row) => row.staffId === cleanPrevId)) {
                const nextPayroll = saveLocalPayrollConfig({
                  ...currentPayroll,
                  staffSalaries: currentPayroll.staffSalaries.map((row) =>
                    row.staffId === cleanPrevId
                      ? { ...row, staffId: enriched.id, staffName: enriched.name }
                      : row
                  )
                });
                setFeeConfig((prevFee) => ({
                  ...prevFee,
                  payrollConfig: nextPayroll
                }));
              }
            } catch {}
          }

          if (!isDemoActive && !isDemoMode()) {
            if (isRenamingId) {
              renameStaffIdInSupabase(cleanPrevId, enriched)
                .then((res) => {
                  if (res.success) {
                    confirmCloudSync('staff', [cleanPrevId, enriched.id]);
                    confirmCloudDeletes('staff', [cleanPrevId]);
                  } else if (res.duplicate) {
                    // Revert local rename if another device already claimed that ID on Supabase
                    confirmCloudSync('staff', [enriched.id]);
                    confirmCloudDeletes('staff', [cleanPrevId]);
                    if (prevRecord) {
                      setStaffList((prev) => {
                        const reverted = prev.map((s) => (s.id === enriched.id ? prevRecord : s));
                        saveStaffListLocally(reverted);
                        return reverted;
                      });
                      if (activeStaffId === enriched.id) {
                        setActiveStaffId(cleanPrevId);
                        demoSetItem('latisha_active_staff_id', cleanPrevId);
                      }
                    }
                    const dupMsg = res.error || 'ID Pegawai sudah dipakai pegawai lain di Supabase.';
                    setCloudStaffSyncError(dupMsg);
                    setStaffValidationToast(dupMsg);
                    setTimeout(() => {
                      setStaffValidationToast((prev) => (prev === dupMsg ? null : prev));
                    }, 5500);
                  }
                })
                .catch(() => {});
            } else {
              syncStaffToSupabase(enriched)
                .then((res) => {
                  if (res.success) confirmCloudSync('staff', [enriched.id]);
                })
                .catch(() => {});
            }
          } else {
            confirmCloudSync('staff', [enriched.id]);
            if (isRenamingId) {
              confirmCloudDeletes('staff', [cleanPrevId]);
            }
          }

          if (
            becameActive &&
            getStaffActiveRoles(enriched, enriched.role).includes('Dokter') &&
            enriched.isDpj === true
          ) {
            void syncDoctorStaffToDpjProfile(enriched, rolePermissions);
          }
          addAuditLog(
            isRenamingId ? 'Ubah ID Pegawai' : becameActive ? 'Validasi Pegawai' : 'Pegawai',
            isRenamingId
              ? `APJ / Owner mengubah ID Pegawai ${enriched.name} dari ${cleanPrevId} menjadi ${enriched.id}`
              : becameActive
              ? `APJ / Owner memvalidasi & mengaktifkan akun pegawai ${enriched.name} (${enriched.id}, Role: ${enriched.role})`
              : `Update peran & hak akses staf ${enriched.name} (${enriched.role})`
          );
        }}
        onValidateStaff={(st) => {
          void handleValidateStaffAccount(st);
        }}
        onRejectStaff={(st) => {
          void handleRejectPendingStaff(st);
        }}
        onDeleteStaff={(id) => {
          const cleanId = String(id || '').trim();
          if (!cleanId) return;
          markIdsDeleted('staff', [cleanId]);
          setStaffList((prev) => {
            const nextList = prev.filter((s) => s.id !== cleanId);
            saveStaffListLocally(nextList);
            return nextList;
          });
          if (!isDemoActive && !isDemoMode()) {
            deleteStaffFromSupabase(cleanId)
              .then((res) => {
                if (res.success) confirmCloudDeletes('staff', [cleanId]);
              })
              .catch(() => {});
          } else {
            confirmCloudDeletes('staff', [cleanId]);
          }
          addAuditLog('Pegawai', `Hapus staf ID: ${cleanId}`);
        }}
        onSyncStaffFromSupabase={(newStaffs) => {
          saveStaffListLocally(newStaffs);
          setStaffList(newStaffs);
          addAuditLog('Pegawai', `Sinkronisasi manual data pegawai dengan Supabase (${newStaffs.length} pegawai)`);
        }}
        onProfileUpdate={() => {
          // Sync Pharmacy, APJ, and DPJ updates to active system states immediately
          try {
            const parsedPharm = getSavedPharmacyProfile();
            if (parsedPharm.name) {
              const formattedAddr = formatPharmacyAddress(parsedPharm);
              setBranches((prev) =>
                prev.map((b, idx) =>
                  idx === 0
                    ? {
                        ...b,
                        name: parsedPharm.name,
                        address: formattedAddr,
                        phone: parsedPharm.phone,
                        siaNumber: parsedPharm.sia
                      }
                    : b
                )
              );
              setCurrentBranch((prev) => ({
                ...prev,
                name: parsedPharm.name,
                address: formattedAddr,
                phone: parsedPharm.phone,
                siaNumber: parsedPharm.sia
              }));
            }
            const savedApj = demoGetItem('latisha_apj_profile');
            if (savedApj) {
              const parsed = JSON.parse(savedApj);
              if (parsed.name) {
                setStaffList((prev) =>
                  prev.map((s) =>
                    s.id === 'STF-001' || s.id === 'STF-01' || isPrimaryOwnerStaffRecord(s)
                      ? { ...s, name: parsed.name, phone: parsed.phone || s.phone }
                      : s
                  )
                );
                if (
                  currentStaff?.id === 'STF-001' ||
                  currentStaff?.id === 'STF-01' ||
                  isPrimaryOwnerStaffRecord(currentStaff)
                ) {
                  setUserName(parsed.name);
                }
              }
            }
            const savedDpj = demoGetItem('latisha_dpj_profile');
            if (savedDpj) {
              const parsedDpj = JSON.parse(savedDpj);
              if (parsedDpj.name) {
                setDoctors((prev) =>
                  prev.map((doc, idx) =>
                    idx === 0
                      ? {
                          ...doc,
                          name: parsedDpj.name,
                          sip: parsedDpj.sip || doc.sip,
                          specialization: parsedDpj.specialization || doc.specialization,
                          schedule: parsedDpj.schedule || doc.schedule
                        }
                      : doc
                  )
                );
                setStaffList((prev) =>
                  prev.map((s) =>
                    s.isDpj === true && getStaffActiveRoles(s, s.role).includes('Dokter')
                      ? {
                          ...s,
                          name: parsedDpj.name,
                          phone: parsedDpj.phone || s.phone,
                          ...(parsedDpj.sip ? { sipNumber: parsedDpj.sip } : {}),
                          ...(parsedDpj.idi ? { estrNumber: parsedDpj.idi } : {})
                        }
                      : s
                  )
                );
                if (
                  currentStaff?.isDpj === true &&
                  getStaffActiveRoles(currentStaff, currentStaff.role).includes('Dokter')
                ) {
                  setUserName(parsedDpj.name);
                }
              }
            }
          } catch (e) {}
        }}
          />
        </Suspense>
      )}
      {/* Interactive Floating Customer / Patient Service Chat Widget */}
      <Suspense fallback={null}>
        <PatientServiceChatWidget
          currentBranch={currentBranch}
          medicines={medicines}
          doctors={effectiveDoctors}
          schedules={schedules}
          feeConfig={feeConfig}
          promoAds={promoAds}
          salesDiscounts={salesDiscounts}
          queue={queue}
          staffName={userName}
          onNavigateTab={handleNavigateTab}
          onOpenPatientPortal={() => setShowPublicPortal(true)}
        />
      </Suspense>
    </div>
    </RoleAccessProvider>
  );
}
