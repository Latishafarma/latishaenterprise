export type SupabaseQuotaMode = 'standar' | 'hemat' | 'ekstrem';

export type HistoryWindowOption = 90 | 180 | 365 | 0; // 0 = Semua Riwayat

export interface SupabaseQuotaSettings {
  mode: SupabaseQuotaMode;
  historyWindowDays: HistoryWindowOption;
  fullHistoryLoadedAt: string | null;
}

export interface EffectiveQuotaPolicy {
  mode: SupabaseQuotaMode;
  historyWindowDays: HistoryWindowOption;
  /** Passive cooldown for active operational domains when switching tabs */
  dynamicTabCooldownMs: number;
  /** Passive cooldown when switching back to Master Obat tab (already hydrated) */
  masterObatTabCooldownMs: number;
  /** Passive cooldown for static/rarely-changing domains (staff, profil, supplier, cabang, feeConfig, promo, mitra, jadwal) */
  staticDomainCooldownMs: number;
  /** Minimum hidden tab duration before passive return-to-tab delta check runs */
  returnHiddenThresholdMs: number;
  /** Passive cooldown for return-to-tab / window focus delta check */
  returnPassiveCooldownMs: number;
  /** Passive cooldown for staff focus/visibility fallback check */
  staffFocusCooldownMs: number;
  /** Cooldown for Buku Kas sub-tab switch check */
  debtSubTabCooldownMs: number;
  /** Delay before pausing Supabase Realtime WebSocket when browser tab is hidden */
  idleRealtimePauseMs: number;
  /** Interval for pending procurement status polling */
  procurementPollIntervalMs: number;
  /** Cooldown when Realtime Broadcast bus is disconnected */
  disconnectedBusCooldownMs: number;
}

export const SUPABASE_QUOTA_SETTINGS_STORAGE_KEY = 'latisha_supabase_quota_settings_v1';
export const SUPABASE_QUOTA_SETTINGS_UPDATED_EVENT = 'latisha_supabase_quota_settings_updated';

const MODE_DEFAULT_HISTORY_DAYS: Record<SupabaseQuotaMode, HistoryWindowOption> = {
  standar: 0,
  hemat: 180,
  ekstrem: 90
};

export const DEFAULT_SUPABASE_QUOTA_SETTINGS: SupabaseQuotaSettings = {
  mode: 'hemat',
  historyWindowDays: 180,
  fullHistoryLoadedAt: null
};

const VALID_MODES: ReadonlySet<string> = new Set(['standar', 'hemat', 'ekstrem']);
const VALID_HISTORY_WINDOWS: ReadonlySet<number> = new Set([0, 90, 180, 365]);

export function getDefaultHistoryWindowForMode(mode: SupabaseQuotaMode): HistoryWindowOption {
  return MODE_DEFAULT_HISTORY_DAYS[mode] ?? 180;
}

export function getSupabaseQuotaSettings(): SupabaseQuotaSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SUPABASE_QUOTA_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SUPABASE_QUOTA_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SUPABASE_QUOTA_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SupabaseQuotaSettings>;
    const mode: SupabaseQuotaMode =
      typeof parsed.mode === 'string' && VALID_MODES.has(parsed.mode)
        ? (parsed.mode as SupabaseQuotaMode)
        : DEFAULT_SUPABASE_QUOTA_SETTINGS.mode;
    const rawDays = Number(parsed.historyWindowDays);
    const historyWindowDays: HistoryWindowOption = VALID_HISTORY_WINDOWS.has(rawDays)
      ? (rawDays as HistoryWindowOption)
      : getDefaultHistoryWindowForMode(mode);
    const fullHistoryLoadedAt =
      typeof parsed.fullHistoryLoadedAt === 'string' && parsed.fullHistoryLoadedAt.trim()
        ? parsed.fullHistoryLoadedAt
        : null;
    return {
      mode,
      historyWindowDays,
      fullHistoryLoadedAt
    };
  } catch {
    return { ...DEFAULT_SUPABASE_QUOTA_SETTINGS };
  }
}

