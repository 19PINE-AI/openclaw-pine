/**
 * openclaw-pine — Channel plugin for Pine Assistant.
 *
 * Registers Pine Assistant as a channel (like Telegram). The plugin maintains a persistent
 * Socket.IO connection, receives Pine Assistant events (questions, forms, work logs, state
 * changes), and routes them as inbound messages to the OpenClaw agent.
 *
 * Reply routing: The plugin tracks the real user's channel (e.g., Telegram) via the
 * session tracker (populated when Pine tools are called from a user channel). When
 * dispatching Pine events, OriginatingChannel/OriginatingTo are set to the tracked
 * user channel so the agent's auto-reply always goes to the real user — not to Pine.
 *
 * Lifecycle tools: pine_create_session, pine_task_start, pine_task_stop, pine_sessions
 * Auth tools: pine_auth_request, pine_auth_verify
 */

import { PineGateway } from './gateway.js';
import { registerTools } from './tools.js';
import { registerAuthTools, registerAuthCommands } from './auth.js';
import { resolvePineConfig } from './types.js';
import { getTrackedChannel } from './session-tracker.js';

const gateway = new PineGateway();

export default function register(api: any) {
  // Capture plugin runtime API — reply/routing live under api.runtime.channel.
  // This is NOT the same as ctx.runtime passed to startAccount (which is RuntimeEnv).
  const channelRuntime = api.runtime?.channel as {
    reply: {
      finalizeInboundContext: (...args: unknown[]) => Record<string, unknown>;
      dispatchReplyWithBufferedBlockDispatcher: (params: Record<string, unknown>) => Promise<unknown>;
    };
    routing: {
      resolveAgentRoute: (input: Record<string, unknown>) => { sessionKey: string; accountId: string };
    };
    session: {
      resolveStorePath: (storeConfig: unknown, opts: { agentId: string }) => string;
    };
  };

  // Register lifecycle tools (as OpenClawPluginToolFactory for channel tracking)
  registerTools(api, gateway);

  // Register auth tools (conversational flow — primary)
  registerAuthTools(api);

  // Register CLI commands for authentication (manual fallback)
  registerAuthCommands(api);

  // Register Pine Assistant as a channel
  api.registerChannel?.({
    plugin: {
      id: 'openclaw-pine',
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
          // Check channels['openclaw-pine'] (standard channel config)
          const channels = cfg.channels as Record<string, unknown> | undefined;
          const chCfg = channels?.['openclaw-pine'] as Record<string, unknown> | undefined;
          if (chCfg?.accounts) return Object.keys(chCfg.accounts as Record<string, unknown>);
          if (chCfg?.access_token) return ['default'];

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

          /**
           * dispatchToAgent: route inbound Pine events to the OpenClaw agent.
           *
           * Looks up the real user's channel from the session tracker and sets
           * OriginatingChannel/OriginatingTo so the agent's auto-reply goes to
           * the user (e.g., Telegram), not back to Pine.
           */
          const dispatchToAgent = async (sessionKey: string, text: string) => {
            ctx.log?.info?.(`[openclaw-pine] dispatchToAgent: sessionKey=${sessionKey}, text=${text.slice(0, 120)}`);
            try {
              const sessionId = sessionKey.replace(/^openclaw-pine:/, '');
              const tracked = getTrackedChannel(sessionId);

              // Resolve routing: dispatch to user's session if tracked, else Pine session
              let route: { sessionKey: string; accountId: string };
              if (tracked?.sessionKey) {
                route = { sessionKey: tracked.sessionKey, accountId: tracked.accountId ?? ctx.accountId };
                ctx.log?.info?.(`[openclaw-pine] routing to user session: ${route.sessionKey} (${tracked.channel} → ${tracked.to})`);
              } else {
                route = channelRuntime.routing.resolveAgentRoute({
                  cfg: ctx.cfg,
                  channel: 'openclaw-pine',
                  accountId: ctx.accountId,
                  peer: { kind: 'direct', id: sessionKey },
                });
                ctx.log?.info?.(`[openclaw-pine] no tracked channel, routing to Pine session: ${route.sessionKey}`);
              }

              // Use tracked `to` for the To field to prevent polluting the session
              // store's lastTo with the Pine session key.
              const toField = tracked?.to || sessionKey;

              const inboundFields: Record<string, unknown> = {
                Body: text,
                BodyForAgent: text,
                RawBody: text,
                CommandBody: text,
                From: sessionKey,
                To: toField,
                SessionKey: route.sessionKey,
                AccountId: route.accountId,
                ChatType: 'direct' as const,
                SenderName: 'Pine Assistant',
                SenderId: sessionKey,
                Provider: 'openclaw-pine',
                Surface: 'openclaw-pine',
                MessageSid: `openclaw-pine-${Date.now()}`,
                // Rewrite originating source to the real user channel so
                // auto-reply goes to the user, not back to Pine.
                ...(tracked?.channel && tracked?.to ? {
                  OriginatingChannel: tracked.channel,
                  OriginatingTo: tracked.to,
                } : {}),
              };

              const ctxPayload = channelRuntime.reply.finalizeInboundContext(inboundFields);

              // Log what finalizeInboundContext preserved — check if OriginatingChannel survived
              ctx.log?.info?.(`[openclaw-pine] finalized context: OriginatingChannel=${ctxPayload.OriginatingChannel ?? '(none)'} OriginatingTo=${ctxPayload.OriginatingTo ?? '(none)'} SessionKey=${ctxPayload.SessionKey ?? '(none)'} Surface=${ctxPayload.Surface ?? '(none)'}`);

              await channelRuntime.reply.dispatchReplyWithBufferedBlockDispatcher({
                ctx: ctxPayload,
                cfg: ctx.cfg,
                dispatcherOptions: {
                  // Fallback deliver: called when OriginatingChannel routing is not
                  // available or not used. Also serves as fallback.
                  deliver: async (payload: { text?: string }) => {
                    if (payload.text) {
                      ctx.log?.info?.(`[openclaw-pine] deliver callback called: text=${payload.text.slice(0, 100)}`);
                      gateway.sendMessage(sessionId, payload.text);
                    }
                  },
                },
              });
            } catch (err) {
              ctx.log?.error?.(`[openclaw-pine] dispatch error: ${(err as Error).message}`);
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
          // 'to' is the session key like "openclaw-pine:12345"
          const sessionId = ctx.to.replace(/^openclaw-pine:/, '');
          await gateway.sendMessage(sessionId, ctx.text);
          return { ok: true };
        },
        sendPayload: async (ctx: { to: string; text: string; payload?: { type?: string; data?: unknown } }) => {
          const sessionId = ctx.to.replace(/^openclaw-pine:/, '');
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
