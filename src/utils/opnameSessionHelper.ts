import { demoGetItem, demoSetItem } from './demoSandbox';

export const OPNAME_SESSION_DURATION_MINUTES = 30;
export const OPNAME_SESSION_DURATION_MS = OPNAME_SESSION_DURATION_MINUTES * 60 * 1000; // 30 menit per sesi
export const OPNAME_SESSIONS_STORAGE_KEY = 'latisha_opname_sessions_by_officer';
export const OPNAME_COUNTS_STORAGE_KEY = 'latisha_opname_counts_by_officer';
export const OPNAME_SESSION_UPDATED_EVENT = 'latisha:opname-session-updated';

export type OpnameSessionStatus = 'IDLE' | 'ACTIVE' | 'LOCKED_TIMEOUT';

export interface OfficerOpnameSession {
  status: OpnameSessionStatus;
  startedAtIso: string | null;
  expiresAtMs: number | null;
  lockedAtIso?: string | null;
  lockedReason?: 'TIMEOUT' | null;
  frozenRemainingMs?: number | null;
}

export const DEFAULT_IDLE_OPNAME_SESSION: OfficerOpnameSession = {
  status: 'IDLE',
  startedAtIso: null,
  expiresAtMs: null,
  lockedAtIso: null,
  lockedReason: null,
  frozenRemainingMs: null
};

export const formatCountdownMMSS = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const formatDeviceTimeHMS = (iso: string | null): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d
    .toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    .replace(/\./g, ':');
};

export const loadOfficerOpnameSessions = (): Record<string, OfficerOpnameSession> => {
  try {
    const saved = demoGetItem(OPNAME_SESSIONS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        const normalized: Record<string, OfficerOpnameSession> = {};
        Object.entries(parsed).forEach(([key, rawVal]) => {
          if (!rawVal || typeof rawVal !== 'object') return;
          const sess = rawVal as Omit<OfficerOpnameSession, 'status' | 'lockedReason'> & {
            status?: string;
            lockedReason?: string | null;
          };
          if (sess.status === 'LOCKED_QUOTA' || sess.lockedReason === 'QUOTA') {
            const expired = sess.expiresAtMs !== null && sess.expiresAtMs !== undefined && now >= sess.expiresAtMs;
            normalized[key] = expired
              ? {
                  ...sess,
                  status: 'LOCKED_TIMEOUT',
                  lockedReason: 'TIMEOUT',
                  frozenRemainingMs: 0
                }
              : {
                  ...sess,
                  status: 'ACTIVE',
                  lockedAtIso: null,
                  lockedReason: null,
                  frozenRemainingMs: null
                };
          } else {
            normalized[key] = sess as OfficerOpnameSession;
          }
        });
        return normalized;
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return {};
};

export const saveOfficerOpnameSessions = (
  sessions: Record<string, OfficerOpnameSession>
): void => {
  try {
    demoSetItem(OPNAME_SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(OPNAME_SESSION_UPDATED_EVENT));
    }
  } catch {
    // ignore storage quota errors
  }
};
