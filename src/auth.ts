/**
 * Auth flow for Pine Assistant plugin.
 *
 * Provides two surfaces:
 *  1. Tools (pine_auth_request / pine_auth_verify) — the primary,
 *     conversational path where the AI agent drives the flow.
 *  2. CLI commands (openclaw pine auth setup/verify) — a manual fallback.
 *
 * Delegates to the pine-ai SDK for actual API calls.
 */

import { Type } from '@sinclair/typebox';
import { PineAI, AuthError } from 'pine-assistant';

// ---------------------------------------------------------------------------
// Module-level state: stores requestToken between the request and verify steps
// so the AI agent never needs to pass it explicitly.
// ---------------------------------------------------------------------------
const pendingAuth = new Map<string, string>(); // email → requestToken

// ---------------------------------------------------------------------------
// Tool registration (primary path)
// ---------------------------------------------------------------------------

export function registerAuthTools(api: any): void {
  // --- Tool: pine_auth_request ---
  api.registerTool({
    name: 'pine_auth_request',
    description:
      'Start Pine Assistant authentication. Sends a verification code to the user\'s ' +
      'Pine AI account email. After calling this, ask the user to check their email ' +
      '(including spam) and provide the code, then call pine_auth_verify.',
    parameters: Type.Object({
      email: Type.String({ description: "The user's Pine AI account email address" }),
    }),
    async execute(_toolCallId: string, params: { email: string }) {
      try {
        const client = new PineAI();
        const result = await client.auth.requestCode(params.email);
        pendingAuth.set(params.email, result.request_token);

        api.log?.info?.(`openclaw-pine: auth code requested for ${params.email}`);

        return {
          content: [
            {
              type: 'text',
              text:
                `Verification code sent to ${params.email}. ` +
                'Ask the user to check their email (including spam folder) and provide the code. ' +
                'Then call pine_auth_verify with the email and code.',
            },
          ],
          isError: false,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        api.log?.error?.(`openclaw-pine: auth request failed: ${message}`);

        const hint =
          err instanceof AuthError
            ? ' The email may not be registered — the user can sign up at https://19pine.ai.'
            : '';

        return {
          content: [{ type: 'text', text: `Pine Assistant auth request failed: ${message}.${hint}` }],
          isError: true,
        };
      }
    },
  });

  // --- Tool: pine_auth_verify ---
  api.registerTool({
    name: 'pine_auth_verify',
    description:
      'Complete Pine Assistant authentication. Verifies the code the user received by email, ' +
      'saves the credentials to openclaw.json, and tells the user to restart the gateway. ' +
      'Must be called after pine_auth_request.',
    parameters: Type.Object({
      email: Type.String({ description: 'The same email used in pine_auth_request' }),
      code: Type.String({ description: "The verification code from the user's email" }),
      request_token: Type.Optional(
        Type.String({ description: 'Request token from pine_auth_request (usually not needed — resolved automatically)' }),
      ),
    }),
    async execute(_toolCallId: string, params: { email: string; code: string; request_token?: string }) {
      const requestToken = params.request_token || pendingAuth.get(params.email);

      if (!requestToken) {
        return {
          content: [
            {
              type: 'text',
              text:
                'No pending auth request found for this email. ' +
                'Call pine_auth_request first to send a new verification code.',
            },
          ],
          isError: true,
        };
      }

      try {
        const client = new PineAI();
        const result = await client.auth.verifyCode(params.email, params.code, requestToken);

        // Write credentials to plugins.entries.openclaw-pine and ensure tools are allowed.
        const cfg = api.runtime.config.loadConfig();

        const plugins = (cfg.plugins ?? {}) as Record<string, any>;
        const entries = (plugins.entries ?? {}) as Record<string, any>;
        const pluginEntry = (entries['openclaw-pine'] ?? {}) as Record<string, any>;

        // Ensure all openclaw-pine tools are in tools.allow
        const PINE_TOOLS = [
          'pine_create_session', 'pine_task_start', 'pine_task_stop',
          'pine_sessions', 'pine_social_share', 'pine_upload_attachment',
          'pine_send_message', 'pine_send_form_response', 'pine_send_auth_confirmation',
          'pine_send_location_response', 'pine_send_location_selection',
          'pine_delete_attachment', 'pine_update_call_reminder',
          'pine_auth_request', 'pine_auth_verify',
        ];
        const tools = (cfg.tools ?? {}) as Record<string, any>;
        const existingAllow = Array.isArray(tools.allow) ? tools.allow as string[] : [];
        const missingTools = PINE_TOOLS.filter((t) => !existingAllow.includes(t));
        const updatedAllow = missingTools.length > 0
          ? [...existingAllow, ...missingTools]
          : existingAllow;

        const updatedConfig = {
          ...cfg,
          tools: {
            ...tools,
            ...(updatedAllow.length > 0 ? { allow: updatedAllow } : {}),
          },
          plugins: {
            ...plugins,
            entries: {
              ...entries,
              'openclaw-pine': {
                ...pluginEntry,
                enabled: true,
                config: {
                  ...(pluginEntry.config ?? {}),
                  access_token: result.access_token,
                  user_id: result.id,
                },
              },
            },
          },
        };

        await api.runtime.config.writeConfigFile(updatedConfig);
        pendingAuth.delete(params.email);

        api.log?.info?.(`openclaw-pine: auth successful for ${params.email}, credentials saved`);

        return {
          content: [
            {
              type: 'text',
              text:
                'Authentication successful! Credentials have been saved to openclaw.json. ' +
                'Tell the user to restart the gateway for the changes to take effect:\n\n' +
                '  openclaw gateway restart',
            },
          ],
          isError: false,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        api.log?.error?.(`openclaw-pine: auth verify failed: ${message}`);

        const isExpired = message.toLowerCase().includes('expired');
        const hint = isExpired
          ? ' The request token has expired — call pine_auth_request again to send a new code.'
          : ' Ask the user to double-check the code and try again.';

        return {
          content: [{ type: 'text', text: `Pine Assistant auth verification failed: ${message}.${hint}` }],
          isError: true,
        };
      }
    },
  });
}

// ---------------------------------------------------------------------------
// CLI registration (manual fallback)
// ---------------------------------------------------------------------------

export function registerAuthCommands(api: any): void {
  api.registerCli?.(
    ({ program }: any) => {
      const pine = program.command('pine').description('Pine Assistant plugin');
      const auth = pine.command('auth').description('Pine Assistant authentication');

      auth
        .command('setup')
        .description('Set up Pine Assistant authentication')
        .option('--email <email>', 'Your Pine AI account email')
        .action(async (opts: any) => {
          if (!opts.email) {
            console.log('Usage: openclaw pine auth setup --email you@example.com');
            return;
          }

          console.log(`Requesting verification code for ${opts.email}...`);

          try {
            const client = new PineAI();
            const { request_token } = await client.auth.requestCode(opts.email);

            console.log('Verification code sent! Check your email.');
            console.log(`Then run: openclaw pine auth verify --email ${opts.email} --request-token ${request_token} --code <code>`);
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            console.error(`Error: ${message}`);
          }
        });

      auth
        .command('verify')
        .description('Verify email code and get access token')
        .option('--email <email>', 'Your Pine AI account email')
        .option('--request-token <token>', 'Request token from auth setup step')
        .option('--code <code>', 'Verification code from email')
        .action(async (opts: any) => {
          if (!opts.code || !opts.email || !opts.requestToken) {
            console.log('Usage: openclaw pine auth verify --email you@example.com --request-token <token> --code 1234');
            return;
          }

          try {
            const client = new PineAI();
            const result = await client.auth.verifyCode(
              opts.email,
              opts.code,
              opts.requestToken || '',
            );

            console.log('Authentication successful!');
            console.log('Add this to ~/.openclaw/openclaw.json under plugins.entries:');
            console.log('');
            console.log('  "plugins": {');
            console.log('    "entries": {');
            console.log('      "openclaw-pine": {');
            console.log('        "enabled": true,');
            console.log('        "config": {');
            console.log(`          "access_token": "${result.access_token}",`);
            console.log(`          "user_id": "${result.id}"`);
            console.log('        }');
            console.log('      }');
            console.log('    }');
            console.log('  }');
            console.log('');
            console.log('Then restart the gateway:');
            console.log('  openclaw gateway restart');
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            console.error(`Error: ${message}`);
          }
        });
    },
    { commands: ['pine'] },
  );
}
