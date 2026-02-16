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

import { readFileSync } from 'node:fs';
import { PineGateway } from './gateway.js';
import { registerTools } from './tools.js';
import { registerAuthTools, registerAuthCommands } from './auth.js';
import { resolvePineConfig } from './types.js';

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

  // Register lifecycle tools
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

          // Look up the user's originating channel from the session store.
          // When the user talks on Telegram, the session store records the delivery
          // context (channel + to). We read this so Pine event replies route to the
          // user's channel via OriginatingChannel, not back to Pine.
          const resolveUserDeliveryContext = (sessionKeyToLookup: string): { channel?: string; to?: string } => {
            try {
              const cfg = ctx.cfg as { session?: { store?: unknown }; agents?: { list?: Array<{ id: string }> } };
              const agentId = (cfg.agents?.list?.[0]?.id) ?? 'main';
              ctx.log?.info?.(`[openclaw-pine] resolveStorePath: agentId=${agentId}, storeConfig=${JSON.stringify(cfg.session?.store ?? null)}`);
              const storePath = channelRuntime.session.resolveStorePath(cfg.session?.store, { agentId });
              ctx.log?.info?.(`[openclaw-pine] storePath=${storePath}`);
              const raw = readFileSync(storePath, 'utf-8');
              ctx.log?.info?.(`[openclaw-pine] session store loaded, ${raw.length} bytes`);
              const store = JSON.parse(raw) as Record<string, {
                deliveryContext?: { channel?: string; to?: string };
                lastChannel?: string;
                lastTo?: string;
              }>;
              const keys = Object.keys(store);
              ctx.log?.info?.(`[openclaw-pine] session store keys: ${keys.join(', ')}`);
              ctx.log?.info?.(`[openclaw-pine] looking up session key: "${sessionKeyToLookup}"`);
              const entry = store[sessionKeyToLookup];
              if (entry) {
                ctx.log?.info?.(`[openclaw-pine] found entry: deliveryContext=${JSON.stringify(entry.deliveryContext)}, lastChannel=${entry.lastChannel}, lastTo=${entry.lastTo}`);
              } else {
                ctx.log?.info?.(`[openclaw-pine] NO entry found for "${sessionKeyToLookup}"`);
              }
              if (entry?.deliveryContext?.channel && entry?.deliveryContext?.to) {
                return entry.deliveryContext;
              }
              if (entry?.lastChannel && entry?.lastTo) {
                return { channel: entry.lastChannel, to: entry.lastTo };
              }
            } catch (err) {
              ctx.log?.info?.(`[openclaw-pine] session store lookup failed: ${(err as Error).message}`);
            }
            return {};
          };

          // dispatchToAgent: route inbound Pine Assistant events to the OpenClaw agent.
          const dispatchToAgent = async (sessionKey: string, text: string) => {
            ctx.log?.info?.(`[openclaw-pine] dispatchToAgent called: sessionKey=${sessionKey}, text=${text.slice(0, 100)}`);
            try {
              const sessionId = sessionKey.replace(/^openclaw-pine:/, '');

              const route = channelRuntime.routing.resolveAgentRoute({
                cfg: ctx.cfg,
                channel: 'openclaw-pine',
                accountId: ctx.accountId,
                peer: { kind: 'direct', id: sessionKey },
              });
              ctx.log?.info?.(`[openclaw-pine] route resolved: sessionKey=${route.sessionKey}, accountId=${route.accountId}`);

              // Find the user's originating channel from the session store
              const userDelivery = resolveUserDeliveryContext(route.sessionKey);
              if (userDelivery.channel) {
                ctx.log?.info?.(`[openclaw-pine] routing replies to ${userDelivery.channel} → ${userDelivery.to}`);
              } else {
                ctx.log?.info?.(`[openclaw-pine] no user delivery context found for session ${route.sessionKey}, replies go to Pine`);
              }

              const ctxPayload = channelRuntime.reply.finalizeInboundContext({
                Body: text,
                BodyForAgent: text,
                RawBody: text,
                CommandBody: text,
                From: sessionKey,
                To: sessionKey,
                SessionKey: route.sessionKey,
                AccountId: route.accountId,
                ChatType: 'direct' as const,
                SenderName: 'Pine Assistant',
                SenderId: sessionKey,
                Provider: 'openclaw-pine',
                Surface: 'openclaw-pine',
                MessageSid: `openclaw-pine-${Date.now()}`,
                // Route replies to the user's originating channel (e.g., Telegram)
                // instead of back to Pine. The dispatch system checks:
                // if OriginatingChannel !== Surface → route via routeReply()
                ...(userDelivery.channel && userDelivery.to ? {
                  OriginatingChannel: userDelivery.channel,
                  OriginatingTo: userDelivery.to,
                } : {}),
              });

              await channelRuntime.reply.dispatchReplyWithBufferedBlockDispatcher({
                ctx: ctxPayload,
                cfg: ctx.cfg,
                dispatcherOptions: {
                  // Deliver callback sends to Pine (used as fallback if no
                  // OriginatingChannel routing). Also handles form JSON responses
                  // sent explicitly via pine_send_message / outbound.
                  deliver: async (payload: { text?: string }) => {
                    if (payload.text) {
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
