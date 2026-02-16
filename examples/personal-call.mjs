#!/usr/bin/env node
/**
 * Example: Personal call via Pine AI SDK.
 *
 * Pine AI calls someone on your behalf to deliver a message.
 * Demonstrates: session creation, chat, form handling, task start, task monitoring.
 *
 * Usage:
 *   PINE_ACCESS_TOKEN=... PINE_USER_ID=... node personal-call.mjs
 */

import { PineAI, S2CEvent } from 'pine-ai';

const client = new PineAI({
  accessToken: process.env.PINE_ACCESS_TOKEN,
  userId: process.env.PINE_USER_ID,
});

async function main() {
  await client.connect();
  console.log('Connected to Pine AI\n');

  const session = await client.sessions.create();
  console.log(`Session: ${session.id}`);
  console.log(`Web: ${PineAI.sessionUrl(session.id)}\n`);

  await client.joinSession(session.id);

  // Phase 1: Send the request
  console.log('> Sending call request...\n');
  for await (const event of client.chat(
    session.id,
    'Please call my wife Jiaying at +14259613071 to tell her I have an urgent business meeting and will not be back home for dinner tonight. I will be back home at 11PM. Please be polite and apologetic.',
  )) {
    handleEvent(event);
  }

  // Phase 2: Monitor task lifecycle (forms, task_ready, task execution, completion)
  let finished = false;
  while (!finished) {
    for await (const event of client.listen(session.id)) {
      handleEvent(event);

      if (event.type === S2CEvent.SESSION_TASK_READY) {
        console.log('\n> Starting task...');
        try {
          await client.sessions.startTask(session.id);
          console.log('  Task started!\n');
        } catch (e) {
          console.log(`  Failed: ${e.message}. Pay at: ${PineAI.sessionUrl(session.id)}`);
        }
      }

      if (event.type === S2CEvent.SESSION_FORM_TO_USER) {
        // For personal calls, Pine AI may ask about timing/timezone
        // Auto-respond with clarification
        const fields = event.data?.form?.fields ?? [];
        const response = {};
        for (const f of fields) {
          // Fill with reasonable defaults; in production, ask the user
          response[f.name] = f.prefilled ?? '';
        }
        console.log('> Submitting form response...\n');
        client.sendFormResponse(session.id, event.messageId ?? '0', response);
      }

      if (event.type === S2CEvent.SESSION_TASK_FINISHED) {
        finished = true;
        const c = event.data?.completion;
        console.log(`\nTask complete: ${c?.result_title ?? 'Done'}`);
        if (c?.result_description) console.log(`  ${c.result_description}`);
        break;
      }
    }
  }

  client.leaveSession(session.id);
  client.disconnect();
}

function handleEvent(event) {
  const d = event.data ?? {};
  switch (event.type) {
    case S2CEvent.SESSION_TEXT:
      console.log(`[Pine AI] ${d.content ?? ''}`);
      break;
    case S2CEvent.SESSION_FORM_TO_USER:
      console.log(`[Form] ${d.message_to_user ?? ''}`);
      for (const f of d.form?.fields ?? []) {
        console.log(`  - ${f.name}: ${f.label ?? f.name}`);
      }
      break;
    case S2CEvent.SESSION_STATE:
      console.log(`[State] ${d.content}`);
      break;
    case S2CEvent.SESSION_WORK_LOG:
      for (const s of d.steps ?? []) {
        console.log(`[Work] ${s.step_title ?? s.id}: ${s.status}`);
      }
      break;
    case S2CEvent.SESSION_WORK_LOG_PART:
      if (d.text) console.log(`[Work] ${d.text.slice(0, 150)}`);
      break;
    case S2CEvent.SESSION_TASK_READY:
      console.log(`[Ready] Credits required: ${d.required}`);
      break;
    case S2CEvent.SESSION_TASK_FINISHED:
      break; // handled in main loop
    default:
      console.log(`[${event.type}] ${JSON.stringify(d).slice(0, 200)}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
