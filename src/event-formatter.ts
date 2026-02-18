/**
 * Format Pine Assistant Socket.IO events into human-readable text for the OpenClaw agent.
 *
 * Returns a string for events that should reach the agent (actionable or contextual),
 * or null for events that should be completely ignored.
 *
 * Note: the gateway's SILENT_EVENT_TYPES set decides which formatted strings are
 * accumulated silently vs dispatched. This formatter just produces the text.
 */

import { S2CEvent, PineAI, type ChatEvent } from 'pine-assistant';

export function formatEventForAgent(event: ChatEvent, sessionId: string): string | null {
  const data = event.data as Record<string, unknown> | undefined;

  switch (event.type) {
    // ── Actionable events (dispatched to agent) ──────────────────────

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
      const form = data?.form as { fields?: Array<{ name: string; label?: string; type?: string; options?: string[]; description?: string }> } | undefined;
      const mid = event.messageId ?? '';
      let text = `[FORM — ACTION REQUIRED]${mid ? ` (message_id: ${mid})` : ''}\n`;
      text += `Pine Assistant needs the following information from the user. Relay this form to the user and wait for their answers.\n\n${msg}\n\nForm fields:\n`;
      if (form?.fields) {
        for (const f of form.fields) {
          text += `- ${f.name}`;
          if (f.type) text += ` (${f.type})`;
          if (f.description) text += `: ${f.description}`;
          if (f.options?.length) text += ` — options: ${f.options.join(', ')}`;
          text += '\n';
        }
      }
      text += '\nAfter getting answers from the user, submit via pine_send_form_response with the session_id, message_id, and form_data: {"field_name": "value"}.';
      text += ' Pass message_id "0" if the message_id is not shown above.';
      return text;
    }

    case S2CEvent.SESSION_TASK_READY: {
      // Metered (credits) billing — mutually exclusive with SESSION_REWARD.
      const required = (data?.required as number) ?? 0;
      const suggested = (data?.suggested as number) ?? 0;
      const confirmed = (data?.confirmed as boolean) ?? false;
      if (confirmed) {
        // Backend auto-starts the task when credits are sufficient — do NOT call pine_task_start.
        return `[Task auto-started] User has enough credits (${required} required). Task is starting automatically — do NOT call pine_task_start.`;
      }
      const url = PineAI.sessionUrl(sessionId);
      const suggestedHint = suggested > required ? ` (${suggested} suggested for best results)` : '';
      return (
        `[Credits insufficient] ${required} credits required${suggestedHint}.\n` +
        `The user needs to add credits before the task can start.\n` +
        `Tell the user to add credits at: ${url}\n` +
        `Once credits are added, a [Task auto-started] event will arrive automatically.`
      );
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
      const mid = event.messageId ?? '';
      const confId = (data?.confirmation_id as string) ?? '';
      const types = (data?.verification_types as string[]) ?? [];
      let text = `[AUTH NEEDED]${mid ? ` (message_id: ${mid})` : ''} ${msg}`;
      if (types.length) text += `\nVerification types: ${types.join(', ')}`;
      if (confId) text += `\nConfirmation ID: ${confId}`;
      text += '\nAsk the user for the verification data, then submit via pine_send_auth_confirmation.';
      text += ' NEVER guess OTPs, PINs, or security answers.';
      return text;
    }

    case S2CEvent.SESSION_THREE_WAY_CALL: {
      const content = (data?.content as string) ?? '';
      const number = (data?.caller_id_number as string) ?? '';
      return `[Three-way call] ${content} Caller: ${number}. Answer your phone.`;
    }

    case S2CEvent.SESSION_REWARD: {
      const chargeType = (data?.charge_type as string) ?? 'unknown';
      const status = (data?.status as string) ?? '';
      const content = (data?.content as string) ?? '';
      const url = PineAI.sessionUrl(sessionId);
      const currency = (data?.currency_symbol as string) ?? '$';

      // Free — can start immediately
      if (chargeType === 'free') {
        return `[Payment] No payment needed. Call pine_task_start to begin.`;
      }
      // Already paid (payment succeeded)
      if (status === 'succeeded') {
        return `[Payment completed] Payment received. Call pine_task_start to begin.`;
      }

      // Pending payment — build a detailed billing summary for the user
      const bill = (data?.original_bill_amount as number) ?? 0;
      const savings = (data?.estimated_savings as number) ?? 0;
      const pct = (data?.charge_percentage as number) ?? 0;
      const pctMin = (data?.charge_percentage_min as number) ?? 0;
      const fixedAmount = (data?.fixed_charge_amount as number) ?? 0;
      const fixedMin = (data?.fixed_charge_amount_min as number) ?? 0;

      const lines: string[] = [`[Payment required]`];
      if (content) lines.push(content);

      if (chargeType === 'percentage_based_one_time' || chargeType === 'percentage_based_recurring_bill_period') {
        lines.push(`Billing: Pay only for results — ${Math.round(pct * 100)}% of savings (min ${Math.round(pctMin * 100)}%).`);
        if (bill > 0) lines.push(`Current bill: ${currency}${bill}`);
        if (savings > 0) {
          const tipAmount = Math.round(savings * pct * 100) / 100;
          lines.push(`Potential savings: ${currency}${savings}`);
          lines.push(`Pre-authorized amount: ${currency}${tipAmount} (${Math.round(pct * 100)}% of ${currency}${savings})`);
        }
        lines.push(`If Pine doesn't save money, the user is only charged a nominal cost recovery fee.`);
      } else if (chargeType === 'fixed_fee' || chargeType === 'upfront_fixed_fee') {
        lines.push(`Billing: Fixed fee of ${currency}${fixedAmount}${fixedMin > 0 ? ` (min ${currency}${fixedMin})` : ''}.`);
        if (savings > 0) lines.push(`Potential savings: ${currency}${savings}`);
      } else {
        lines.push(`Billing type: ${chargeType}.`);
        if (savings > 0) lines.push(`Potential savings: ${currency}${savings}`);
      }

      lines.push('');
      lines.push(`The user can also upgrade to Pine Pro for unlimited tasks.`);
      lines.push(`Tell the user to review and confirm payment at: ${url}`);
      lines.push(`Once payment is confirmed, a [Payment completed] event will arrive — then call pine_task_start.`);

      return lines.join('\n');
    }

    case S2CEvent.SESSION_PAYMENT: {
      const url = PineAI.sessionUrl(sessionId);
      const status = (data?.status as string) ?? '';
      if (status === 'completed' || status === 'success') {
        return `[Payment completed] Payment received. Call pine_task_start to begin.`;
      }
      return `[Payment required] Complete payment at: ${url}`;
    }

    case S2CEvent.SESSION_ERROR: {
      const code = (data?.code as string) ?? 'unknown';
      const message = (data?.message as string) ?? '';
      return `[Pine Assistant error] ${code}: ${message}`;
    }

    case S2CEvent.SESSION_RETRY: {
      const message = (data?.message as string) ?? '';
      return `[Retry] ${message || 'Pine Assistant is retrying the operation.'}`;
    }

    case S2CEvent.SESSION_ASK_FOR_LOCATION: {
      const msg = (data?.message_to_user as string) ?? 'Location needed';
      const mid = event.messageId ?? '';
      return `[Location needed]${mid ? ` (message_id: ${mid})` : ''} ${msg}. Ask the user for their location (latitude/longitude), then submit via pine_send_location_response.`;
    }

    case S2CEvent.SESSION_RICH_CONTENT: {
      const content = (data?.content as string) ?? '';
      const richType = (data?.type as string) ?? '';
      return content ? `[${richType || 'Rich content'}] ${content}` : null;
    }

    case S2CEvent.SESSION_COMPUTER_USE_INTERVENTION: {
      const msg = (data?.message_to_user as string) ?? (data?.content as string) ?? '';
      return `[Action needed — computer use] ${msg || 'Pine Assistant needs help with a computer interaction.'}`;
    }

    case S2CEvent.SESSION_CONTINUE_IN_NEW_TASK: {
      const newSessionId = (data?.session_id as string) ?? '';
      const msg = (data?.message as string) ?? '';
      return `[Continue in new task] ${msg} New session: ${newSessionId || 'unknown'}`;
    }

    case S2CEvent.SESSION_SOCIAL_SHARING: {
      const shareText = (data?.share_text as string) ?? '';
      return `[Social sharing available] ${shareText || 'Share your results to earn credits! Use pine_social_share.'}`;
    }

    // ── Silent events (accumulated as background context) ────────────

    case S2CEvent.SESSION_WORK_LOG_PART: {
      const stepId = (data?.step_id as string) ?? '';
      const text = (data?.text as string) ?? '';
      const status = (data?.status as string) ?? '';
      return `[Work log] ${stepId}: ${status} ${text}`.trim();
    }

    case S2CEvent.SESSION_WORK_LOG: {
      const steps = (data?.steps as Array<{ step_title?: string; status?: string }>) ?? [];
      if (steps.length === 0) return null;
      return steps.map((s) => `[Work log] ${s.step_title ?? ''}: ${s.status ?? ''}`).join('\n');
    }

    case S2CEvent.SESSION_THINKING: {
      const steps = (data?.steps as Array<{ title?: string; content?: string }>) ?? [];
      if (steps.length === 0) return null;
      return `[Thinking] ${steps.map((s) => s.title ?? s.content ?? '').join(', ')}`;
    }

    case S2CEvent.SESSION_TASK_PROCESSING:
      return '[Task processing]';

    case S2CEvent.SESSION_ACTION_STATUS: {
      const action = (data?.action as string) ?? '';
      const status = (data?.status as string) ?? '';
      return `[Action] ${action}: ${status}`;
    }

    // ── Ignored events (null = not even accumulated) ─────────────────

    case S2CEvent.SESSION_LOCATION_SELECTION: {
      const msg = (data?.message_to_user as string) ?? '';
      const mid = event.messageId ?? '';
      const places = (data?.list as Array<Record<string, unknown>>) ?? [];
      let text = `[Location selection]${mid ? ` (message_id: ${mid})` : ''}`;
      if (msg) text += ` ${msg}`;
      text += `\nPine provided ${places.length} location option(s). Ask the user to choose, then submit via pine_send_location_selection.`;
      if (places.length > 0) {
        text += '\nOptions:\n';
        for (const p of places) {
          const name = (p.name as string) ?? (p.title as string) ?? '';
          const addr = (p.address as string) ?? (p.formatted_address as string) ?? '';
          text += `- ${name}${addr ? ` — ${addr}` : ''}\n`;
        }
      }
      return text;
    }

    case S2CEvent.SESSION_INPUT_STATE:
    case S2CEvent.SESSION_TEXT_PART:
    case S2CEvent.SESSION_DEBUG:
    case S2CEvent.SESSION_MESSAGE_STATUS:
    case S2CEvent.SESSION_UPDATE_TITLE:
    case S2CEvent.SESSION_CARD:
    case S2CEvent.SESSION_NEXT_TASKS:
    case S2CEvent.SESSION_OUTBOUND_NOTIFICATION:
      return null;

    default: {
      // Notification events
      const eventType = event.type as string;
      if (eventType === 'notification:credits_insufficient') {
        const url = PineAI.sessionUrl(sessionId);
        return `[Credits insufficient] Not enough credits. Top up or subscribe at: ${url}`;
      }
      if (eventType === 'notification:error') {
        const message = (data?.message as string) ?? '';
        return `[Notification error] ${message}`;
      }
      // All other notification events are noise
      if (eventType.startsWith('notification:')) {
        return null;
      }
      // Truly unknown event — pass through for forward compatibility
      if (data) {
        const summary = JSON.stringify(data).slice(0, 500);
        return `[${event.type}] ${summary}`;
      }
      return `[${event.type}]`;
    }
  }
}
