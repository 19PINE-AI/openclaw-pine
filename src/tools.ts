/**
 * Lifecycle tools — actions that don't map to "sending a message".
 *
 * Registered as an OpenClawPluginToolFactory so each invocation receives
 * the calling session's context (sessionKey, messageChannel). This lets us
 * track which user channel each Pine session originates from.
 *
 * pine_create_session          — create a new Pine Assistant session
 * pine_task_start              — start task execution
 * pine_task_stop               — stop a running task
 * pine_sessions                — list, get, or delete sessions
 * pine_send_message            — send a text message to Pine
 * pine_send_form_response      — submit structured form responses
 * pine_send_auth_confirmation  — submit OTP/verification for auth requests
 * pine_send_location_response  — submit location coordinates
 * pine_send_location_selection — select from location options
 * pine_social_share            — share results on social media
 * pine_upload_attachment       — upload a document
 * pine_delete_attachment       — delete an uploaded attachment
 * pine_update_call_reminder    — reschedule or cancel a call reminder
 */

import { Type } from '@sinclair/typebox';
import { PineAI } from 'pine-assistant';
import type { PineGateway } from './gateway.js';
import { trackSession, resolveLastTo, getTrackedChannel } from './session-tracker.js';

/** The subset of OpenClawPluginToolContext we consume. */
export interface ToolFactoryContext {
  sessionKey?: string;
  messageChannel?: string;
  agentId?: string;
  agentAccountId?: string;
  config?: Record<string, unknown>;
}

/** The channel runtime subset we need for session-store reads. */
export interface ChannelRuntimeRef {
  session: {
    resolveStorePath: (storeConfig: unknown, opts: { agentId: string }) => string;
  };
}

/** Helper: wrap a plain value as an MCP-style tool result. */
function textResult(data: unknown, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: 'text' as const, text }], isError };
}

function errorResult(message: string) {
  return textResult(message, true);
}

/**
 * Track the originating user channel for a Pine session.
 *
 * Only tracks when the tool is called from a real user channel (not from
 * a Pine event, which has messageChannel === 'openclaw-pine').
 */
function maybeTrackChannel(
  pineSessionId: string,
  toolCtx: ToolFactoryContext,
  channelRuntime: ChannelRuntimeRef | null,
): void {
  if (
    !toolCtx.messageChannel ||
    toolCtx.messageChannel === 'openclaw-pine' ||
    !toolCtx.sessionKey
  ) {
    return;
  }
  const to = channelRuntime
    ? resolveLastTo(channelRuntime, toolCtx.config ?? {}, toolCtx)
    : '';
  trackSession(pineSessionId, {
    sessionKey: toolCtx.sessionKey,
    channel: toolCtx.messageChannel,
    to,
    accountId: toolCtx.agentAccountId,
  });
}

// ── Individual tool builders ────────────────────────────────────────────

function makePineCreateSession(
  gateway: PineGateway,
  toolCtx: ToolFactoryContext,
  channelRuntime: ChannelRuntimeRef | null,
) {
  return {
    name: 'pine_create_session',
    description: 'Create a new Pine Assistant session to start a customer service task.',
    parameters: Type.Object({}),
    async execute() {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        const session = await client.sessions.create();
        await gateway.joinSession(session.id);
        maybeTrackChannel(session.id, toolCtx, channelRuntime);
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
  };
}

function makePineTaskStart(gateway: PineGateway) {
  return {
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
  };
}

function makePineTaskStop(gateway: PineGateway) {
  return {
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
  };
}

function makePineSocialShare(gateway: PineGateway) {
  return {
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
  };
}

function makePineUploadAttachment(gateway: PineGateway) {
  return {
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
  };
}

function makePineSendMessage(
  gateway: PineGateway,
  toolCtx: ToolFactoryContext,
  channelRuntime: ChannelRuntimeRef | null,
) {
  return {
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
        maybeTrackChannel(params.session_id, toolCtx, channelRuntime);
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
  };
}

function makePineSessions(
  gateway: PineGateway,
  toolCtx: ToolFactoryContext,
  channelRuntime: ChannelRuntimeRef | null,
) {
  return {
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
              sessions: result.sessions.map((s) => {
                const tracked = getTrackedChannel(s.id);
                return {
                  id: s.id,
                  title: s.title,
                  state: s.state,
                  updated_at: s.updated_at,
                  tracked_channel: tracked
                    ? { channel: tracked.channel, sessionKey: tracked.sessionKey }
                    : null,
                };
              }),
            });
          }
          case 'get': {
            if (!params.session_id) return errorResult('session_id required for get');
            const session = await client.sessions.get(params.session_id);
            return textResult(session);
          }
          case 'history': {
            if (!params.session_id) return errorResult('session_id required for history');
            await gateway.joinSession(params.session_id);
            maybeTrackChannel(params.session_id, toolCtx, channelRuntime);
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
            maybeTrackChannel(params.session_id, toolCtx, channelRuntime);
            return textResult({
              success: true,
              session_id: params.session_id,
              message: `Joined session. Future events will arrive as inbound messages prefixed with [Pine session: ${params.session_id}].`,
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
  };
}

function makePineSendFormResponse(gateway: PineGateway) {
  return {
    name: 'pine_send_form_response',
    description:
      'Submit a form response to Pine Assistant. When Pine needs structured information ' +
      '(account details, preferences, plan selections), it sends a [FORM] with named fields. ' +
      'Use this tool to submit field values as key-value pairs.\n\n' +
      'Format rules for form_data values:\n' +
      '- Text/number fields: plain string — e.g. {"Current Monthly Bill": "89.99"}\n' +
      '- Single-select fields: exact option label — e.g. {"Internet Plan": "Performance Pro 200Mbps"}\n' +
      '- Multi-select fields: JSON-stringified array — e.g. {"Flexibility": "[\\"Switch\\",\\"Cancel\\"]"}\n' +
      '- Boolean fields: "true" or "false" as strings\n\n' +
      'IMPORTANT: If any field values are unknown (especially preferences, strategy choices, ' +
      'or security info), ask the user first. Wrong answers cause the task to fail.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      message_id: Type.String({
        description:
          'The form message\'s message_id from the event or history. ' +
          'Pass "0" to automatically use the most recent form in this session.',
      }),
      form_data: Type.Record(Type.String(), Type.Any(), {
        description:
          'Key-value pairs matching the form field names. ' +
          'Keys are the exact field names from the form; values follow the format rules above.',
      }),
    }),
    async execute(
      _toolCallId: string,
      params: { session_id: string; message_id: string; form_data: Record<string, unknown> },
    ) {
      try {
        gateway.sendFormResponse(params.session_id, params.message_id, params.form_data);
        return textResult({
          success: true,
          message: 'Form submitted. Pine will process the response and continue.',
        });
      } catch (err) {
        return errorResult(`Failed to submit form: ${(err as Error).message}`);
      }
    },
  };
}

