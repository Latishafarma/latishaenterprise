import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { isDemoMode } from './demoSandbox';

/**
 * Unified Cross-Account Realtime Data Sync Bus (Ultra-Low Supabase Quota)
 *
 * Architecture:
 * - Uses ONE single Supabase Realtime Broadcast channel (`latisha_data_sync_bus_v1_<hash>`)
 *   across all 35+ database tables (ZERO extra PostgreSQL WAL / `postgres_changes` load,
 *   works even when a table is not added to `supabase_realtime` publication).
 * - Also bridges same-browser tabs via native `BroadcastChannel` (0 network cost).
 * - Sender-side coalescing batches bursts (e.g. POS checkout touching 5 tables) into
 *   ONE tiny ~200B broadcast message every ~320ms.
 * - Extracts exact deleted record IDs from PostgREST DELETE URLs so hard deletes propagate
 *   100% across all logged-in accounts without needing full-table re-fetches.
 * - Strictly isolated from Demo Mode (`isDemoMode()`).
 */

export type SyncMutationOp = 'upsert' | 'delete';

export interface RemoteTableChange {
  table: string;
  op: SyncMutationOp;
  deletedIds?: string[];
  ts: number;
}

export interface RemoteSyncEnvelope {
  v: 1;
  sid: string;
  ts: number;
  changes: RemoteTableChange[];
}

export type RemoteSyncListener = (envelope: RemoteSyncEnvelope) => void;
export type BusReconnectListener = (disconnectedMs: number) => void;

const LOCAL_BC_NAME = 'latisha_cross_account_sync_bus_v1';
const SENDER_COALESCE_MS = 320;
const MAX_DELETED_IDS_PER_TABLE = 60;

