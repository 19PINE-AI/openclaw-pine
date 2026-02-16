/**
 * Lifecycle tools — actions that don't map to "sending a message".
 *
 * pine_create_session — create a new Pine Assistant session
 * pine_task_start     — start task execution
 * pine_task_stop      — stop a running task
 * pine_sessions       — list, get, or delete sessions
 */

import { Type } from '@sinclair/typebox';
import { PineAI } from 'pine-assistant';
import type { PineGateway } from './gateway.js';

export function registerTools(api: any, gateway: PineGateway): void {
  // pine_create_session
  api.registerTool({
    name: 'pine_create_session',
    description: 'Create a new Pine Assistant session to start a customer service task.',
    parameters: Type.Object({}),
    execute: async () => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
      try {
        const session = await client.sessions.create();
        // Join via gateway so events are routed to the agent
        await gateway.joinSession(session.id);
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
    description: 'Start task execution for a Pine Assistant session (requires task_ready state). Pro subscription recommended.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
    }),
    execute: async (args: { session_id: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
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
    description: 'Stop a running Pine Assistant task.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
    }),
    execute: async (args: { session_id: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
      try {
        const result = await client.sessions.stopTask(args.session_id);
        return { success: true, message: result.message || 'Task stopped' };
      } catch (err) {
        return { error: `Failed to stop task: ${(err as Error).message}` };
      }
    },
  });

  // pine_social_share
  api.registerTool({
    name: 'pine_social_share',
    description: 'Share a Pine Assistant task result on social media to earn credits for the user.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      platform: Type.Union([Type.Literal('x'), Type.Literal('facebook'), Type.Literal('linkedin')], {
        description: 'Social media platform',
      }),
      shared_url: Type.String({ description: 'The URL that was shared' }),
    }),
    execute: async (args: { session_id: string; platform: string; shared_url: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
      try {
        const result = await client.sessions.socialShare(args.session_id, args.platform, args.shared_url);
        return {
          success: true,
          amount: result.amount,
          status: result.status,
          message: `Shared on ${args.platform}! Earned ${result.amount} credits.`,
        };
      } catch (err) {
        return { error: `Social share failed: ${(err as Error).message}` };
      }
    },
  });

  // pine_upload_attachment
  api.registerTool({
    name: 'pine_upload_attachment',
    description: 'Upload a document (bill, screenshot, etc.) as an attachment for a Pine Assistant session. Returns attachment metadata to pass to pine_send_message.',
    parameters: Type.Object({
      file_path: Type.String({ description: 'Path to the file to upload' }),
    }),
    execute: async (args: { file_path: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
      try {
        const fs = await import('fs');
        const path = await import('path');
        const buffer = fs.readFileSync(args.file_path);
        const fileName = path.basename(args.file_path);
        const result = await client.sessions.uploadAttachment(new Blob([buffer]), fileName);
        return {
          success: true,
          attachments: result,
          message: `Uploaded ${fileName}. Use pine_send_message with these attachments to send them in a message.`,
        };
      } catch (err) {
        return { error: `Upload failed: ${(err as Error).message}` };
      }
    },
  });

  // pine_send_message
  api.registerTool({
    name: 'pine_send_message',
    description: 'Send a message to a Pine Assistant session with optional attachments. Use this after pine_upload_attachment to include uploaded files.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      content: Type.String({ description: 'Message text to send' }),
      attachments: Type.Optional(
        Type.Array(
          Type.Object({
            id: Type.String({ description: 'Attachment ID from pine_upload_attachment' }),
            size: Type.Optional(Type.Number()),
            name: Type.Optional(Type.String()),
            type: Type.Optional(Type.String()),
            upload_timestamp: Type.Optional(Type.String()),
          }),
          { description: 'Attachment metadata returned by pine_upload_attachment' },
        ),
      ),
    }),
    execute: async (args: { session_id: string; content: string; attachments?: unknown[] }) => {
      try {
        gateway.sendMessage(args.session_id, args.content, {
          attachments: args.attachments,
        });
        return {
          success: true,
          message: args.attachments?.length
            ? `Sent message with ${args.attachments.length} attachment(s).`
            : 'Sent message.',
        };
      } catch (err) {
        return { error: `Failed to send message: ${(err as Error).message}` };
      }
    },
  });

  // pine_sessions
  api.registerTool({
    name: 'pine_sessions',
    description: 'List, get, or delete Pine Assistant sessions.',
    parameters: Type.Object({
      action: Type.Union([Type.Literal('list'), Type.Literal('get'), Type.Literal('delete')], {
        description: 'Action to perform',
      }),
      session_id: Type.Optional(Type.String({ description: 'Session ID (for get/delete)' })),
    }),
    execute: async (args: { action: string; session_id?: string }) => {
      const client = gateway.getClient();
      if (!client) return { error: 'Pine Assistant not connected' };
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