function makePineSendAuthConfirmation(gateway: PineGateway) {
  return {
    name: 'pine_send_auth_confirmation',
    description:
      'Submit verification data for an interactive authentication request during task execution. ' +
      'When Pine encounters an authentication wall (OTP, verbal authorization, security questions), ' +
      'it sends an [AUTH NEEDED] event with verification_types indicating what is required.\n\n' +
      'Common verification_types and expected data:\n' +
      '- "otp": Submit the code the user received — {"code": "123456"}\n' +
      '- "verbal_authorization": Confirm the user is ready — {"confirmed": true}\n' +
      '- "security_questions": Submit answers — {"answer": "mother\'s maiden name"}\n\n' +
      'You may also include "confirmation_id" from the original [AUTH NEEDED] event ' +
      'to link the response to a specific auth challenge.\n\n' +
      'CRITICAL: ALWAYS ask the user for the code/answer first. ' +
      'NEVER guess or hallucinate OTPs, PINs, or security answers.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      message_id: Type.String({
        description: 'The auth request\'s message_id from the [AUTH NEEDED] event.',
      }),
      data: Type.Record(Type.String(), Type.Any(), {
        description:
          'Verification data matching what was requested. ' +
          'For OTP: {"code": "123456"}. For confirmation: {"confirmed": true}. ' +
          'Include "confirmation_id" from the original request when available.',
      }),
    }),
    async execute(
      _toolCallId: string,
      params: { session_id: string; message_id: string; data: Record<string, unknown> },
    ) {
      try {
        gateway.sendAuthConfirmation(params.session_id, params.message_id, params.data);
        return textResult({
          success: true,
          message: 'Auth confirmation sent. Pine will continue the task.',
        });
      } catch (err) {
        return errorResult(`Failed to send auth confirmation: ${(err as Error).message}`);
      }
    },
  };
}

function makePineSendLocationResponse(gateway: PineGateway) {
  return {
    name: 'pine_send_location_response',
    description:
      'Submit location coordinates for a [LOCATION NEEDED] event during task execution. ' +
      'Pine may request the user\'s location to find nearby service providers, ' +
      'verify a service address, or complete location-dependent tasks. ' +
      'Ask the user for their location if not already known.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      message_id: Type.String({
        description: 'The location request\'s message_id from the event.',
      }),
      latitude: Type.String({
        description: 'Latitude as a string, e.g. "37.7749"',
      }),
      longitude: Type.String({
        description: 'Longitude as a string, e.g. "-122.4194"',
      }),
    }),
    async execute(
      _toolCallId: string,
      params: { session_id: string; message_id: string; latitude: string; longitude: string },
    ) {
      try {
        gateway.sendLocationResponse(
          params.session_id,
          params.message_id,
          params.latitude,
          params.longitude,
        );
        return textResult({
          success: true,
          message: 'Location sent. Pine will continue with the provided coordinates.',
        });
      } catch (err) {
        return errorResult(`Failed to send location: ${(err as Error).message}`);
      }
    },
  };
}

