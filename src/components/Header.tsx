import React from 'react';
import {
  Building2,
  RefreshCw,
  Smartphone,
  Monitor,
  Settings,
  LogOut,
  Wifi,
  AlertTriangle,
  Lock,
  FlaskConical,
  RotateCcw,
  Menu,
  X,
  Bell,
  Sparkles,
  Handshake,
  UserCheck,
  Radio
} from 'lucide-react';
import { Branch, CashierShiftSession, Staff, StaffRole, getStaffActiveRoles, isOwnerAdminRole } from '../types';

interface HeaderProps {
  currentBranch: Branch;
  branches: Branch[];
  onSelectBranch: (branch: Branch) => void;
  activeRole: string;
  userName: string;
  currentStaff?: Staff;
  allowedPermissions?: string[];
  isMobileMode: boolean;
  onToggleMobileMode: () => void;
  onLogout: () => void;
  onSyncNow: () => void;
  isSyncing: boolean;
  onOpenLiveMonitor: () => void;
  onOpenSettings?: (tab?: 'apotek' | 'apj' | 'dpj' | 'pegawai') => void;
  pendingShiftApprovalCount?: number;
  onNavigateToCashierShiftApproval?: () => void;
  negativeStockPriorityCount?: number;
  onNavigateToPriorityOpname?: () => void;
  pendingStaffValidationCount?: number;
  onOpenStaffValidation?: () => void;
  pendingMitraValidationCount?: number;
  onNavigateToMitraValidation?: () => void;
  isDemoMode?: boolean;
  onResetDemo?: () => void;
  onExitDemo?: () => void;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  isDesktopSidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
  appVersion?: string;
  hasPendingAppUpdate?: boolean;
  onOpenAppUpdateModal?: () => void;
  activeCashierShift?: CashierShiftSession | null;
  onNavigateToCashier?: () => void;
  onlineStaffCount?: number;
  quotaRiskLevel?: 'safe' | 'watch' | 'high';
  hasActiveStaffWarning?: boolean;
  onOpenStaffMonitor?: () => void;
}