export function saveSupabaseQuotaSettings(
  next: Partial<SupabaseQuotaSettings>,
  options?: { syncHistoryWithMode?: boolean }
): SupabaseQuotaSettings {
  const current = getSupabaseQuotaSettings();
  const mode: SupabaseQuotaMode =
    next.mode && VALID_MODES.has(next.mode) ? next.mode : current.mode;

  let historyWindowDays: HistoryWindowOption = current.historyWindowDays;
  if (next.historyWindowDays !== undefined && VALID_HISTORY_WINDOWS.has(Number(next.historyWindowDays))) {
    historyWindowDays = Number(next.historyWindowDays) as HistoryWindowOption;
  } else if (options?.syncHistoryWithMode && next.mode && next.mode !== current.mode) {
    historyWindowDays = getDefaultHistoryWindowForMode(mode);
  }

  const merged: SupabaseQuotaSettings = {
    mode,
    historyWindowDays,
    fullHistoryLoadedAt:
      next.fullHistoryLoadedAt !== undefined ? next.fullHistoryLoadedAt : current.fullHistoryLoadedAt
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SUPABASE_QUOTA_SETTINGS_STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(
        new CustomEvent(SUPABASE_QUOTA_SETTINGS_UPDATED_EVENT, { detail: merged })
      );
    } catch {
      // ignore storage failure
    }
  }

  return merged;
}

export function markFullHistoryLoadedNow(): SupabaseQuotaSettings {
  return saveSupabaseQuotaSettings({
    fullHistoryLoadedAt: new Date().toISOString()
  });
}

export function getEffectiveQuotaPolicy(
  overrideSettings?: SupabaseQuotaSettings
): EffectiveQuotaPolicy {
  const settings = overrideSettings || getSupabaseQuotaSettings();

  if (settings.mode === 'standar') {
    return {
      mode: 'standar',
      historyWindowDays: settings.historyWindowDays,
      dynamicTabCooldownMs: 90_000, // 1,5 menit
      masterObatTabCooldownMs: 300_000, // 5 menit
      staticDomainCooldownMs: 900_000, // 15 menit
      returnHiddenThresholdMs: 60_000, // 1 menit
      returnPassiveCooldownMs: 90_000, // 1,5 menit
      staffFocusCooldownMs: 300_000, // 5 menit
      debtSubTabCooldownMs: 30_000, // 30 detik
      idleRealtimePauseMs: 90_000, // 1,5 menit
      procurementPollIntervalMs: 60_000, // 1 menit
      disconnectedBusCooldownMs: 45_000
    };
  }

  if (settings.mode === 'ekstrem') {
    return {
      mode: 'ekstrem',
      historyWindowDays: settings.historyWindowDays,
      dynamicTabCooldownMs: 480_000, // 8 menit
      masterObatTabCooldownMs: 1_200_000, // 20 menit
      staticDomainCooldownMs: 7_200_000, // 2 jam (efektif 1x/sesi kecuali ada sinyal broadcast atau sync manual)
      returnHiddenThresholdMs: 300_000, // 5 menit
      returnPassiveCooldownMs: 600_000, // 10 menit
      staffFocusCooldownMs: 1_800_000, // 30 menit
      debtSubTabCooldownMs: 180_000, // 3 menit
      idleRealtimePauseMs: 30_000, // 30 detik
      procurementPollIntervalMs: 240_000, // 4 menit
      disconnectedBusCooldownMs: 180_000
    };
  }

  // Default: 'hemat' (Rekomendasi — hemat kuota optimal tanpa mengganggu live multi-perangkat)
  return {
    mode: 'hemat',
    historyWindowDays: settings.historyWindowDays,
    dynamicTabCooldownMs: 180_000, // 3 menit
    masterObatTabCooldownMs: 600_000, // 10 menit
    staticDomainCooldownMs: 2_700_000, // 45 menit
    returnHiddenThresholdMs: 180_000, // 3 menit
    returnPassiveCooldownMs: 240_000, // 4 menit
    staffFocusCooldownMs: 900_000, // 15 menit
    debtSubTabCooldownMs: 60_000, // 1 menit
    idleRealtimePauseMs: 60_000, // 1 menit
    procurementPollIntervalMs: 120_000, // 2 menit
    disconnectedBusCooldownMs: 90_000
  };
}

/**
 * Returns the configured cold-start history window in days for heavy historical tables
 * (transactions, stock_mutations, medical_records).
 * Returns 0 when user explicitly chose "Semua Riwayat".
 */
export function getConfiguredColdHistoryDays(): number {
  const settings = getSupabaseQuotaSettings();
  return Math.max(0, Number(settings.historyWindowDays || 0));
}
