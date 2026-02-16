/**
 * Format Pine Assistant Socket.IO events into human-readable text for the OpenClaw agent.
 */

import { S2CEvent, PineAI, type ChatEvent } from 'pine-assistant';

export function formatEventForAgent(event: ChatEvent, sessionId: string): string | null {
  const data = event.data as Record<string, unknown> | undefined;

  switch (event.type) {
    case S2CEvent.SESSION_TEXT: {
      const content = (data?.content as string) ?? '';
      return content || null;
    }

    case S2CEvent.SESSION_STATE: {
      const state = (data?.content as string) ?? '';
      return `[Session state: ${state}]`;
    }

    case S2CEvent.SESSION_FORM_TO_USER: {
      const msg = (data?.message_to_user as string) ?? '';
      const form = data?.form as { fields?: Array<{ name: string; label?: string; type?: string }> } | undefined;
      let text = `Pine Assistant needs information: ${msg}\n`;
      if (form?.fields) {
        for (const f of form.fields) {
          text += `- ${f.name} (${f.type ?? 'text'}): ${f.label ?? f.name}\n`;
        }
      }
      text += '\nRespond with JSON: {"field_name": "value"}';
      return text;
    }

    case S2CEvent.SESSION_TASK_READY: {
      const required = (data?.required as number) ?? 0;
      return `[Task ready] Credits required: ${required}. Call pine_task_start to begin. Pro subscription recommended.`;
    }

    case S2CEvent.SESSION_TASK_FINISHED: {
      const completion = data?.completion as {
        result_title?: string; result_description?: string;
        show_share_buttons?: boolean; share_text?: string;
      } | undefined;
      const title = completion?.result_title ?? 'Task complete';
      const desc = completion?.result_description ?? '';
      let msg = `[Task complete] ${title}${desc ? ` — ${desc}` : ''}`;
      if (completion?.show_share_buttons) {
        msg += '\n\nShare your success to earn Pine Assistant credits! Use `pine_social_share` to share on LinkedIn, X, or Facebook.';
        if (completion.share_text) msg += `\nSuggested share text: "${completion.share_text}"`;
      }
      return msg;
    }

    case S2CEvent.SESSION_INTERACTIVE_AUTH_CONFIRMATION: {
      const msg = (data?.message_to_user as string) ?? 'Verification required';
      return `[Action needed] ${msg}. Respond with the verification information.`;
    }

    case S2CEvent.SESSION_THREE_WAY_CALL: {
      const content = (data?.content as string) ?? '';
      const number = (data?.caller_id_number as string) ?? '';
      return `[Three-way call] ${content} Caller: ${number}. Answer your phone.`;
    }

    case S2CEvent.SESSION_REWARD: {
      const chargeType = (data?.charge_type as string) ?? 'unknown';
      const url = PineAI.sessionUrl(sessionId);
      if (chargeType === 'subscription' || chargeType === 'free') {
        return `[Payment] ${chargeType} — no payment needed. Call pine_task_start to begin.`;
      }
      return `[Payment] charge_type: ${chargeType}. Pay at: ${url}`;
    }

    case S2CEvent.SESSION_WORK_LOG_PART: {
      const stepId = (data?.step_id as string) ?? '';
      const text = (data?.text as string) ?? '';
      const status = (data?.status as string) ?? '';
      return `[Work log] ${stepId}: ${status} ${text}`.trim();
    }

    case S2CEvent.SESSION_ERROR: {
      const code = (data?.code as string) ?? 'unknown';
      const message = (data?.message as string) ?? '';
      return `[Pine Assistant error] ${code}: ${message}`;
    }

    case S2CEvent.SESSION_INPUT_STATE:
      // Used internally for gating; don't dispatch to agent
      return null;

    case S2CEvent.SESSION_THINKING: {
      const steps = (data?.steps as Array<{ title?: string; content?: string }>) ?? [];
      if (steps.length === 0) return null;
      return `[Thinking] ${steps.map((s) => s.title ?? s.content ?? '').join(', ')}`;
    }

    default:
      // Pass through ALL unknown events — the OpenClaw agent is intelligent
      // enough to interpret any message type, including future ones.
      if (data) {
        const summary = JSON.stringify(data).slice(0, 500);
        return `[${event.type}] ${summary}`;
      }
      return `[${event.type}]`;
  }
}
