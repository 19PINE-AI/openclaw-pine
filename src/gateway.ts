/**
 * Socket.IO gateway — manages connection lifecycle.
 *
 * startAccount(): connect to Pine backend, join active sessions, listen for events.
 * stopAccount(): disconnect cleanly.
 *
 * The gateway re-enters the listen loop when it exits (e.g., after waiting_input)
 * to catch subsequent events during multi-interaction flows.
 */

import {
  PineAI,
  S2CEvent,
  type ChatEvent,
} from 'pine-assistant';
import { DEFAULT_READY_TIMEOUT_MS, type PineConfig } from './types.js';
import { formatEventForAgent } from './event-formatter.js';
import { removeSession } from './session-tracker.js';

export interface GatewayContext {
  config: PineConfig;
  abortSignal: AbortSignal;
  dispatchToAgent: (sessionKey: string, text: string) => Promise<void>;
  log?: { info: (msg: string) => void; error: (msg: string) => void; debug?: (msg: string) => void };
}

/**
 * Silent event types — accumulated as background context, not dispatched.
 * The event-formatter still produces text for these (for the work log buffer);
 * it returns null for events that should be fully ignored.
 */
const SILENT_EVENT_TYPES: Set<string> = new Set([
  // Work log & thinking — background progress (not dispatched)
  // Note: SESSION_WORK_LOG_PART is handled separately above — dispatched when
  // it contains user-facing text, silenced when empty.
  S2CEvent.SESSION_WORK_LOG,
  S2CEvent.SESSION_THINKING,
  S2CEvent.SESSION_TASK_PROCESSING,
  S2CEvent.SESSION_ACTION_STATUS,
]);

/**
 * Settle with `promise`, or resolve early once `signal` aborts so shutdown never
 * waits out the SDK's ready timeout. A late rejection is swallowed.
 */
