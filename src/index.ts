/**
 * openclaw-pine — Channel plugin for Pine Assistant.
 *
 * Registers Pine Assistant as a channel (like Telegram). The plugin maintains a persistent
 * Socket.IO connection, receives Pine Assistant events (questions, forms, work logs, state
 * changes), and routes them as inbound messages to the OpenClaw agent.
 *
 * The agent responds through the channel, and the outbound adapter sends responses
 * back to Pine Assistant via Socket.IO.
 *
 * Lifecycle tools: pine_create_session, pine_task_start, pine_task_stop, pine_sessions
 * Auth tools: pine_auth_request, pine_auth_verify
 */

import { PineGateway } from './gateway.js';
import { registerTools } from './tools.js';
import { registerAuthTools, registerAuthCommands } from './auth.js';
import { resolvePineConfig } from './types.js';

const gateway = new PineGateway();

export default function register(api: any) {
  // Register lifecycle tools
  registerTools(api, gateway);

  // Register auth tools (conversational flow — primary)
  registerAuthTools(api);

  // Register CLI commands for authentication (manual fallback)
  registerAuthCommands(api);

  // Register Pine Assistant as a channel
  api.registerChannel?.({
    plugin: {
      id: 'pine',
      meta: {
        label: 'Pine Assistant',
        icon: '🌲',
      },
      capabilities: {
        chatTypes: ['direct'],
        media: false,
        reactions: false,
        threads: false,
        polls: false,
      },
      config: {
        listAccountIds: (cfg: Record<string, unknown>) => {
          // Check channels.pine (standard channel config)
          const channels = cfg.channels as Record<string, unknown> | undefined;
          const pine = channels?.pine as Record<string, unknown> | undefined;
          if (pine?.accounts) return Object.keys(pine.accounts as Record<string, unknown>);
          if (pine?.access_token) return ['default'];

          // Fallback: check plugins.entries.openclaw-pine.config
          const plugins = cfg.plugins as Record<string, unknown> | undefined;
          const entries = plugins?.entries as Record<string, unknown> | undefined;
          const pluginEntry = entries?.['openclaw-pine'] as Record<string, unknown> | undefined;
          const pluginConfig = pluginEntry?.config as Record<string, unknown> | undefined;
          if (pluginConfig?.access_token) return ['default'];

          return [];
        },
        resolveAccount: (cfg: Record<string, unknown>, accountId?: string) => {
          return resolvePineConfig(cfg, accountId ?? undefined);
        },
        isConfigured: (account: { access_token?: string }) => Boolean(account?.access_token?.trim()),
        describeAccount: (account: { access_token?: string; user_id?: string }) => ({
          configured: Boolean(account?.access_token),
          enabled: Boolean(account?.access_token),
        }),
      },
      gateway: {
        startAccount: async (ctx: {
          cfg: Record<string, unknown>;
          accountId: string;
          account: { access_token: string; user_id: string; base_url?: string };
          runtime: unknown;
          abortSignal: AbortSignal;
          log?: { info: (msg: string) => void; error: (msg: string) => void };
        }) => {
          const config = ctx.account;

          // dispatchToAgent: route inbound Pine Assistant events to the OpenClaw agent.
          // Uses dynamic import() for OpenClaw internals — these modules only exist
          // at runtime inside the OpenClaw process. If unavailable (standalone testing),
          // falls back to logging.
          const dispatchToAgent = async (sessionKey: string, text: string) => {
            try {
              // @ts-expect-error — OpenClaw modules resolved at runtime, not at compile time
              const { finalizeInboundContext } = await import('openclaw/auto-reply/reply/inbound-context');
              // @ts-expect-error — OpenClaw modules resolved at runtime
              const { dispatchReplyWithBufferedBlockDispatcher } = await import('openclaw/auto-reply/reply/provider-dispatcher');
              // @ts-expect-error — OpenClaw modules resolved at runtime
              const { resolveAgentRoute } = await import('openclaw/routing/resolve-route');

              const route = resolveAgentRoute({
                cfg: ctx.cfg,
                channelId: 'pine',
                accountId: ctx.accountId,
                senderId: sessionKey,
              });

              const ctxPayload = finalizeInboundContext({
                channelId: 'pine',
                accountId: ctx.accountId,
                chatId: sessionKey,
                senderId: sessionKey,
                senderName: 'Pine Assistant',
                text,
                route,
                cfg: ctx.cfg,
              });

              await dispatchReplyWithBufferedBlockDispatcher({
                ctx: ctxPayload,
                cfg: ctx.cfg,
                dispatcherOptions: { runtime: ctx.runtime },
              });
            } catch (err) {
              // Fallback: if OpenClaw imports are not available (e.g., standalone testing),
              // log the event so it's not silently lost.
              ctx.log?.info(`[pine] inbound ${sessionKey}: ${text.slice(0, 200)}`);
              if ((err as Error).message?.includes('Cannot find module')) {
                ctx.log?.info?.('[pine] OpenClaw dispatch not available (standalone mode)');
              } else {
                ctx.log?.error?.(`[pine] dispatch error: ${(err as Error).message}`);
              }
            }
          };

          await gateway.start({
            config,
            abortSignal: ctx.abortSignal,
            dispatchToAgent,
            log: ctx.log,
          });
        },
        stopAccount: async () => {
          gateway.stop();
        },
      },
      outbound: {
        deliveryMode: 'direct' as const,
        sendText: async (ctx: { to: string; text: string }) => {
          // 'to' is the session key like "pine:12345"
          const sessionId = ctx.to.replace(/^pine:/, '');
          await gateway.sendMessage(sessionId, ctx.text);
          return { ok: true };
        },
        sendPayload: async (ctx: { to: string; text: string; payload?: { type?: string; data?: unknown } }) => {
          const sessionId = ctx.to.replace(/^pine:/, '');
          const payload = ctx.payload as { type?: string; data?: Record<string, unknown>; attachments?: unknown[] } | undefined;

          // Try to parse JSON from text for form responses
          if (ctx.text.startsWith('{')) {
            try {
              const formData = JSON.parse(ctx.text);
              gateway.sendFormResponse(sessionId, '0', formData);
              return { ok: true };
            } catch { /* not JSON, send as text */ }
          }

          await gateway.sendMessage(sessionId, ctx.text, {
            attachments: payload?.attachments,
          });
          return { ok: true };
        },
      },
    },
  });

  api.log?.info?.('openclaw-pine: plugin loaded (channel + tools)');
}

export const id = 'openclaw-pine';
export const name = 'Pine Assistant';