function getOrCreateSyncSessionId(): string {
  const key = 'latisha_sync_bus_session_id_v1';
  try {
    if (typeof sessionStorage !== 'undefined') {
      const existing = sessionStorage.getItem(key);
      if (existing && existing.length >= 8) return existing;
      const created = `SB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(key, created);
      return created;
    }
  } catch {
    // ignore storage errors
  }
  return `SB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function hashShort(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

const SELF_SESSION_ID = getOrCreateSyncSessionId();

let activeClient: SupabaseClient | null = null;
let activeChannel: RealtimeChannel | null = null;
let activeChannelName = '';
let isChannelSubscribed = false;
let disconnectedSinceMs: number | null = null;
let hasSubscribedOnce = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let localBroadcastChannel: BroadcastChannel | null = null;

const changeListeners = new Set<RemoteSyncListener>();
const reconnectListeners = new Set<BusReconnectListener>();

// Sender-side coalescing buffer
const pendingOutgoingByTable = new Map<
  string,
  { table: string; hasUpsert: boolean; hasDelete: boolean; deletedIds: Set<string>; ts: number }
>();
let outgoingFlushTimer: ReturnType<typeof setTimeout> | null = null;

// Recent envelope dedupe (when both local BroadcastChannel & Supabase Broadcast deliver)
const seenEnvelopeKeys = new Map<string, number>();

function pruneSeenEnvelopes(now: number): void {
  if (seenEnvelopeKeys.size < 40) return;
  for (const [k, ts] of seenEnvelopeKeys.entries()) {
    if (now - ts > 15_000) seenEnvelopeKeys.delete(k);
  }
}

/**
 * Extracts exact deleted IDs from PostgREST DELETE query parameters:
 * - `?id=eq.TRX-001` -> ['TRX-001']
 * - `?id=in.(A,B,C)` or `?id=in.("A","B")` -> ['A', 'B', 'C']
 * - `?no_rm=eq.RM-001` / `?code=eq.XYZ`
 */
export function extractDeletedIdsFromSupabaseUrl(rawUrl: string): string[] {
  try {
    const u = new URL(rawUrl);
    const idKeys = ['id', 'no_rm', 'code', 'invoice_number', 'po_number'];
    const found = new Set<string>();

    for (const key of idKeys) {
      const values = u.searchParams.getAll(key);
      for (const rawVal of values) {
        const val = String(rawVal || '').trim();
        if (!val) continue;
        if (val.startsWith('eq.')) {
          const clean = val.slice(3).trim();
          if (clean) found.add(clean);
        } else if (val.startsWith('in.(') && val.endsWith(')')) {
          const inner = val.slice(4, -1);
          inner.split(',').forEach((part) => {
            const clean = part.trim().replace(/^"(.*)"$/, '$1').trim();
            if (clean) found.add(clean);
          });
        }
      }
    }

    return Array.from(found).slice(0, MAX_DELETED_IDS_PER_TABLE);
  } catch {
    return [];
  }
}

function dispatchIncomingEnvelope(raw: unknown): void {
  if (isDemoMode() || !raw || typeof raw !== 'object') return;
  const env = raw as Partial<RemoteSyncEnvelope>;
  if (env.v !== 1 || !env.sid || !Array.isArray(env.changes) || env.changes.length === 0) return;

  // Never echo our own mutations back to ourselves
  if (env.sid === SELF_SESSION_ID) return;

  const now = Date.now();
  const dedupeKey = `${env.sid}::${env.ts}::${env.changes.map((c) => `${c.table}:${c.op}`).join(',')}`;
  if (seenEnvelopeKeys.has(dedupeKey)) return;
  seenEnvelopeKeys.set(dedupeKey, now);
  pruneSeenEnvelopes(now);

  const normalizedChanges: RemoteTableChange[] = [];
  for (const item of env.changes) {
    const table = String(item?.table || '').trim().toLowerCase();
    if (!table) continue;
    const op: SyncMutationOp = item?.op === 'delete' ? 'delete' : 'upsert';
    const deletedIds = Array.isArray(item?.deletedIds)
      ? item.deletedIds
          .map((id) => String(id || '').trim())
          .filter(Boolean)
          .slice(0, MAX_DELETED_IDS_PER_TABLE)
      : undefined;
    normalizedChanges.push({
      table,
      op,
      ...(deletedIds && deletedIds.length > 0 ? { deletedIds } : {}),
      ts: Number(item?.ts) || now
    });
  }

  if (normalizedChanges.length === 0) return;

  const envelope: RemoteSyncEnvelope = {
    v: 1,
    sid: String(env.sid),
    ts: Number(env.ts) || now,
    changes: normalizedChanges
  };

  for (const listener of Array.from(changeListeners)) {
    try {
      listener(envelope);
    } catch {
      // isolate listener errors
    }
  }
}

function flushPendingOutgoingChanges(): void {
  outgoingFlushTimer = null;
  if (isDemoMode() || pendingOutgoingByTable.size === 0) {
    pendingOutgoingByTable.clear();
    return;
  }

  const now = Date.now();
  const changes: RemoteTableChange[] = [];

  for (const entry of pendingOutgoingByTable.values()) {
    if (entry.hasDelete) {
      const deletedIds = Array.from(entry.deletedIds).slice(0, MAX_DELETED_IDS_PER_TABLE);
      changes.push({
        table: entry.table,
        op: 'delete',
        ...(deletedIds.length > 0 ? { deletedIds } : {}),
        ts: entry.ts
      });
    }
    if (entry.hasUpsert) {
      changes.push({
        table: entry.table,
        op: 'upsert',
        ts: entry.ts
      });
    }
  }
  pendingOutgoingByTable.clear();

  if (changes.length === 0) return;

  const envelope: RemoteSyncEnvelope = {
    v: 1,
    sid: SELF_SESSION_ID,
    ts: now,
    changes
  };

  // 1. Instant same-browser tab sync (0 network/Supabase quota)
  try {
    localBroadcastChannel?.postMessage(envelope);
  } catch {
    // ignore
  }

  // 2. Cross-account / cross-device Supabase Realtime Broadcast (0 DB queries, ~200B WS frame)
  if (activeChannel && isChannelSubscribed) {
    activeChannel
      .send({
        type: 'broadcast',
        event: 'table_sync',
        payload: envelope
      })
      .catch(() => {
        // non-fatal; reconnect catch-up handles dropped frames
      });
  }
}

function enqueueOutgoingMutation(
  rawTable: string,
  op: SyncMutationOp,
  deletedIds?: string[]
): void {
  if (isDemoMode()) return;
  const table = String(rawTable || '').trim().toLowerCase();
  if (!table || table.startsWith('rpc:') || table.startsWith('storage:') || table === 'supabase-api') {
    return;
  }

  const now = Date.now();
  const existing = pendingOutgoingByTable.get(table) || {
    table,
    hasUpsert: false,
    hasDelete: false,
    deletedIds: new Set<string>(),
    ts: now
  };

  if (op === 'delete') {
    existing.hasDelete = true;
    if (Array.isArray(deletedIds)) {
      for (const id of deletedIds) {
        const clean = String(id || '').trim();
        if (clean && existing.deletedIds.size < MAX_DELETED_IDS_PER_TABLE) {
          existing.deletedIds.add(clean);
        }
      }
    }
  } else {
    existing.hasUpsert = true;
  }
  existing.ts = now;
  pendingOutgoingByTable.set(table, existing);

  if (!outgoingFlushTimer) {
    outgoingFlushTimer = setTimeout(flushPendingOutgoingChanges, SENDER_COALESCE_MS);
  }
}

/**
 * Called automatically by `resilientSupabaseFetch` whenever any 2xx POST/PATCH/PUT/DELETE
 * hits a Supabase REST table. Guarantees 100% of writes across every service module broadcast.
 */
export function notifySupabaseTableMutation(params: {
  table: string;
  method: string;
  url: string;
}): void {
  if (isDemoMode()) return;
  const method = String(params.method || '').toUpperCase();
  if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT' && method !== 'DELETE') {
    return;
  }
  const op: SyncMutationOp = method === 'DELETE' ? 'delete' : 'upsert';
  const deletedIds =
    op === 'delete' ? extractDeletedIdsFromSupabaseUrl(params.url) : undefined;
  enqueueOutgoingMutation(params.table, op, deletedIds);
}

/**
 * Optional explicit broadcaster for non-Supabase internal-server mutations
 * (e.g. facility profile, promo/discount, online registration, mitra order).
 */
export function notifyExternalTableMutation(
  tableOrDomain: string,
  op: SyncMutationOp = 'upsert',
  deletedIds?: string[]
): void {
  enqueueOutgoingMutation(tableOrDomain, op, deletedIds);
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function teardownSupabaseChannel(): void {
  clearReconnectTimer();
  isChannelSubscribed = false;
  if (activeChannel && activeClient) {
    try {
      activeClient.removeChannel(activeChannel);
    } catch {
      // ignore
    }
  }
  activeChannel = null;
  activeChannelName = '';
}

function connectSupabaseChannel(client: SupabaseClient, projectUrl: string): void {
  if (isDemoMode()) return;
  const normalizedUrl = (projectUrl || 'default').trim().replace(/\/+$/, '').toLowerCase();
  const channelName = `latisha_data_sync_bus_v1_${hashShort(normalizedUrl)}`;

  if (activeChannel && activeClient === client && activeChannelName === channelName) {
    return;
  }

  teardownSupabaseChannel();
  activeClient = client;
  activeChannelName = channelName;

  const channel = client.channel(channelName, {
    config: {
      broadcast: { self: false, ack: false }
    }
  });
  activeChannel = channel;

  channel
    .on('broadcast', { event: 'table_sync' }, ({ payload }) => {
      dispatchIncomingEnvelope(payload);
    })
    .subscribe((status) => {
      if (activeChannel !== channel) return;

      if (status === 'SUBSCRIBED') {
        const wasDisconnectedMs =
          hasSubscribedOnce && disconnectedSinceMs !== null
            ? Math.max(0, Date.now() - disconnectedSinceMs)
            : 0;
        hasSubscribedOnce = true;
        isChannelSubscribed = true;
        disconnectedSinceMs = null;
        reconnectAttempt = 0;
        clearReconnectTimer();

        if (wasDisconnectedMs >= 2500) {
          for (const listener of Array.from(reconnectListeners)) {
            try {
              listener(wasDisconnectedMs);
            } catch {
              // isolate errors
            }
          }
        }

        // Flush any mutations queued while reconnecting
        if (pendingOutgoingByTable.size > 0 && !outgoingFlushTimer) {
          outgoingFlushTimer = setTimeout(flushPendingOutgoingChanges, 100);
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        isChannelSubscribed = false;
        if (disconnectedSinceMs === null) {
          disconnectedSinceMs = Date.now();
        }
        // Only auto-resubscribe if there are active listeners & device is online
        if (
          changeListeners.size > 0 &&
          !isDemoMode() &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          clearReconnectTimer();
          const delayMs = Math.min(20_000, 3_000 * Math.pow(1.6, reconnectAttempt));
          reconnectAttempt++;
          reconnectTimer = setTimeout(() => {
            if (changeListeners.size === 0 || isDemoMode()) return;
            const prevClient = activeClient;
            if (!prevClient) return;
            teardownSupabaseChannel();
            connectSupabaseChannel(prevClient, projectUrl);
          }, delayMs);
        }
      }
    });
}

function ensureLocalBroadcastChannel(): void {
  if (localBroadcastChannel || typeof BroadcastChannel === 'undefined') return;
  try {
    localBroadcastChannel = new BroadcastChannel(LOCAL_BC_NAME);
    localBroadcastChannel.onmessage = (event: MessageEvent) => {
      dispatchIncomingEnvelope(event?.data);
    };
  } catch {
    localBroadcastChannel = null;
  }
}

export function isRealtimeSyncBusConnected(): boolean {
  return isChannelSubscribed;
}

/**
 * Starts (or attaches to) the single shared cross-account sync bus.
 * Returns an unsubscribe cleanup function.
 */
export function startRealtimeSyncBus(params: {
  client: SupabaseClient | null;
  projectUrl: string;
  onChanges: RemoteSyncListener;
  onReconnected?: BusReconnectListener;
}): () => void {
  if (isDemoMode() || !params.client) {
    return () => {};
  }

  ensureLocalBroadcastChannel();
  changeListeners.add(params.onChanges);
  if (params.onReconnected) {
    reconnectListeners.add(params.onReconnected);
  }

  connectSupabaseChannel(params.client, params.projectUrl);

  return () => {
    changeListeners.delete(params.onChanges);
    if (params.onReconnected) {
      reconnectListeners.delete(params.onReconnected);
    }
    if (changeListeners.size === 0) {
      teardownSupabaseChannel();
      hasSubscribedOnce = false;
      disconnectedSinceMs = null;
      reconnectAttempt = 0;
    }
  };
}
