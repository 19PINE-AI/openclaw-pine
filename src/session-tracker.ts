/**
 * Session tracker — maps Pine session IDs to the user's originating channel context.
 *
 * Persisted to a JSON file so the mapping survives gateway restarts.
 * Populated when Pine tools are called from a real user channel (e.g., Telegram).
 * Consumed when Pine events arrive and need to be dispatched with channel metadata.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type UserChannelContext = {
  /** User's OpenClaw session key (e.g., "agent:main:main"). */
  sessionKey: string;
  /** Originating channel provider (e.g., "telegram", "whatsapp"). */
  channel: string;
  /** Outbound target on that channel (e.g., Telegram chat ID). */
  to: string;
  /** Channel account ID. */
  accountId?: string;
  /** Thread ID if applicable. */
  threadId?: string | number;
};

type StoreData = Record<string, UserChannelContext>;

const STORE_PATH = `${process.env.HOME ?? '/tmp'}/.openclaw/pine-session-channels.json`;

/** Read the entire store from disk. */
function loadStore(): StoreData {
  try {
    return JSON.parse(readFileSync(STORE_PATH, 'utf-8')) as StoreData;
  } catch {
    return {};
  }
}

/** Write the entire store to disk. */
function saveStore(data: StoreData): void {
  try {
    mkdirSync(dirname(STORE_PATH), { recursive: true });
    writeFileSync(STORE_PATH, JSON.stringify(data, null, 2));
  } catch {
    // best effort
  }
}

/** Record the user's channel context for a Pine session. */
export function trackSession(pineSessionId: string, ctx: UserChannelContext): void {
  const store = loadStore();
  store[pineSessionId] = ctx;
  saveStore(store);
}

/** Look up the tracked user channel context for a Pine session. */
export function getTrackedChannel(pineSessionId: string): UserChannelContext | undefined {
  const store = loadStore();
  return store[pineSessionId];
}

/** Remove tracking for a Pine session (e.g., on task completion). */
export function removeSession(pineSessionId: string): void {
  const store = loadStore();
  if (pineSessionId in store) {
    delete store[pineSessionId];
    saveStore(store);
  }
}

/** Clear all tracked sessions (e.g., on gateway stop). */
export function clearAllSessions(): void {
  saveStore({});
}

/**
 * Resolve the `lastTo` (outbound target) from the session store for a given session key.
 *
 * The OpenClawPluginToolContext provides `sessionKey` and `messageChannel` but not the
 * outbound target (e.g., Telegram chat ID). This reads it from the session store file.
 */
export function resolveLastTo(
  channelRuntime: {
    session: { resolveStorePath: (storeConfig: unknown, opts: { agentId: string }) => string };
  },
  cfg: Record<string, unknown>,
  toolCtx: { sessionKey?: string; agentId?: string },
): string {
  if (!toolCtx.sessionKey) return '';
  try {
    const sessionCfg = cfg.session as { store?: unknown } | undefined;
    const agentId = toolCtx.agentId ?? 'main';
    const storePath = channelRuntime.session.resolveStorePath(sessionCfg?.store, { agentId });
    const raw = readFileSync(storePath, 'utf-8');
    const store = JSON.parse(raw) as Record<string, {
      deliveryContext?: { to?: string };
      lastTo?: string;
    }>;
    const entry = store[toolCtx.sessionKey];
    return entry?.lastTo ?? entry?.deliveryContext?.to ?? '';
  } catch {
    return '';
  }
}
