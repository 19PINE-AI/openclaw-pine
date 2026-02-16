#!/usr/bin/env node
/**
 * Example: Bill negotiation via Pine AI SDK.
 *
 * Full multi-interaction flow: chat -> forms -> task start -> work logs ->
 * possible three-party call / OTP -> task completion -> social sharing.
 *
 * Usage:
 *   PINE_ACCESS_TOKEN=... PINE_USER_ID=... node negotiate-bill.mjs
 */

import { PineAI, S2CEvent } from 'pine-assistant';
import * as readline from 'readline';

const client = new PineAI({
  accessToken: process.env.PINE_ACCESS_TOKEN,
  userId: process.env.PINE_USER_ID,
});

function prompt(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(r => rl.question(q, a => { rl.close(); r(a.trim()); }));
}

// Known form field values — fill what you know, leave rest empty
const KNOWN_FIELDS = {
  'Full Name on Account': 'Jane Smith',
  'Service Address': '123 Main St, Anytown, CA 90210',
  'Phone Number on Account': '+15551234567',
  'Email Address on Account': 'jane.smith@example.com',
};

async function main() {
  await client.connect();
  console.log('Connected to Pine AI\n');

  const session = await client.sessions.create();
  const sid = session.id;
  console.log(`Session: ${sid}`);
  console.log(`Web: ${PineAI.sessionUrl(sid)}\n`);

  await client.joinSession(sid);

  // Phase 1: Send the negotiation request
  console.log('> Sending negotiation request...\n');
  for await (const event of client.chat(sid, 'I want to negotiate my Comcast internet bill down. Please help me get the best deal.')) {
    await handleEvent(event, sid);
  }

  // Phase 2: Multi-round interaction loop
  let finished = false;
  let rounds = 0;
  while (!finished && rounds < 50) {
    rounds++;
    for await (const event of client.listen(sid)) {
      finished = await handleEvent(event, sid);
      if (finished) break;
    }
  }

  // Phase 3: Social sharing
  if (finished) {
    const share = await prompt('\nShare your success on social media? (y/n): ');
    if (share.toLowerCase() === 'y') {
      try {
        const result = await client.sessions.socialShare(sid, 'x', `https://www.19pine.ai/app/chat/${sid}`);
        console.log(`Shared! Earned ${result.amount} credits.`);
      } catch (e) {
        console.log(`Share failed: ${e.message}`);
      }
    }
  }

  client.leaveSession(sid);
  client.disconnect();
}

async function handleEvent(event, sid) {
  const d = event.data ?? {};

  switch (event.type) {
    case S2CEvent.SESSION_TEXT:
      console.log(`\n[Pine AI] ${d.content ?? ''}\n`);
      break;

    case S2CEvent.SESSION_FORM_TO_USER: {
      console.log(`\n[Form] ${d.message_to_user ?? ''}`);
      const fields = d.form?.fields ?? [];
      const response = {};
      const unknown = [];

      for (const f of fields) {
        console.log(`  - ${f.name} (${f.type}): ${f.label ?? f.name}`);
        // Fill from known fields
        const known = KNOWN_FIELDS[f.name];
        if (known) {
          response[f.name] = known;
          console.log(`    -> Auto-filled: ${known}`);
        } else if (f.prefilled) {
          response[f.name] = f.prefilled;
          console.log(`    -> Prefilled: ${f.prefilled}`);
        } else {
          unknown.push(f.name);
          // Ask user for unknown fields
          const answer = await prompt(`    Enter ${f.name}: `);
          response[f.name] = answer;
        }
      }

      console.log('\n> Submitting form...\n');
      client.sendFormResponse(sid, event.messageId ?? '0', response);
      break;
    }

    case S2CEvent.SESSION_TASK_READY:
      console.log(`\n[Task Ready] Credits required: ${d.required}`);
      console.log('> Starting task...');
      try {
        await client.sessions.startTask(sid);
        console.log('  Task started! Monitoring progress...\n');
      } catch (e) {
        console.log(`  Failed: ${e.message}`);
        console.log(`  Pay at: ${PineAI.sessionUrl(sid)}`);
      }
      break;

    case S2CEvent.SESSION_TASK_FINISHED: {
      const c = d.completion;
      console.log('\n========== TASK COMPLETE ==========');
      console.log(`  Result: ${c?.result_title ?? d.status ?? 'Done'}`);
      if (c?.result_description) console.log(`  ${c.result_description}`);
      if (c?.summary) {
        const s = c.summary;
        if (s.money_saved) console.log(`  Money saved: $${s.money_saved} ${s.money_saved_currency ?? ''}`);
        if (s.calls_made) console.log(`  Calls made: ${s.calls_made}`);
        if (s.time_saved_minutes) console.log(`  Time saved: ${s.time_saved_minutes} min`);
      }
      console.log('====================================');
      return true; // finished
    }

    case S2CEvent.SESSION_INTERACTIVE_AUTH_CONFIRMATION:
      console.log(`\n[AUTH NEEDED] ${d.message_to_user ?? 'Verification required'}`);
      if (d.verification_types) console.log(`  Types: ${d.verification_types.join(', ')}`);
      if (d.user_phone) console.log(`  Phone: ${d.user_phone}`);
      console.log('  -> Please check your phone for a verification code or call.');
      // In a real agent, you'd ask the user for the OTP and relay it
      break;

    case S2CEvent.SESSION_THREE_WAY_CALL:
      console.log(`\n[THREE-WAY CALL] ${d.content ?? ''}`);
      console.log(`  Caller: ${d.caller_first_name ?? ''} at ${d.caller_id_number ?? ''}`);
      console.log('  -> ANSWER YOUR PHONE to join the call.');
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
      if (d.text) console.log(`[Work] ${d.text.slice(0, 200)}`);
      break;

    case S2CEvent.SESSION_REWARD:
      console.log(`[Payment] charge_type: ${d.charge_type}`);
      if (d.charge_type !== 'subscription' && d.charge_type !== 'free') {
        console.log(`  Pay at: ${PineAI.sessionUrl(sid)}`);
      }
      break;

    case S2CEvent.SESSION_INPUT_STATE:
    case S2CEvent.SESSION_MESSAGE_STATUS:
      break; // suppress noise

    default:
      // Pass through unknown events
      console.log(`[${event.type}] ${JSON.stringify(d).slice(0, 200)}`);
  }
  return false;
}

main().catch(e => { console.error(e); process.exit(1); });
