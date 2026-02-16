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
import type { PineConfig } from './types.js';
import { formatEventForAgent } from './event-formatter.js';
import { removeSession, clearAllSessions } from './session-tracker.js';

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
  // Work log & thinking — background progress
  S2CEvent.SESSION_WORK_LOG_PART,
  S2CEvent.SESSION_WORK_LOG,
  S2CEvent.SESSION_THINKING,
  S2CEvent.SESSION_TASK_PROCESSING,
  S2CEvent.SESSION_ACTION_STATUS,
]);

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

  async start(ctx: GatewayContext): Promise<void> {
    const { config, abortSignal, log } = ctx;
    this.gatewayCtx = ctx;

    this.client = new PineAI({
      accessToken: config.access_token,
      userId: config.user_id,
      baseUrl: config.base_url,
    });

    log?.info('Pine Assistant: connecting...');
    await this.client.connect();
    log?.info('Pine Assistant: connected, ready event received');

    try {
      const { sessions } = await this.client.sessions.list({ limit: 50 });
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

    abortSignal.addEventListener('abort', () => {
      this.aborted = true;
      this.stop();
    });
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

    while (!this.aborted && this.activeSessions.has(sessionId)) {
      try {
        for await (const event of this.client.listen(sessionId)) {
          if (this.aborted) return;

          // Log every raw event from Pine SDK for debugging
          const rawData = event.data as Record<string, unknown> | undefined;
          const rawSnippet = rawData ? JSON.stringify(rawData).slice(0, 300) : '(no data)';
          ctx.log?.info?.(`[openclaw-pine] RAW event: session=${sessionId} type=${event.type} messageId=${event.messageId ?? '-'} data=${rawSnippet}`);

          if (event.type === S2CEvent.SESSION_FORM_TO_USER && event.messageId) {
            this.lastFormMessageId.set(sessionId, event.messageId);
          }

          // Silent events: accumulate as context, don't dispatch
          if (SILENT_EVENT_TYPES.has(event.type)) {
            const snippet = formatEventForAgent(event, sessionId);
            if (snippet) {
              const buf = this.workLogBuffer.get(sessionId) ?? [];
              buf.push(snippet);
              // Keep only the last 20 entries to bound memory
              if (buf.length > 20) buf.splice(0, buf.length - 20);
              this.workLogBuffer.set(sessionId, buf);
            }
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
        if (!this.aborted) {
          ctx.log?.info?.(`[openclaw-pine] listen loop error for ${sessionId}, restarting in 1s: ${(err as Error).message}`);
        }
      }

      if (!this.aborted && this.activeSessions.has(sessionId)) {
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

  getClient(): PineAI | null {
    return this.client;
  }

  stop(): void {
    for (const sid of this.activeSessions) {
      try { this.client?.leaveSession(sid); } catch { /* best effort */ }
    }
    this.activeSessions.clear();
    this.lastFormMessageId.clear();
    this.workLogBuffer.clear();
    clearAllSessions();
    this.client?.disconnect();
    this.client = null;
    this.gatewayCtx = null;
  }
}