function untilAborted(promise: Promise<void>, signal: AbortSignal): Promise<void> {
  promise.catch(() => { /* observed via race below, or irrelevant after abort */ });
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => resolve();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

/** Resolve when `signal` aborts (immediately if it already has). */
export function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

export class PineGateway {
  private client: PineAI | null = null;
  private activeSessions = new Set<string>();
  private aborted = false;
  /** Track the last form message_id per session for form responses. */
  private lastFormMessageId = new Map<string, string>();
  /** Accumulated work log entries per session — attached as context on next actionable event. */
  private workLogBuffer = new Map<string, string[]>();
  /** Store the gateway context for later use (joining new sessions from tools). */
  private gatewayCtx: GatewayContext | null = null;
  /** Dedup set for notification-fetched messages to avoid double dispatch. */
  private dispatchedNotifs = new Set<string>();
  /** Bumped on every stop() so listen loops from an earlier connection exit. */
  private generation = 0;

  async start(ctx: GatewayContext): Promise<void> {
    const { config, abortSignal, log } = ctx;
    if (abortSignal.aborted) return;

    // The host may restart an account without calling stopAccount first. Never
    // keep two sockets (or two sets of listeners) for the same gateway.
    if (this.client) this.stop();
    this.aborted = false;
    this.gatewayCtx = ctx;

    const client = new PineAI({
      accessToken: config.access_token,
      userId: config.user_id,
      baseUrl: config.base_url,
      readyTimeout: config.ready_timeout_ms ?? DEFAULT_READY_TIMEOUT_MS,
    });
    this.client = client;

    // Only tear down the client this run created: a stale signal from an
    // earlier run must not disconnect a newer one.
    const onAbort = () => {
      if (this.client !== client) return;
      this.aborted = true;
      this.stop();
    };
    abortSignal.addEventListener('abort', onAbort, { once: true });

    log?.info('Pine Assistant: connecting...');
    try {
      await untilAborted(client.connect(), abortSignal);
    } catch (err) {
      abortSignal.removeEventListener('abort', onAbort);
      // Release the socket: on connect_error socket.io would otherwise keep
      // reconnecting in the background after we report the failure.
      if (this.client === client) this.stop();
      else client.disconnect();
      throw err;
    }
    if (this.client !== client) return; // aborted or superseded while connecting
    log?.info('Pine Assistant: connected, ready event received');

    try {
      const { sessions } = await client.sessions.list({ limit: 50 });
      const active = sessions.filter((s) =>
        ['chat', 'task_ready', 'task_processing', 'task_interrupted'].includes(s.state),
      );
      for (const s of active) {
        await this.joinSession(s.id);
      }
      log?.info(`Pine Assistant: joined ${active.length} active sessions`);
    } catch (err) {
      log?.error(`Pine Assistant: failed to list/join sessions: ${(err as Error).message}`);
    }
  }

  async joinSession(sessionId: string): Promise<void> {
    if (!this.client || !this.gatewayCtx || this.activeSessions.has(sessionId)) return;
    this.activeSessions.add(sessionId);

    try {
      await this.client.joinSession(sessionId);
    } catch (err) {
      this.gatewayCtx.log?.error(`Pine Assistant: failed to join session ${sessionId}: ${(err as Error).message}`);
      this.activeSessions.delete(sessionId);
      return;
    }

    this.listenSessionLoop(sessionId).catch((err) => {
      if (!this.aborted) {
        this.gatewayCtx?.log?.error(`Pine Assistant: listener error for ${sessionId}: ${(err as Error).message}`);
      }
    });
  }

  private async listenSessionLoop(sessionId: string): Promise<void> {
    if (!this.client || !this.gatewayCtx) return;
    const sessionKey = `openclaw-pine:${sessionId}`;
    const ctx = this.gatewayCtx;
    const generation = this.generation;
    const isCurrent = () => !this.aborted && this.generation === generation;

    while (isCurrent() && this.activeSessions.has(sessionId)) {
      try {
        const client = this.client;
        if (!client) return;
        for await (const event of client.listen(sessionId)) {
          if (!isCurrent()) return;

          // Log every raw event from Pine SDK for debugging
          const rawData = event.data as Record<string, unknown> | undefined;
          const rawSnippet = rawData ? JSON.stringify(rawData).slice(0, 300) : '(no data)';
          ctx.log?.info?.(`[openclaw-pine] RAW event: session=${sessionId} type=${event.type} messageId=${event.messageId ?? '-'} data=${rawSnippet}`);

          if (event.type === S2CEvent.SESSION_FORM_TO_USER && event.messageId) {
            this.lastFormMessageId.set(sessionId, event.messageId);
          }

          // work_log_part with substantive text → dispatch as user-facing update.
          // Pine sends important status messages ("I'm calling now", "message delivered")
          // as work_log_part events, not session:text. Only dispatch if text is non-empty.
          if (event.type === S2CEvent.SESSION_WORK_LOG_PART) {
            const partText = ((rawData?.text as string) ?? '').trim();
            if (partText.length > 0) {
              ctx.log?.info?.(`[openclaw-pine] work_log_part with text for ${sessionId}: ${partText.slice(0, 100)}`);
              await ctx.dispatchToAgent(sessionKey, partText);
            }
            continue;
          }

          // Silent events: don't dispatch
          if (SILENT_EVENT_TYPES.has(event.type)) {
            continue;
          }

          // Suppress task_ready state — don't dispatch it to the agent.
          // The billing event (SESSION_TASK_READY or SESSION_REWARD) follows within
          // seconds and is the one the agent should act on. Dispatching task_ready
          // causes the agent to call pine_task_start prematurely.
          if (event.type === S2CEvent.SESSION_STATE) {
            const stateContent = (event.data as Record<string, unknown>)?.content as string;
            if (stateContent === 'task_ready') {
              ctx.log?.info?.(`[openclaw-pine] suppressing task_ready state for ${sessionId} (waiting for billing event)`);
              continue;
            }
          }

          // Handle notification:new_message — the Socket.IO stream sometimes
          // misses actual session:text / session:three_way_call events, but Pine
          // still sends a notification. Fetch the message content and dispatch it.
          const eventType = event.type as string;
          if (eventType === 'notification:new_message') {
            const notifMessageId = (rawData?.message_id as string) ?? event.messageId ?? '';
            const notifRole = (rawData?.role as string) ?? '';
            if (notifRole === 'agent' && notifMessageId && this.client) {
              ctx.log?.info?.(`[openclaw-pine] notification:new_message for ${sessionId}, fetching messageId=${notifMessageId}`);
              try {
                const history = await this.client.getHistory(sessionId, { max_messages: 5, order: 'desc' });
                for (const msg of history.messages) {
                  const msgId = (msg as Record<string, unknown>).message_id as string | undefined
                    ?? ((msg as Record<string, unknown>).metadata as Record<string, unknown>)?.message_id as string | undefined;
                  const payload = (msg as Record<string, unknown>).payload as Record<string, unknown> | undefined;
                  const msgType = payload?.type as string ?? (msg as Record<string, unknown>).type as string ?? '';
                  const content = payload?.data as Record<string, unknown> | undefined;

                  // Only dispatch text and three-way call messages we haven't seen
                  if (
                    (msgType === 'session:text' || msgType === 'session:three_way_call') &&
                    content?.content &&
                    typeof content.content === 'string'
                  ) {
                    const dedupKey = `notif:${sessionId}:${msgId ?? notifMessageId}`;
                    if (!this.dispatchedNotifs.has(dedupKey)) {
                      this.dispatchedNotifs.add(dedupKey);
                      const dispatchText = msgType === 'session:three_way_call'
                        ? `[Three-way call] ${content.content} ${content.caller_id_number ? `Caller: ${content.caller_id_number}.` : ''} Answer your phone.`
                        : content.content;
                      ctx.log?.info?.(`[openclaw-pine] dispatching from notification: type=${msgType} text=${dispatchText.slice(0, 100)}`);
                      await ctx.dispatchToAgent(sessionKey, dispatchText);
                    }
                    break;
                  }
                }
              } catch (err) {
                ctx.log?.info?.(`[openclaw-pine] notification fetch failed: ${(err as Error).message}`);
              }
            }
            continue;
          }

          // Actionable event: format and dispatch.
          const text = formatEventForAgent(event, sessionId);
          if (text) {
            this.workLogBuffer.delete(sessionId);
            await ctx.dispatchToAgent(sessionKey, text);
          }

          if (event.type === S2CEvent.SESSION_STATE) {
            const state = (event.data as Record<string, unknown>)?.content as string;
            if (state === 'task_finished' || state === 'task_cancelled' || state === 'task_stale') {
              this.workLogBuffer.delete(sessionId);
              this.activeSessions.delete(sessionId);
              removeSession(sessionId);
              return;
            }
          }
        }
      } catch (err) {
        if (isCurrent()) {
          ctx.log?.info?.(`[openclaw-pine] listen loop error for ${sessionId}, restarting in 1s: ${(err as Error).message}`);
        }
      }

      if (isCurrent() && this.activeSessions.has(sessionId)) {
        ctx.log?.info?.(`[openclaw-pine] listen iterator ended for ${sessionId}, re-entering in 1s`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  getLastFormMessageId(sessionId: string): string {
    return this.lastFormMessageId.get(sessionId) ?? '0';
  }

  sendMessage(sessionId: string, content: string, opts?: { attachments?: unknown[] }): void {
    if (!this.client) throw new Error('Pine Assistant not connected');
    this.client.sendMessage(sessionId, content, opts);
  }

  sendFormResponse(sessionId: string, messageId: string, formData: Record<string, unknown>): void {
    const mid = messageId !== '0' ? messageId : this.getLastFormMessageId(sessionId);
    this.client?.sendFormResponse(sessionId, mid, formData);
  }

  sendAuthConfirmation(sessionId: string, messageId: string, data: Record<string, unknown>): void {
    this.client?.sendAuthConfirmation(sessionId, messageId, data);
  }

  sendLocationResponse(sessionId: string, messageId: string, lat: string, lng: string): void {
    this.client?.sendLocationResponse(sessionId, messageId, lat, lng);
  }

  sendLocationSelection(sessionId: string, messageId: string, places: Record<string, unknown>[]): void {
    this.client?.sendLocationSelection(sessionId, messageId, places);
  }

  getClient(): PineAI | null {
    return this.client;
  }

  stop(): void {
    this.generation++;
    for (const sid of this.activeSessions) {
      try { this.client?.leaveSession(sid); } catch { /* best effort */ }
    }
    this.activeSessions.clear();
    this.lastFormMessageId.clear();
    this.workLogBuffer.clear();
    this.dispatchedNotifs.clear();
    // Do NOT clear session-to-channel mappings here — they must survive restarts
    // so events from active Pine sessions can still route to the user's channel.
    // Individual sessions are cleaned up by removeSession() on terminal states.
    this.client?.disconnect();
    this.client = null;
    this.gatewayCtx = null;
  }
}
