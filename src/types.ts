/**
 * Plugin configuration types.
 */

export interface PineConfig {
  access_token: string;
  user_id: string;
  base_url?: string;
}

/** Resolve config from OpenClaw config object. */
export function resolvePineConfig(cfg: Record<string, unknown>, accountId?: string): PineConfig {
  const channels = cfg.channels as Record<string, unknown> | undefined;
  const pine = channels?.pine as Record<string, unknown> | undefined;
  const account = accountId && pine?.accounts
    ? (pine.accounts as Record<string, unknown>)[accountId] as Record<string, unknown>
    : pine;

  return {
    access_token: (account?.access_token as string) ?? '',
    user_id: (account?.user_id as string) ?? '',
    base_url: (account?.base_url as string) ?? 'https://www.19pine.ai',
  };
}