function makePineSendLocationSelection(gateway: PineGateway) {
  return {
    name: 'pine_send_location_selection',
    description:
      'Submit a location selection from options that Pine provided. ' +
      'When Pine presents multiple location options (e.g. nearby stores, offices, or service areas), ' +
      'use this tool to submit the user\'s selection. ' +
      'Pass the selected place objects exactly as they appeared in Pine\'s options.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      message_id: Type.String({
        description: 'The location selection request\'s message_id from the event.',
      }),
      places: Type.Array(
        Type.Record(Type.String(), Type.Any()),
        {
          description:
            'Array of selected place objects from Pine\'s provided options. ' +
            'Pass them exactly as received from the event.',
        },
      ),
    }),
    async execute(
      _toolCallId: string,
      params: { session_id: string; message_id: string; places: Record<string, unknown>[] },
    ) {
      try {
        gateway.sendLocationSelection(params.session_id, params.message_id, params.places);
        return textResult({
          success: true,
          message: 'Location selection sent. Pine will continue with the chosen location(s).',
        });
      } catch (err) {
        return errorResult(`Failed to send location selection: ${(err as Error).message}`);
      }
    },
  };
}

function makePineDeleteAttachment(gateway: PineGateway) {
  return {
    name: 'pine_delete_attachment',
    description:
      'Delete a previously uploaded attachment. Use this to remove an incorrect or ' +
      'unnecessary file that was uploaded via pine_upload_attachment.',
    parameters: Type.Object({
      attachment_id: Type.String({
        description: 'The attachment ID returned by pine_upload_attachment.',
      }),
    }),
    async execute(_toolCallId: string, params: { attachment_id: string }) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        await client.sessions.deleteAttachment(params.attachment_id);
        return textResult({
          success: true,
          message: `Attachment ${params.attachment_id} deleted.`,
        });
      } catch (err) {
        return errorResult(`Failed to delete attachment: ${(err as Error).message}`);
      }
    },
  };
}

function makePineUpdateCallReminder(gateway: PineGateway) {
  return {
    name: 'pine_update_call_reminder',
    description:
      'Update a scheduled call reminder for a Pine Assistant session. ' +
      'Use this to reschedule or enable/disable a call that Pine has scheduled. ' +
      'Always confirm the desired time with the user before calling this tool.',
    parameters: Type.Object({
      session_id: Type.String({ description: 'The Pine Assistant session ID' }),
      message_id: Type.String({
        description: 'The call reminder\'s message_id from the event.',
      }),
      scheduled_time: Type.String({
        description: 'ISO 8601 datetime for the call, e.g. "2026-02-18T15:30:00Z".',
      }),
      enabled: Type.Boolean({
        description: 'True to enable/schedule the reminder, false to disable/cancel it.',
      }),
    }),
    async execute(
      _toolCallId: string,
      params: { session_id: string; message_id: string; scheduled_time: string; enabled: boolean },
    ) {
      const client = gateway.getClient();
      if (!client) return errorResult('Pine Assistant not connected');
      try {
        await client.sessions.updateScheduledCallReminder(
          params.session_id,
          params.message_id,
          params.scheduled_time,
          params.enabled,
        );
        const status = params.enabled ? 'enabled' : 'disabled';
        return textResult({
          success: true,
          message: `Call reminder ${status} for ${params.scheduled_time}.`,
        });
      } catch (err) {
        return errorResult(`Failed to update call reminder: ${(err as Error).message}`);
      }
    },
  };
}

// ── Registration ────────────────────────────────────────────────────────

export function registerTools(api: any, gateway: PineGateway): void {
  const channelRuntime = (api.runtime?.channel ?? null) as ChannelRuntimeRef | null;

  // Register as a factory (OpenClawPluginToolFactory). OpenClaw calls this per
  // agent turn with the calling session's context, giving us messageChannel and
  // sessionKey to track which user channel each Pine session originates from.
  api.registerTool(
    (toolCtx: ToolFactoryContext) => {
      return [
        makePineCreateSession(gateway, toolCtx, channelRuntime),
        makePineTaskStart(gateway),
        makePineTaskStop(gateway),
        makePineSocialShare(gateway),
        makePineUploadAttachment(gateway),
        makePineSendMessage(gateway, toolCtx, channelRuntime),
        makePineSessions(gateway, toolCtx, channelRuntime),
        makePineSendFormResponse(gateway),
        makePineSendAuthConfirmation(gateway),
        makePineSendLocationResponse(gateway),
        makePineSendLocationSelection(gateway),
        makePineDeleteAttachment(gateway),
        makePineUpdateCallReminder(gateway),
      ];
    },
    {
      names: [
        'pine_create_session',
        'pine_task_start',
        'pine_task_stop',
        'pine_social_share',
        'pine_upload_attachment',
        'pine_send_message',
        'pine_sessions',
        'pine_send_form_response',
        'pine_send_auth_confirmation',
        'pine_send_location_response',
        'pine_send_location_selection',
        'pine_delete_attachment',
        'pine_update_call_reminder',
      ],
    },
  );
}