export const Header: React.FC<HeaderProps> = React.memo(({
  currentBranch,
  branches,
  onSelectBranch,
  activeRole,
  userName,
  currentStaff,
  allowedPermissions,
  isMobileMode,
  onToggleMobileMode,
  onLogout,
  onSyncNow,
  isSyncing,
  onOpenLiveMonitor,
  onOpenSettings,
  pendingShiftApprovalCount = 0,
  onNavigateToCashierShiftApproval,
  negativeStockPriorityCount = 0,
  onNavigateToPriorityOpname,
  pendingStaffValidationCount = 0,
  onOpenStaffValidation,
  pendingMitraValidationCount = 0,
  onNavigateToMitraValidation,
  isDemoMode = false,
  onResetDemo,
  onExitDemo,
  isSidebarOpen = false,
  onToggleSidebar,
  isDesktopSidebarCollapsed = false,
  onToggleDesktopSidebar,
  appVersion = 'v4.9.1',
  hasPendingAppUpdate = false,
  onOpenAppUpdateModal,
  activeCashierShift = null,
  onNavigateToCashier,
  onlineStaffCount = 0,
  quotaRiskLevel = 'safe',
  hasActiveStaffWarning = false,
  onOpenStaffMonitor
}) => {
  const assignedRoles = getStaffActiveRoles(currentStaff, activeRole as StaffRole);
  const hasSuperAdminRole =
    isOwnerAdminRole(activeRole) || assignedRoles.some((r) => isOwnerAdminRole(r));

  const canAccess = (permId: string): boolean => {
    if (hasSuperAdminRole) return true;
    if (!allowedPermissions) return true;
    return allowedPermissions.includes(permId);
  };

  return (
    <header className="bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4 shrink-0 shadow-xs z-30">
      {/* Zone 1: Hamburger (Mobile/Tablet & Desktop Toggle) + Brand Zone */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        {!isMobileMode && onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={isSidebarOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
            className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            {isSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        )}

        {!isMobileMode && onToggleDesktopSidebar && (
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            aria-label={isDesktopSidebarCollapsed ? 'Tampilkan sidebar menu' : 'Tutup sidebar menu'}
            aria-expanded={!isDesktopSidebarCollapsed}
            title={
              isDesktopSidebarCollapsed
                ? 'Buka Sidebar Menu Navigasi'
                : 'Tutup Sidebar untuk Tampilan Lebih Luas'
            }
            className={`hidden lg:flex min-w-[40px] min-h-[40px] rounded-xl border items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isDesktopSidebarCollapsed
                ? 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200 shadow-2xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
            }`}
          >
            <Menu className="w-5 h-5" />
          </button>
        )}

        <div
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white p-1 border border-slate-200 shadow-xs overflow-hidden flex items-center justify-center shrink-0"
          title="LatishaEnterprise"
        >
          <img
            src={`${import.meta.env.BASE_URL}assets/aistudio/logo_resmi_apotek_673c56f0.png`}
            alt="Logo Aplikasi LatishaEnterprise"
            className="w-full h-full object-contain"
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="font-extrabold text-slate-900 text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
              Latisha<span className="text-emerald-700">Enterprise</span>
            </span>
            {isDemoMode && (
              <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-black text-amber-950 bg-amber-300 px-2 py-0.5 rounded-md border border-amber-500 uppercase tracking-wider shadow-xs shrink-0">
                <FlaskConical className="w-3 h-3 text-amber-900" />
                MODE DEMO
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 text-[11px] sm:text-xs text-slate-500 mt-0.5 min-w-0">
            <Building2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 shrink-0" />
            <select
              value={currentBranch.id}
              onChange={(e) => {
                const found = branches.find((b) => b.id === e.target.value);
                if (found) onSelectBranch(found);
              }}
              className="bg-transparent text-slate-700 font-semibold text-[11px] sm:text-xs border-none outline-none cursor-pointer hover:text-sky-700 transition-colors max-w-[135px] sm:max-w-[220px] md:max-w-none truncate"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} {b.isCentral ? '(Pusat)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Kasir Aktif Saat Ini — sejajar dengan LatishaEnterprise */}
        <div className="hidden sm:block h-8 w-px bg-slate-200 mx-0.5 shrink-0" />
        {(() => {
          const canOpenPos = canAccess('pos-kasir') && Boolean(onNavigateToCashier);
          const isRecountNeeded = activeCashierShift?.status === 'Ditolak (Hitung Ulang)';
          const badgeTitle = activeCashierShift
            ? `Kasir Aktif: ${activeCashierShift.cashierName} (${activeCashierShift.shiftName} · Buka ${activeCashierShift.openDate} ${activeCashierShift.openTime} WIB)${
                canOpenPos ? ' — Klik untuk membuka POS Kasir & Shift' : ''
              }`
            : `Belum ada Shift Kasir yang dibuka (Akun login: ${userName})${
                canOpenPos ? ' — Klik untuk membuka POS Kasir & Buka Shift' : ''
              }`;

          const content = (
            <>
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  activeCashierShift
                    ? isRecountNeeded
                      ? 'bg-amber-200 text-amber-900'
                      : 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 text-left">
                <div className="flex items-center gap-1.5 leading-none">
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider whitespace-nowrap ${
                      activeCashierShift
                        ? isRecountNeeded
                          ? 'text-amber-800'
                          : 'text-emerald-700'
                        : 'text-slate-500'
                    }`}
                  >
                    Kasir Aktif
                  </span>
                  {activeCashierShift && (
                    <span className="hidden md:inline-flex items-center gap-1 text-[9px] font-mono font-bold text-emerald-700/90 whitespace-nowrap">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      {activeCashierShift.openTime}
                    </span>
                  )}
                </div>
                <div
                  className={`text-xs font-extrabold truncate leading-tight mt-0.5 ${
                    activeCashierShift ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  {activeCashierShift ? activeCashierShift.cashierName : 'Belum Buka Shift'}
                </div>
                <div className="text-[10px] text-slate-500 truncate leading-tight hidden md:block">
                  {activeCashierShift ? activeCashierShift.shiftName : `Operator: ${userName}`}
                </div>
              </div>
            </>
          );

          const baseClass = `hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-xl border min-w-0 max-w-[175px] md:max-w-[225px] xl:max-w-[250px] transition-all shrink-0 ${
            activeCashierShift
              ? isRecountNeeded
                ? 'bg-amber-50 border-amber-300 hover:bg-amber-100/80'
                : 'bg-emerald-50/85 border-emerald-200 hover:bg-emerald-100/80'
              : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
          }`;

          return canOpenPos ? (
            <button
              type="button"
              onClick={onNavigateToCashier}
              title={badgeTitle}
              className={`${baseClass} cursor-pointer`}
            >
              {content}
            </button>
          ) : (
            <div title={badgeTitle} className={baseClass}>
              {content}
            </div>
          );
        })()}
      </div>

      {/* Zone 2: System Status & Quick Links */}
      <div className="hidden xl:flex items-center gap-3 text-xs font-medium text-slate-600">
        {pendingShiftApprovalCount > 0 && (hasSuperAdminRole || canAccess('pos-kasir')) && (
          <button
            type="button"
            onClick={onNavigateToCashierShiftApproval}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 font-extrabold transition shadow-xs cursor-pointer whitespace-nowrap"
            title="Klik untuk meninjau & memberikan persetujuan (Approve / Reject) selisih tutup kasir"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700" />
            <span>Approval Selisih Kasir ({pendingShiftApprovalCount})</span>
          </button>
        )}

        <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200 whitespace-nowrap">
          <Wifi className="w-3.5 h-3.5 text-emerald-600" />
          <span className="text-slate-700 font-semibold">SyncSemuaAkun:</span>
          <span className="text-emerald-700 font-bold">{currentBranch.syncStatus}</span>
          <button
            onClick={onSyncNow}
            title="Sinkronkan Seluruh Data Akun Sekarang"
            disabled={isSyncing}
            className="ml-1 p-1 hover:text-sky-700 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-sky-600' : ''}`} />
          </button>
        </div>

        {canAccess('fo-antrean') && (
          <button
            onClick={onOpenLiveMonitor}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Monitor className="w-4 h-4 text-indigo-600" />
            <span>Layar Antrean & Suara</span>
          </button>
        )}
      </div>

      {/* Zone 3: App Update Icon, APJ Monitor, Notifications, Mobile Mode Toggle, Logged-in User Display & Settings */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        {hasSuperAdminRole && onOpenStaffMonitor && (
          <button
            type="button"
            onClick={onOpenStaffMonitor}
            aria-label={`Pemantauan Petugas Aktif (${onlineStaffCount} online)`}
            title={
              quotaRiskLevel === 'high'
                ? `Pemantauan Petugas Aktif (${onlineStaffCount} sesi) — PERINGATAN: Terdeteksi potensi kuota Supabase boros! Klik untuk detail & kirim peringatan.`
                : quotaRiskLevel === 'watch'
                ? `Pemantauan Petugas Aktif (${onlineStaffCount} sesi) — Perlu perhatian kuota Supabase. Klik untuk detail.`
                : `Pemantauan Petugas Aktif (${onlineStaffCount} sesi online · 0% Kuota Supabase) — Klik untuk melihat aktivitas petugas & kirim pesan peringatan.`
            }
            className={`relative inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all shadow-xs cursor-pointer shrink-0 whitespace-nowrap ${
              quotaRiskLevel === 'high'
                ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300 ring-2 ring-rose-200'
                : quotaRiskLevel === 'watch'
                ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
            }`}
          >
            <Radio
              className={`w-4 h-4 shrink-0 ${
                quotaRiskLevel === 'high'
                  ? 'text-rose-600 animate-pulse'
                  : quotaRiskLevel === 'watch'
                  ? 'text-amber-600'
                  : 'text-emerald-600'
              }`}
            />
            <span className="hidden lg:inline">Pantau Petugas</span>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none tabular-nums ${
                quotaRiskLevel === 'high'
                  ? 'bg-rose-600 text-white'
                  : quotaRiskLevel === 'watch'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              {onlineStaffCount}
            </span>
            {hasActiveStaffWarning && (
              <span
                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white"
                title="Pesan peringatan sedang tayang di sidebar non-APJ"
              />
            )}
          </button>
        )}
        {onOpenAppUpdateModal && (
          <button
            type="button"
            onClick={onOpenAppUpdateModal}
            aria-label={`Update Aplikasi & Info Pembaharuan (${appVersion})`}
            title={
              hasPendingAppUpdate
                ? `Tersedia Update Aplikasi Baru (${appVersion})! Klik untuk melihat fitur terbaru & memperbaharui data akun sebelum transaksi.`
                : `Update Aplikasi & Catatan Pembaharuan (${appVersion}) — Klik untuk cek update & sinkronisasi penuh.`
            }
            className={`relative inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all shadow-xs cursor-pointer shrink-0 ${
              hasPendingAppUpdate
                ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-400 ring-2 ring-amber-300/70'
                : 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200'
            }`}
          >
            <Sparkles
              className={`w-4 h-4 shrink-0 ${
                hasPendingAppUpdate ? 'text-amber-700 animate-pulse' : 'text-sky-600'
              }`}
            />
            <span className="hidden md:inline">
              {hasPendingAppUpdate ? `Update ${appVersion}` : `Update Aplikasi`}
            </span>
            {hasPendingAppUpdate && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black leading-none uppercase">
                Baru
              </span>
            )}
          </button>
        )}
        {negativeStockPriorityCount > 0 &&
          (hasSuperAdminRole || canAccess('inv-stok-opname') || canAccess('mobile-lapangan')) &&
          onNavigateToPriorityOpname && (
            <button
              type="button"
              onClick={onNavigateToPriorityOpname}
              aria-label={`Prioritas Stok Opname: ${negativeStockPriorityCount} produk stok minus`}
              title={`Prioritas Stok Opname: ${negativeStockPriorityCount} produk memiliki stok sistem minus (< 0). Klik untuk membuka daftar prioritas opname.`}
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-colors cursor-pointer shrink-0"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-white">
                {negativeStockPriorityCount > 99 ? '99+' : negativeStockPriorityCount}
              </span>
            </button>
          )}
        {hasSuperAdminRole && pendingStaffValidationCount > 0 && (
          <button
            type="button"
            onClick={onOpenStaffValidation || (() => onOpenSettings?.('pegawai'))}
            title={`${pendingStaffValidationCount} pegawai baru menunggu validasi APJ / Owner`}
            className="flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 transition-all shadow-xs cursor-pointer whitespace-nowrap"
          >
            <Bell className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="hidden sm:inline">Validasi Pegawai</span>
            <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black leading-none">
              {pendingStaffValidationCount}
            </span>
          </button>
        )}
        {pendingMitraValidationCount > 0 && (hasSuperAdminRole || canAccess('setup-mitra')) && onNavigateToMitraValidation && (
          <button
            type="button"
            onClick={onNavigateToMitraValidation}
            title={`${pendingMitraValidationCount} faskes mitra baru mendaftar via Portal Mitra dan menunggu pemeriksaan file izin & validasi`}
            className="flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold bg-emerald-100 hover:bg-emerald-200 text-emerald-950 border border-emerald-400 transition-all shadow-xs cursor-pointer whitespace-nowrap"
          >
            <Handshake className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="hidden sm:inline">Validasi Mitra</span>
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black leading-none">
              {pendingMitraValidationCount}
            </span>
          </button>
        )}
        {isDemoMode && onResetDemo && (
          <button
            type="button"
            onClick={onResetDemo}
            title="Kembalikan seluruh data uji coba Demo Mode ke kondisi awal"
            className="flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 transition-all shadow-xs cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-800" />
            <span className="hidden sm:inline">Reset Demo</span>
          </button>
        )}
        {isDemoMode && onExitDemo && (
          <button
            type="button"
            onClick={onExitDemo}
            title="Keluar dari Mode Demo Sandbox & kembali ke mode produksi"
            className="hidden md:flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-all cursor-pointer"
          >
            <span>Keluar Demo</span>
          </button>
        )}
        {(canAccess('mobile-lapangan') || isMobileMode) && (
          <button
            onClick={onToggleMobileMode}
            title={isMobileMode ? 'Tutup Mode Mobile' : 'Mode Mobile Lapangan'}
            className={`flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer whitespace-nowrap ${
              isMobileMode
                ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">
              {isMobileMode ? 'Tutup Mode Mobile' : 'Mode Mobile Lapangan'}
            </span>
          </button>
        )}

        <div className="h-6 w-px bg-slate-200 hidden sm:block" />

        {/* Logged-in User Info */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="text-right hidden md:block">
            <span className="block text-xs font-bold text-slate-800 leading-tight">
              {userName}
            </span>
            <span className="block text-[10px] text-slate-500 font-semibold">
              {activeRole}
            </span>
          </div>

          <button
            onClick={() => onOpenSettings?.('apotek')}
            type="button"
            title={
              hasSuperAdminRole
                ? 'Pengaturan Sistem & Profil Fasilitas (APJ / Owner)'
                : 'Pengaturan Sistem & Profil Fasilitas (Khusus APJ / Owner)'
            }
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl font-black text-xs flex items-center justify-center border transition-all cursor-pointer shadow-xs active:scale-95 shrink-0 ${
              hasSuperAdminRole
                ? 'bg-sky-100 hover:bg-sky-200 text-sky-800 border-sky-300'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-300'
            }`}
          >
            {hasSuperAdminRole ? (
              <Settings className="w-4 h-4 text-sky-800" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>
        </div>

        <button
          onClick={onLogout}
          title="Keluar dari sistem"
          className="min-w-[38px] min-h-[38px] p-2 text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-colors cursor-pointer flex items-center justify-center shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
});

Header.displayName = 'Header';
