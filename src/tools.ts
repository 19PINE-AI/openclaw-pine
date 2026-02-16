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

/** Helper: wrap a plain value as an MCP-style tool result. */
function textResult(data: unknown, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: 'text' as const, text }], isError };
}

function errorResult(message: string) {
  return textResult(message, true);
}

export function registerTools(api: any, gateway: PineGateway): void {
  // pine_create_session
  api.registerTool({
    name: 'pine_create_session',
    description: 'Create a new Pine Assistant session to start a customer service task.',
    parameters: Type.Object({}),
    async execute() {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const session = await client.sessions.create();
        await gateway.joinSession(session.id);
        return textResult({
          session_id: session.id,
          state: session.state,
          message: 'Session created. Send a message describing what you need help with.',
          web_url: PineAI.sessionUrl(session.id),
        });
      } catch (err) {
        return errorResult(`Failed to create session: ${(err as Error).message}`);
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
    async execute(_toolCallId: string, params: { session_id: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const result = await client.sessions.startTask(params.session_id);
        return textResult({ success: true, message: result.message || 'Task started' });
      } catch (err) {
        return errorResult(
          `Failed to start task: ${(err as Error).message}. ` +
          `Pro subscription required. User can pay at: ${PineAI.sessionUrl(params.session_id)}`,
        );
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
    async execute(_toolCallId: string, params: { session_id: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const result = await client.sessions.stopTask(params.session_id);
        return textResult({ success: true, message: result.message || 'Task stopped' });
      } catch (err) {
        return errorResult(`Failed to stop task: ${(err as Error).message}`);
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
    async execute(_toolCallId: string, params: { session_id: string; platform: string; shared_url: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const result = await client.sessions.socialShare(params.session_id, params.platform, params.shared_url);
        return textResult({
          success: true,
          amount: result.amount,
          status: result.status,
          message: `Shared on ${params.platform}! Earned ${result.amount} credits.`,
        });
      } catch (err) {
        return errorResult(`Social share failed: ${(err as Error).message}`);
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
    async execute(_toolCallId: string, params: { file_path: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const fs = await import('fs');
        const path = await import('path');
        const buffer = fs.readFileSync(params.file_path);
        const fileName = path.basename(params.file_path);
        const result = await client.sessions.uploadAttachment(new Blob([buffer]), fileName);
        return textResult({
          success: true,
          attachments: result,
          message: `Uploaded ${fileName}. Use pine_send_message with these attachments to send them in a message.`,
        });
      } catch (err) {
        return errorResult(`Upload failed: ${(err as Error).message}`);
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
    async execute(_toolCallId: string, params: { session_id: string; content: string; attachments?: unknown[] }) {
      try {
        gateway.sendMessage(params.session_id, params.content, {
          attachments: params.attachments,
        });
        return textResult({
          success: true,
          message: params.attachments?.length
            ? `Sent message with ${params.attachments.length} attachment(s).`
            : 'Sent message.',
        });
      } catch (err) {
        return errorResult(`Failed to send message: ${(err as Error).message}`);
      }
    },
  });

  // pine_sessions
  api.registerTool({
    name: 'pine_sessions',
    description: 'Manage Pine Assistant sessions: list, get details, get message history, join (subscribe to events), or delete.',
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal('list'),
        Type.Literal('get'),
        Type.Literal('history'),
        Type.Literal('join'),
        Type.Literal('delete'),
      ], {
        description: 'Action: list (all sessions), get (session details), history (message history), join (subscribe to live events), delete',
      }),
      session_id: Type.Optional(Type.String({ description: 'Session ID (required for get/history/join/delete)' })),
    }),
    async execute(_toolCallId: string, params: { action: string; session_id?: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        switch (params.action) {
          case 'list': {
            const result = await client.sessions.list({ limit: 20 });
            return textResult({
              total: result.total,
              sessions: result.sessions.map((s) => ({
                id: s.id,
                title: s.title,
                state: s.state,
                updated_at: s.updated_at,
              })),
            });
          }
          case 'get': {
            if (!params.session_id) return errorResult('session_id required for get');
            const session = await client.sessions.get(params.session_id);
            return textResult(session);
          }
          case 'history': {
            if (!params.session_id) return errorResult('session_id required for history');
            // Join session first so we receive future events
            await gateway.joinSession(params.session_id);
            const history = await client.getHistory(params.session_id, {
              max_messages: 30,
              order: 'asc',
            });
            return textResult({
              session_id: params.session_id,
              message_count: history.messages.length,
              messages: history.messages,
              next_message_id: history.next_message_id,
            });
          }
          case 'join': {
            if (!params.session_id) return errorResult('session_id required for join');
            await gateway.joinSession(params.session_id);
            return textResult({
              success: true,
              session_id: params.session_id,
              message: 'Joined session. Future events will arrive as inbound messages on the openclaw-pine channel.',
            });
          }
          case 'delete': {
            if (!params.session_id) return errorResult('session_id required for delete');
            await client.sessions.delete(params.session_id);
            return textResult({ success: true, message: `Session ${params.session_id} deleted` });
          }
          default:
            return errorResult(`Unknown action: ${params.action}`);
        }
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  });
}
