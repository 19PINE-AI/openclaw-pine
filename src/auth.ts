/**
 * Auth tools for Pine AI — conversational email verification.
 */

import { Type } from '@sinclair/typebox';
import { PineAI } from 'pine-ai';

export function registerAuthTools(api: any): void {
  api.registerTool({
    name: 'pine_auth_request',
    description: 'Request a Pine AI verification code. Sends an email with a 6-digit code.',
    parameters: Type.Object({
      email: Type.String({ description: 'Email address to verify' }),
    }),
    execute: async (args: { email: string }) => {
      try {
        const client = new PineAI();
        const result = await client.auth.requestCode(args.email);
        return {
          success: true,
          request_token: result.request_token,
          message: `Verification code sent to ${args.email}. Ask the user for the 6-digit code.`,
        };
      } catch (err) {
        return { error: `Failed to request code: ${(err as Error).message}` };
      }
    },
  });

  api.registerTool({
    name: 'pine_auth_verify',
    description: 'Verify a Pine AI email code and get access credentials.',
    parameters: Type.Object({
      email: Type.String({ description: 'Email address' }),
      code: Type.String({ description: '6-digit verification code' }),
      request_token: Type.String({ description: 'Token from pine_auth_request' }),
    }),
    execute: async (args: { email: string; code: string; request_token: string }) => {
      try {
        const client = new PineAI();
        const result = await client.auth.verifyCode(args.email, args.code, args.request_token);
        return {
          success: true,
          user_id: result.id,
          email: result.email,
          access_token: result.access_token,
          message: 'Authentication successful. Save access_token and user_id in plugin config.',
        };
      } catch (err) {
        return { error: `Verification failed: ${(err as Error).message}` };
      }
    },
  });
}
