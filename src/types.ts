/**
 * Plugin configuration types.
 */

export interface PineConfig {
  access_token: string;
  user_id: string;
  base_url?: string;
  /** How long to wait for the Pine backend `ready` event on connect (ms). */
  ready_timeout_ms?: number;
}

/** Default wait for the Pine `ready` event. The SDK default (15s) is too tight for slow links. */
export const DEFAULT_READY_TIMEOUT_MS = 30_000;

function parseReadyTimeout(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Resolve config from OpenClaw config object.
 *
 * Checks two locations (in priority order):
 *  1. plugins.entries.openclaw-pine.config — the canonical location
 *  2. channels['openclaw-pine']            — standard channel config
 */
export function resolvePineConfig(cfg: Record<string, unknown>, accountId?: string): PineConfig {
  // Primary: plugins.entries.openclaw-pine.config
  const plugins = cfg.plugins as Record<string, unknown> | undefined;
  const entries = plugins?.entries as Record<string, unknown> | undefined;
  const pluginEntry = entries?.['openclaw-pine'] as Record<string, unknown> | undefined;
  const pluginConfig = pluginEntry?.config as Record<string, unknown> | undefined;

  if (pluginConfig?.access_token) {
    return {
      access_token: (pluginConfig.access_token as string) ?? '',
      user_id: (pluginConfig.user_id as string) ?? '',
      base_url: (pluginConfig.base_url as string) ?? 'https://www.19pine.ai',
      ready_timeout_ms: parseReadyTimeout(pluginConfig.ready_timeout_ms),
    };
  }

  // Fallback: channels['openclaw-pine']
  const channels = cfg.channels as Record<string, unknown> | undefined;
  const chCfg = channels?.['openclaw-pine'] as Record<string, unknown> | undefined;
  const channelAccount = accountId && chCfg?.accounts
    ? (chCfg.accounts as Record<string, unknown>)[accountId] as Record<string, unknown>
    : chCfg;

  return {
    access_token: (channelAccount?.access_token as string) ?? '',
    user_id: (channelAccount?.user_id as string) ?? '',
    base_url: (channelAccount?.base_url as string) ?? 'https://www.19pine.ai',
    ready_timeout_ms: parseReadyTimeout(channelAccount?.ready_timeout_ms ?? chCfg?.ready_timeout_ms),
  };
}
