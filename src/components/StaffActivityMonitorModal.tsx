import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Megaphone,
  Monitor,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  Users,
  X,
  EyeOff,
  Eye,
  LogOut,
  Laptop
} from 'lucide-react';
import {
  ActiveStaffSession,
  StaffBroadcastAlert,
  StaffPresenceSnapshot
} from '../utils/staffPresenceClient';
import { Staff } from '../types';

interface StaffActivityMonitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  isWsConnected: boolean;
  snapshot: StaffPresenceSnapshot;
  activeAlert: StaffBroadcastAlert | null;
  staffList: Staff[];
  currentSessionId?: string;
  currentDeviceId?: string;
  onRefresh: () => void;
  onPublishAlert: (payload: {
    message: string;
    severity: 'warning' | 'danger' | 'info';
    targetStaffName: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onClearAlert: () => Promise<{ ok: boolean; error?: string }>;
  onForceLogoutSession?: (
    targetSessionId: string,
    staffName: string,
    isLegacyClient?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
}

function formatWibClock(isoOrMs: string | number): string {
  try {
    const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(d);
  } catch {
    return '-';
  }
}

function formatDurationSince(startMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (diffSec < 60) return `${diffSec} dtk`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} mnt`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs} j ${remMins} mnt` : `${hrs} jam`;
}

export const StaffActivityMonitorModal: React.FC<StaffActivityMonitorModalProps> = ({
  isOpen,
  onClose,
  isWsConnected,
  snapshot,
  activeAlert,
  staffList,
  currentSessionId,
  currentDeviceId,
  onRefresh,
  onPublishAlert,
  onClearAlert,
  onForceLogoutSession
}) => {
  const [messageInput, setMessageInput] = useState<string>(activeAlert?.message || '');
  const [severity, setSeverity] = useState<'warning' | 'danger' | 'info'>(
    activeAlert?.severity || 'warning'
  );
  const [targetStaffName, setTargetStaffName] = useState<string>(
    activeAlert?.targetStaffName || ''
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [kickingSessionId, setKickingSessionId] = useState<string | null>(null);
  const [kickConfirmSessionId, setKickConfirmSessionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [activeSection, setActiveSection] = useState<'all' | 'staff' | 'quota' | 'alert'>('all');

  const sessionCountByAccount = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of snapshot.sessions) {
      const k = (s.staffId || s.staffName || '').trim().toLowerCase();
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [snapshot.sessions]);

  const nonApjStaffOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of snapshot.sessions) {
      if (!s.isOwnerAdmin && s.staffName) names.add(s.staffName);
    }
    for (const st of staffList) {
      const roleLower = String(st.role || '').toLowerCase();
      if (
        st.status === 'Aktif' &&
        !roleLower.includes('apj') &&
        !roleLower.includes('owner') &&
        st.name
      ) {
        names.add(st.name);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [snapshot.sessions, staffList]);

  const extraApjSessions = useMemo(() => {
    return snapshot.sessions.filter(
      (s) => s.isOwnerAdmin && (!currentSessionId || s.sessionId !== currentSessionId)
    );
  }, [snapshot.sessions, currentSessionId]);

  if (!isOpen) return null;

  const { diagnostics } = snapshot;
  const nowMs = snapshot.serverTime || Date.now();

  const classifyDeviceRelation = (s: ActiveStaffSession) => {
    if (currentSessionId && s.sessionId === currentSessionId) {
      return {
        kind: 'self' as const,
        label: 'Tab Ini (Anda)',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300'
      };
    }
    if (!s.deviceId) {
      return {
        kind: 'legacy' as const,
        label: 'Versi Sebelumnya (Belum Kirim ID Perangkat)',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300'
      };
    }
    if (currentDeviceId && s.deviceId === currentDeviceId) {
      return {
        kind: 'same_device' as const,
        label: 'Perangkat Ini (Tab/Jendela Lain)',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300'
      };
    }
    return {
      kind: 'other_device' as const,
      label: 'Perangkat / Browser Lain!',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300'
    };
  };

  const handleForceLogout = async (session: ActiveStaffSession) => {
    if (!onForceLogoutSession) return;
    setKickingSessionId(session.sessionId);
    setFeedback(null);
    const isLegacyClient = !session.deviceId;
    const res = await onForceLogoutSession(session.sessionId, session.staffName, isLegacyClient);
    setKickingSessionId(null);
    setKickConfirmSessionId(null);
    if (res.ok) {
      setFeedback({
        type: 'success',
        text: isLegacyClient
          ? `Perintah keluarkan sesi dikirim ke ${session.sessionId}. Catatan: tab ini masih menjalankan versi sebelum fitur remote-logout; jika tetap muncul dalam 10 detik, tutup tab tersebut di komputer apotek atau ganti PIN/ID login APJ.`
          : `Perintah keluarkan sesi otomatis berhasil dikirim ke ${session.staffName} (${session.activeTabLabel} · ${session.sessionId}).`
      });
      window.setTimeout(() => onRefresh(), 1200);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Gagal mengirim perintah keluarkan sesi.' });
    }
  };

  const handleSendAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = messageInput.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'Tulis isi pesan peringatan terlebih dahulu.' });
      return;
    }
    setIsSubmitting(true);
    setFeedback(null);
    const res = await onPublishAlert({
      message: trimmed,
      severity,
      targetStaffName
    });
    setIsSubmitting(false);
    if (res.ok) {
      setFeedback({
        type: 'success',
        text: targetStaffName
          ? `Pesan peringatan langsung ditayangkan di sidebar atas akun ${targetStaffName}.`
          : 'Pesan peringatan langsung ditayangkan di sidebar atas seluruh akun petugas non-APJ.'
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Gagal mengirim pesan peringatan.' });
    }
  };

  const handleRemoveAlert = async () => {
    setIsSubmitting(true);
    setFeedback(null);
    const res = await onClearAlert();
    setIsSubmitting(false);
    if (res.ok) {
      setMessageInput('');
      setTargetStaffName('');
      setFeedback({
        type: 'success',
        text: 'Pesan peringatan telah ditarik dan dihapus dari sidebar akun non-APJ.'
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Gagal menghapus pesan peringatan.' });
    }
  };

  const handlePrefillWarning = (text: string, targetName = '', sev: 'warning' | 'danger' | 'info' = 'warning') => {
    setMessageInput(text);
    setTargetStaffName(targetName);
    setSeverity(sev);
    setFeedback(null);
    setActiveSection('alert');
  };

  const renderRiskBadge = () => {
    if (diagnostics.riskLevel === 'high') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 border border-rose-300 font-black text-xs">
          <ShieldAlert className="w-3.5 h-3.5" />
          Risiko Boros Tinggi
        </span>
      );
    }
    if (diagnostics.riskLevel === 'watch') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-black text-xs">
          <AlertTriangle className="w-3.5 h-3.5" />
          Perlu Perhatian
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 font-black text-xs">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Hemat &amp; Aman
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[92vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <Radio className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-sm sm:text-base tracking-tight">
                  Pemantauan Petugas Aktif &amp; Deteksi Kuota Supabase
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-extrabold">
                  0% Kuota DB · Real-Time Lintas Perangkat
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Khusus APJ / Owner · Memantau sesi aktif, potensi pemborosan kuota, dan broadcast peringatan ke sidebar non-APJ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold border ${
                isWsConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isWsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {isWsConnected ? 'Live Terhubung' : 'Menghubungkan...'}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
              title="Muat ulang data pemantauan"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white transition cursor-pointer"
              aria-label="Tutup panel pemantauan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-Navigation Filter Tabs */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            {[
              { id: 'all', label: 'Semua Ringkasan' },
              { id: 'staff', label: `Petugas Aktif (${snapshot.onlineCount})` },
              { id: 'quota', label: `Deteksi Kuota (${diagnostics.alerts.length})` },
              { id: 'alert', label: `Pesan Peringatan${activeAlert ? ' ●' : ''}` }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id as any)}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer ${
                  activeSection === tab.id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-white text-slate-600 hover:bg-slate-200/70 border border-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div>{renderRiskBadge()}</div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-slate-100/60">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Sesi Aplikasi Aktif</span>
                <Users className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {snapshot.onlineCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {snapshot.nonAdminOnlineCount} non-APJ ·{' '}
                {Math.max(0, snapshot.onlineCount - snapshot.nonAdminOnlineCount)} APJ/Owner
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Request Supabase (5 Mnt)</span>
                <Database className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {diagnostics.totalReq5Min}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                Tulis: {diagnostics.totalWrites5Min} · Gagal/522: {diagnostics.totalErrors5Min}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Estimasi Egress (5 Mnt)</span>
                <Activity className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {diagnostics.totalKb5Min >= 1024
                  ? `${(diagnostics.totalKb5Min / 1024).toFixed(2)} MB`
                  : `${diagnostics.totalKb5Min.toFixed(1)} KB`}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                Gabungan seluruh tab aktif
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Pesan Peringatan Non-APJ</span>
                <Megaphone
                  className={`w-4 h-4 ${activeAlert ? 'text-amber-600' : 'text-slate-400'}`}
                />
              </div>
              <div className="text-sm font-black mt-1.5 text-slate-900 truncate">
                {activeAlert ? 'Sedang Tayang' : 'Tidak Ada Pesan'}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                {activeAlert
                  ? activeAlert.targetStaffName
                    ? `Target: ${activeAlert.targetStaffName}`
                    : 'Target: Semua Petugas Non-APJ'
                  : 'Sidebar atas non-APJ bersih'}
              </div>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-3 rounded-2xl border text-xs font-bold flex items-start justify-between gap-3 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                aria-label="Tutup notifikasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* APJ MULTI-SESSION SECURITY PANEL */}
          {(activeSection === 'all' || activeSection === 'staff') && extraApjSessions.length > 0 && (
            <section className="bg-rose-50/90 rounded-2xl border border-rose-300 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 bg-rose-100/70">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                  <div>
                    <h4 className="font-extrabold text-xs sm:text-sm text-rose-950">
                      Deteksi {extraApjSessions.length} Sesi Tambahan Akun APJ / Owner Sedang Aktif
                    </h4>
                    <p className="text-[11px] text-rose-800">
                      Periksa perangkat, domain, dan menu di bawah ini. Jika bukan tab Anda yang lain, klik &ldquo;Keluarkan Sesi&rdquo; atau ganti PIN/ID login APJ.
                    </p>
                  </div>
                </div>
                {currentDeviceId && (
                  <span className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-[10px] font-mono font-bold text-rose-900">
                    ID Perangkat Anda: {currentDeviceId}
                  </span>
                )}
              </div>
              <div className="p-3.5 space-y-2.5">
                {extraApjSessions.map((s) => {
                  const relation = classifyDeviceRelation(s);
                  const isConfirming = kickConfirmSessionId === s.sessionId;
                  const isKicking = kickingSessionId === s.sessionId;
                  return (
                    <div
                      key={`apj-sec-${s.sessionId}`}
                      className="bg-white rounded-xl border border-rose-200 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Laptop className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span className="font-extrabold text-slate-900">{s.staffName}</span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-black ${relation.badgeClass}`}
                          >
                            {relation.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
                            {s.pageVisibility === 'visible' ? 'Sedang Dilihat' : 'Latar Belakang'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>
                            Menu: <strong className="text-slate-900">{s.activeTabLabel}</strong>
                          </span>
                          <span>
                            Domain: <strong className="font-mono">{s.originHost || '-'}</strong>
                          </span>
                          <span>
                            Perangkat:{' '}
                            <strong>{s.deviceInfo || s.deviceMode}</strong>
                            {s.deviceId ? ` (${s.deviceId})` : ''}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono">
                          <span>Sesi: {s.sessionId}</span>
                          <span>Masuk: {formatWibClock(s.connectedAt)} WIB ({formatDurationSince(s.connectedAt, nowMs)})</span>
                          <span>Aktivitas terakhir: {formatWibClock(s.lastActivityAt)} WIB</span>
                          <span>Total DB sesi: {s.supabaseStats.totalRequestsSession} req</span>
                        </div>
                      </div>

                      {onForceLogoutSession && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                disabled={isKicking}
                                onClick={() => handleForceLogout(s)}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <LogOut className="w-3 h-3" />
                                <span>{isKicking ? 'Mengeluarkan...' : 'Yakin Keluarkan'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isKicking}
                                onClick={() => setKickConfirmSessionId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                              >
                                Batal
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setKickConfirmSessionId(s.sessionId)}
                              className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 font-extrabold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Keluarkan Sesi</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* SECTION 1: ACTIVE STAFF LIST */}
          {(activeSection === 'all' || activeSection === 'staff') && (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-600" />
                  <h4 className="font-extrabold text-xs sm:text-sm text-slate-900">
                    Daftar Petugas yang Sedang Membuka Aplikasi ({snapshot.sessions.length} Sesi)
                  </h4>
                </div>
                <span className="text-[10px] font-semibold text-slate-500">
                  Diperbarui real-time lintas perangkat &amp; domain
                </span>
              </div>

              {snapshot.sessions.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Belum ada sesi petugas yang terdeteksi.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                        <th className="px-4 py-2.5">Petugas &amp; Role</th>
                        <th className="px-3 py-2.5">Perangkat &amp; Menu Aktif</th>
                        <th className="px-3 py-2.5">Status Tab</th>
                        <th className="px-3 py-2.5">Durasi Aktif</th>
                        <th className="px-3 py-2.5">Akses Supabase (5 Mnt)</th>
                        <th className="px-4 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {snapshot.sessions.map((s: ActiveStaffSession) => {
                        const accKey = (s.staffId || s.staffName || '').trim().toLowerCase();
                        const dupCount = sessionCountByAccount.get(accKey) || 1;
                        const isHighReq = s.supabaseStats.requestsLast5Min >= 25;
                        const isSelfSession = Boolean(currentSessionId && s.sessionId === currentSessionId);
                        const relation = classifyDeviceRelation(s);
                        const isConfirmingKick = kickConfirmSessionId === s.sessionId;
                        const isKickingThis = kickingSessionId === s.sessionId;
                        return (
                          <tr key={s.sessionId} className={`hover:bg-slate-50/80 ${isSelfSession ? 'bg-emerald-50/30' : ''}`}>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                                <span className="font-extrabold text-slate-900">{s.staffName}</span>
                                {s.isOwnerAdmin && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[9px] font-black uppercase">
                                    APJ / Owner
                                  </span>
                                )}
                                {isSelfSession ? (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-black">
                                    Tab Ini
                                  </span>
                                ) : dupCount > 1 ? (
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[9px] font-black ${relation.badgeClass}`}
                                  >
                                    {relation.kind === 'other_device'
                                      ? 'Perangkat Lain!'
                                      : relation.kind === 'same_device'
                                      ? 'Perangkat Ini'
                                      : `${dupCount} Tab Ganda`}
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 pl-3.5">
                                {s.role} · {s.branchName}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                                {s.deviceMode === 'Mobile' ? (
                                  <Smartphone className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                                ) : (
                                  <Monitor className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                )}
                                <span>{s.activeTabLabel}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[230px]">
                                {s.deviceInfo || s.deviceMode}
                                {s.originHost ? ` · ${s.originHost}` : ''}
                              </div>
                              <div className="text-[9px] font-mono text-slate-400 truncate max-w-[230px]">
                                {s.deviceId ? `${s.deviceId} · ` : 'Versi lama · '}
                                {s.sessionId}
                              </div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              {s.pageVisibility === 'visible' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                  <Eye className="w-3 h-3" />
                                  Sedang Dilihat
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                                  <EyeOff className="w-3 h-3" />
                                  Latar Belakang
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-700 flex items-center gap-1">
                                <Clock className="w-3 h-3 text-slate-400" />
                                {formatDurationSince(s.connectedAt, nowMs)}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                Masuk {formatWibClock(s.connectedAt)} WIB
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div
                                className={`font-mono font-extrabold ${
                                  isHighReq ? 'text-rose-700' : 'text-slate-800'
                                }`}
                              >
                                {s.supabaseStats.requestsLast5Min} req ·{' '}
                                {s.supabaseStats.estimatedKbLast5Min.toFixed(1)} KB
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                                {s.supabaseStats.topTables.length > 0
                                  ? s.supabaseStats.topTables
                                      .slice(0, 2)
                                      .map((t) => `${t.table} (${t.count}x)`)
                                      .join(', ')
                                  : 'Tidak ada request baru'}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {isSelfSession ? (
                                <span className="text-[10px] text-emerald-700 font-bold">Tab Aktif Anda</span>
                              ) : (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {!s.isOwnerAdmin && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handlePrefillWarning(
                                          dupCount > 1
                                            ? `Halo ${s.staffName}, mohon tutup tab ganda Latisha Enterprise agar aplikasi lancar dan kuota database tetap hemat.`
                                            : `Halo ${s.staffName}, mohon perhatikan penggunaan menu ${s.activeTabLabel} dan hindari refresh berulang kali.`,
                                          s.staffName,
                                          dupCount > 1 || isHighReq ? 'warning' : 'info'
                                        )
                                      }
                                      className="px-2 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                                    >
                                      <Megaphone className="w-3 h-3" />
                                      <span>Peringatkan</span>
                                    </button>
                                  )}
                                  {onForceLogoutSession && (
                                    isConfirmingKick ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isKickingThis}
                                          onClick={() => handleForceLogout(s)}
                                          className="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                        >
                                          <LogOut className="w-3 h-3" />
                                          <span>{isKickingThis ? '...' : 'Yakin?'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isKickingThis}
                                          onClick={() => setKickConfirmSessionId(null)}
                                          className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] cursor-pointer"
                                        >
                                          Batal
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setKickConfirmSessionId(s.sessionId)}
                                        className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                                        title="Paksa logout sesi ini dari jarak jauh"
                                      >
                                        <LogOut className="w-3 h-3" />
                                        <span>Keluarkan</span>
                                      </button>
                                    )
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* SECTION 2: SUPABASE QUOTA DRAIN DETECTOR */}
          {(activeSection === 'all' || activeSection === 'quota') && (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-indigo-600" />
                  <h4 className="font-extrabold text-xs sm:text-sm text-slate-900">
                    Deteksi Potensi Penyebab Kuota Supabase Boros
                  </h4>
                </div>
                {diagnostics.topTables.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="font-bold text-slate-500">Tabel teratas (5 mnt):</span>
                    {diagnostics.topTables.slice(0, 4).map((t) => (
                      <span
                        key={t.table}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-mono font-bold"
                      >
                        {t.table}: {t.count}x
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 space-y-2.5">
                {diagnostics.alerts.length === 0 ? (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3 text-xs text-emerald-900">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-extrabold">
                        Tidak terdeteksi anomali atau pemborosan kuota Supabase saat ini.
                      </p>
                      <p className="text-[11px] text-emerald-800 mt-0.5">
                        Seluruh sesi aktif berada pada ambang aman (tidak ada tab ganda, tidak ada lonjakan request/egress, dan tidak ada retry error berulang).
                      </p>
                    </div>
                  </div>
                ) : (
                  diagnostics.alerts.map((al) => (
                    <div
                      key={al.id}
                      className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs ${
                        al.severity === 'high'
                          ? 'bg-rose-50 border-rose-200 text-rose-950'
                          : al.severity === 'medium'
                          ? 'bg-amber-50 border-amber-200 text-amber-950'
                          : 'bg-sky-50 border-sky-200 text-sky-950'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            al.severity === 'high'
                              ? 'text-rose-600'
                              : al.severity === 'medium'
                              ? 'text-amber-600'
                              : 'text-sky-600'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="font-extrabold">{al.title}</p>
                          <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">{al.detail}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handlePrefillWarning(
                            al.suggestedWarning,
                            '',
                            al.severity === 'high' ? 'danger' : 'warning'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-[11px] shrink-0 cursor-pointer transition"
                      >
                        Salin ke Pesan Peringatan
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {/* SECTION 3: MANUAL BROADCAST WARNING TO NON-APJ SIDEBAR */}
          {(activeSection === 'all' || activeSection === 'alert') && (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-amber-600" />
                  <h4 className="font-extrabold text-xs sm:text-sm text-slate-900">
                    Pesan Peringatan ke Pengguna (Otomatis Tampil di Sidebar Atas Akun Non-APJ)
                  </h4>
                </div>
                {activeAlert && (
                  <button
                    type="button"
                    onClick={handleRemoveAlert}
                    disabled={isSubmitting}
                    className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Pesan Aktif</span>
                  </button>
                )}
              </div>

              <div className="p-4 space-y-4">
                {activeAlert && (
                  <div className="p-3 rounded-xl bg-slate-900 text-white border border-amber-400/50 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                        Sedang Tayang di Sidebar Atas Non-APJ
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {activeAlert.targetStaffName
                          ? `Khusus: ${activeAlert.targetStaffName}`
                          : 'Semua Petugas Non-APJ'}{' '}
                        · {formatWibClock(activeAlert.createdAt)} WIB
                      </span>
                    </div>
                    <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {activeAlert.message}
                    </p>
                  </div>
                )}

                {feedback && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-bold ${
                      feedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {feedback.text}
                  </div>
                )}

                <form onSubmit={handleSendAlert} className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Target Penerima (Akun Non-APJ)
                      </label>
                      <select
                        value={targetStaffName}
                        onChange={(e) => setTargetStaffName(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white font-semibold text-slate-800 outline-none"
                      >
                        <option value="">Semua Petugas Non-APJ</option>
                        {nonApjStaffOptions.map((name) => (
                          <option key={name} value={name}>
                            Khusus: {name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Tingkat Peringatan
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'warning', label: 'Peringatan', cls: 'bg-amber-500 text-white border-amber-600' },
                            { id: 'danger', label: 'Mendesak', cls: 'bg-rose-600 text-white border-rose-700' },
                            { id: 'info', label: 'Informasi', cls: 'bg-sky-600 text-white border-sky-700' }
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSeverity(opt.id)}
                            className={`py-2 px-2 rounded-xl border font-extrabold text-[11px] cursor-pointer transition ${
                              severity === opt.id
                                ? opt.cls
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Teks Pesan Peringatan (Ketik Manual) *
                    </label>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      placeholder="Contoh: Mohon tutup tab aplikasi yang tidak dipakai dan jangan klik Refresh/Sync berulang kali agar kuota server tetap hemat..."
                      className="w-full p-3 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-slate-900 outline-none focus:ring-2 focus:ring-amber-400"
                    />
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1">
                      <span>
                        Teks ini akan langsung muncul otomatis di bagian atas sidebar akun petugas non-APJ tanpa perlu reload halaman.
                      </span>
                      <span className="font-mono">{messageInput.length}/500</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {activeAlert && (
                      <button
                        type="button"
                        onClick={handleRemoveAlert}
                        disabled={isSubmitting}
                        className="px-4 py-2 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 font-extrabold cursor-pointer transition disabled:opacity-50"
                      >
                        Tarik / Hapus Pesan
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={isSubmitting || !messageInput.trim()}
                      className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-black inline-flex items-center gap-2 shadow-sm cursor-pointer transition"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isSubmitting ? 'Mengirim...' : 'Tayangkan ke Sidebar Non-APJ'}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
