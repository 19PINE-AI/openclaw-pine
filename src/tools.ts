/**
 * Lifecycle tools — actions that don't map to "sending a message".
 *
 * pine_create_session — create a new Pine AI session
 * pine_task_start     — start task execution
 * pine_task_stop      — stop a running task
 * pine_sessions       — list, get, or delete sessions
 */

import { Type } from '@sinclair/typebox';
import { PineAI } from 'pine-ai';
import type { PineGateway } from './gateway.js';

export function registerTools(api: any, gateway: PineGateway): void {
  // pine_create_session
  api.registerTool({
    name: 'pine_create_session',
    description: 'Create a new Pine AI session to start a customer service task.',
    parameters: Type.Object({}),
    execute: async () => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine AI not connected' };
      try {
        const session = await client.sessions.create();
        // Join the new session so events flow
        await client.joinSession(session.id);
        return {
          session_id: session.id,
          state: session.state,
          message: `Session created. Send a message describing what you need help with.`,
          web_url: PineAI.sessionUrl(session.id),
        };
      } catch (err) {
        return { error: `Failed to create session: ${(err as Error).message}` };
      }
    },
  });

  // pine_task_start
  api.registerTool({
    name: 'pine_task_start',
    description: 'Start task execution for a Pine AI session (requires task_ready state). Pro subscription recommended.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine AI session ID' }),
    }),
    execute: async (args: { session_id: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine AI not connected' };
      try {
        const result = await client.sessions.startTask(args.session_id);
        return { success: true, message: result.message || 'Task started' };
      } catch (err) {
        return {
          error: `Failed to start task: ${(err as Error).message}`,
          help: `Pro subscription required. User can pay at: ${PineAI.sessionUrl(args.session_id)}`,
        };
      }
    },
  });

  // pine_task_stop
  api.registerTool({
    name: 'pine_task_stop',
    description: 'Stop a running Pine AI task.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine AI session ID' }),
    }),
    execute: async (args: { session_id: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine AI not connected' };
      try {
        const result = await client.sessions.stopTask(args.session_id);
        return { success: true, message: result.message || 'Task stopped' };
      } catch (err) {
        return { error: `Failed to stop task: ${(err as Error).message}` };
      }
    },
  });

  // pine_sessions
  api.registerTool({
    name: 'pine_sessions',
    description: 'List, get, or delete Pine AI sessions.',
    parameters: Type.Object({
      action: Type.Union([Type.Literal('list'), Type.Literal('get'), Type.Literal('delete')], {
        description: 'Action to perform',
      }),
      session_id: Type.Optional(Type.String({ description: 'Session ID (for get/delete)' })),
    }),
    execute: async (args: { action: string; session_id?: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine AI not connected' };
      try {
        switch (args.action) {
          case 'list': {
            const result = await client.sessions.list({ limit: 20 });
            return {
              total: result.total,
              sessions: result.sessions.map((s) => ({
                id: s.id,
                title: s.title,
                state: s.state,
                updated_at: s.updated_at,
              })),
            };
          }
          case 'get': {
            if (!args.session_id) return { error: 'session_id required for get' };
            return await client.sessions.get(args.session_id);
          }
          case 'delete': {
            if (!args.session_id) return { error: 'session_id required for delete' };
            await client.sessions.delete(args.session_id);
            return { success: true, message: `Session ${args.session_id} deleted` };
          }
          default:
            return { error: `Unknown action: ${args.action}` };
        }
      } catch (err) {
        return { error: (err as Error).message };
      }
    },
  });
}
