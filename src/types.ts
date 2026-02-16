/**
 * Plugin configuration types.
 */

export interface PineConfig {
  access_token: string;
  user_id: string;
  base_url?: string;
}

/** Resolve config from OpenClaw config object.
 *
 * Checks two locations (in priority order):
 *  1. channels.pine           — the canonical channel config location
 *  2. plugins.entries.openclaw-pine.config — fallback (plugin entry config)
 */
export function resolvePineConfig(cfg: Record<string, unknown>, accountId?: string): PineConfig {
  // Primary: channels.pine (standard channel config)
  const channels = cfg.channels as Record<string, unknown> | undefined;
  const pine = channels?.pine as Record<string, unknown> | undefined;
  const channelAccount = accountId && pine?.accounts
    ? (pine.accounts as Record<string, unknown>)[accountId] as Record<string, unknown>
    : pine;

  if (channelAccount?.access_token) {
    return {
      access_token: (channelAccount.access_token as string) ?? '',
      user_id: (channelAccount.user_id as string) ?? '',
      base_url: (channelAccount.base_url as string) ?? 'https://www.19pine.ai',
    };
  }

  // Fallback: plugins.entries.openclaw-pine.config
  const plugins = cfg.plugins as Record<string, unknown> | undefined;
  const entries = plugins?.entries as Record<string, unknown> | undefined;
  const pluginEntry = entries?.['openclaw-pine'] as Record<string, unknown> | undefined;
  const pluginConfig = pluginEntry?.config as Record<string, unknown> | undefined;

  return {
    access_token: (pluginConfig?.access_token as string) ?? '',
    user_id: (pluginConfig?.user_id as string) ?? '',
    base_url: (pluginConfig?.base_url as string) ?? 'https://www.19pine.ai',
  };
}
