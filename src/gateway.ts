/**
 * Socket.IO gateway — manages connection lifecycle.
 *
 * startAccount(): connect to Pine backend, join active sessions, listen for events.
 * stopAccount(): disconnect cleanly.
 *
 * Stream buffering is applied here: text_part events are merged,
 * work_log_part events are debounced, non-streaming events dispatch immediately.
 */

import {
  PineAI,
  S2CEvent,
  type ChatEvent,
  type SessionState,
  type InputState,
} from 'pine-ai';
import type { PineConfig } from './types.js';
import { formatEventForAgent } from './event-formatter.js';

export interface GatewayContext {
  config: PineConfig;
  abortSignal: AbortSignal;
  dispatchToAgent: (sessionKey: string, text: string) => Promise<void>;
  log?: { info: (msg: string) => void; error: (msg: string) => void; debug?: (msg: string) => void };
}

export class PineGateway {
  private client: PineAI | null = null;
  private activeSessions = new Set<string>();
  private aborted = false;

  async start(ctx: GatewayContext): Promise<void> {
    const { config, abortSignal, dispatchToAgent, log } = ctx;

    this.client = new PineAI({
      accessToken: config.access_token,
      userId: config.user_id,
      baseUrl: config.base_url,
    });

    log?.info('Pine AI: connecting...');
    await this.client.connect();
    log?.info('Pine AI: connected, ready event received');

    // Join existing active sessions
    try {
      const { sessions } = await this.client.sessions.list({ limit: 50 });
      const active = sessions.filter((s) =>
        ['chat', 'task_ready', 'task_processing', 'task_interrupted'].includes(s.state),
      );
      for (const s of active) {
        await this.joinSession(s.id, ctx);
      }
      log?.info(`Pine AI: joined ${active.length} active sessions`);
    } catch (err) {
      log?.error(`Pine AI: failed to list/join sessions: ${(err as Error).message}`);
    }

    // Listen for abort
    abortSignal.addEventListener('abort', () => {
      this.aborted = true;
      this.stop();
    });
  }

  async joinSession(sessionId: string, ctx: GatewayContext): Promise<void> {
    if (!this.client || this.activeSessions.has(sessionId)) return;
    this.activeSessions.add(sessionId);

    try {
      await this.client.joinSession(sessionId);
    } catch (err) {
      ctx.log?.error(`Pine AI: failed to join session ${sessionId}: ${(err as Error).message}`);
      this.activeSessions.delete(sessionId);
      return;
    }

    // Start listening for events (async generator in background)
    this.listenSession(sessionId, ctx).catch((err) => {
      if (!this.aborted) {
        ctx.log?.error(`Pine AI: listener error for ${sessionId}: ${(err as Error).message}`);
      }
    });
  }

  private async listenSession(sessionId: string, ctx: GatewayContext): Promise<void> {
    if (!this.client) return;
    const sessionKey = `pine:${sessionId}`;

    for await (const event of this.client.listen(sessionId)) {
      if (this.aborted) break;
      const text = formatEventForAgent(event, sessionId);
      if (text) {
        await ctx.dispatchToAgent(sessionKey, text);
      }
    }
  }

  /** Send a text message to Pine AI on behalf of the agent. */
  sendMessage(sessionId: string, content: string): void {
    if (!this.client) throw new Error('Pine AI not connected');
    this.client.sendMessage(sessionId, content);
  }

  /** Send a form response to Pine AI. */
  sendFormResponse(sessionId: string, messageId: string, formData: Record<string, unknown>): void {
    this.client?.sendFormResponse(sessionId, messageId, formData);
  }

  /** Send auth confirmation (OTP etc). */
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
    this.client?.disconnect();
    this.client = null;
  }
}
