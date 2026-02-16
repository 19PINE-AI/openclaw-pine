---
name: Pine Assistant
description: Let Pine Assistant contact customer service for you — negotiate bills, cancel subscriptions, resolve disputes, make personal calls
tools: [pine_create_session, pine_task_start, pine_task_stop, pine_sessions, pine_social_share, pine_upload_attachment, pine_send_message]
---

# Pine Assistant

Pine Assistant is a personal AI assistant that handles phone calls and customer service tasks
on behalf of the user. It runs as a channel — events from Pine Assistant arrive as inbound
messages automatically. You do NOT need to poll.

## When to use Pine Assistant

Use Pine Assistant when the user wants:
- **Customer service tasks**: negotiate bills, cancel subscriptions, dispute charges, file complaints, get refunds
- **Personal calls**: call someone to deliver a message, schedule appointments, make reservations
- **Any task involving phone calls, email, or web research** on the user's behalf

Do NOT use Pine Assistant for general-purpose AI voice calls where the developer controls the
conversation (interviews, sales, brainstorming). Use pine_voice_call for those.

## Before you start: check authentication

If any Pine Assistant tool returns **"Pine Assistant not connected"**, it means the plugin is not
authenticated yet. Follow the `pine-assistant-auth` skill to set up authentication first, then
come back here.

## The Complete Flow

A typical Pine Assistant task follows this sequence. Stay engaged throughout — do NOT assume
the task is done after starting.

### Phase 1: Information Gathering

1. Call `pine_create_session` to start a new session.
2. Send the user's request as a message through the Pine Assistant channel.
3. Pine Assistant responds with **work logs** (researching, planning) and then either:
   - A **text response** asking questions, OR
   - A **form** requesting specific information (account details, addresses, etc.)
4. If Pine Assistant sends a form, respond with JSON matching the field names.
5. Pine Assistant may send **multiple rounds** of questions/forms. Answer what you know,
   ask the user for what you don't.

**Real example**: User says "Negotiate my Comcast bill". Pine Assistant will:
- Show work logs: "Think and plan solutions", "Research current Comcast deals"
- Send a form with fields like: Full Name on Account, Service Address, Phone Number,
  Current Internet Plan Speed, Negotiation Flexibility
- You fill what you know, ask the user for the rest

### Phase 2: Task Execution

6. When Pine Assistant has enough info, you receive `[Session state: task_ready]`.
7. You may receive a `[Payment]` event. If `charge_type` is `subscription` or `free`,
   proceed. Otherwise, tell the user to pay at `https://www.19pine.ai/app/chat/{session_id}`.
8. Call `pine_task_start` to begin execution.
9. **Stay engaged** — Pine Assistant continues sending events during execution:
   - **Work logs**: "Calling Comcast...", "Connected to representative", "Negotiating..."
   - **Three-party call requests**: Pine Assistant may ask the user to join a call for identity
     verification. Tell the user to answer their phone.
   - **Interactive auth (OTP)**: Pine Assistant may need a verification code sent to the user's
     phone. Ask the user for the code and relay it.
   - **Scheduling confirmation**: Pine Assistant may propose a call time and ask for confirmation
     before proceeding.
   - **Task interruption**: Pine Assistant may pause to ask follow-up questions. Answer them.
10. When done, you receive `[Task complete]` with a summary of results and savings.

### Phase 3: After Completion

11. Share the results with the user.
12. If Pine Assistant suggests social sharing, encourage the user: "Share your success to earn
    Pine credits!" Use `pine_social_share` to trigger sharing on their behalf.

## Responding to Forms

When Pine Assistant sends a form, you MUST reply with **pure JSON** — a single `{"Key": "Value"}` object
where each key matches a field name from the form exactly. Do NOT wrap it in markdown, do NOT
add commentary before or after. Just the raw JSON string as your message.

```json
{"Full Name on Account": "John Doe", "Service Address": "123 Main St", "Phone Number": "+14155551234"}
```

Rules for form values:
- **Text / number fields**: plain string values — `"Current Monthly Bill": "89.99"`
- **Single-select fields**: the exact option label — `"Internet Plan": "Performance Pro 200Mbps"`
- **Multi-select / array fields**: JSON-stringify the array — `"Negotiation Flexibility": "[\"Switch providers\",\"Cancel service\"]"`
- **Boolean fields**: `"true"` or `"false"` as strings
- **Fill every field** in the form. If you don't know a value, ask the user before responding.

## Uploading Documents & Sending Attachments

For tasks like bill disputes, the user may need to upload evidence (bills, screenshots).

1. Upload the file with `pine_upload_attachment` — returns attachment metadata (id, name, etc.)
2. Send a message with the attachments using `pine_send_message`:
   - Pass the `session_id`, a `content` message, and the `attachments` array from step 1
   - Example: upload returns `[{"id": "abc123", "name": "bill.pdf", ...}]`,
     then call `pine_send_message` with `attachments: [{"id": "abc123", "name": "bill.pdf", ...}]`

Use `pine_send_message` whenever you need to include attachments. For plain text messages
without attachments, the normal channel outbound works fine.

## Handling Unknown Events

Pine Assistant may send event types you don't recognize. **Always relay the raw content to the
user.** Pine Assistant evolves rapidly and may add new interaction types. The content is always
human-readable.

## CRITICAL: When to Respond vs. Stay Silent

Pine Assistant behaves like a real human assistant. When you send a message, Pine Assistant typically:
1. First sends a quick acknowledgment ("Got it!", "On it!", "Let me check...")
2. Then does the actual work (research, calls, etc.)
3. Then sends the substantive response (form, results, next steps)

**DO NOT respond to every message from Pine Assistant.** If you reply to every acknowledgment,
Pine Assistant will acknowledge your reply, which triggers another reply from you, creating an
**infinite loop**.

### RESPOND when:
- Pine Assistant sends a **form** — reply with ONLY a JSON object `{"Field Name": "value", ...}` matching the form fields. No extra text, just the JSON.
- Pine Assistant asks a **specific question** that requires an answer and you can answer confidently
- Pine Assistant sends **task_ready** — call `pine_task_start`
- Pine Assistant sends **task_finished** — share results with the user

### STAY SILENT when:
- Pine Assistant sends an **acknowledgment** ("Got it!", "Working on it!", "Let me check...")
- Pine Assistant sends **work logs** (status updates about what it's doing)
- Pine Assistant sends **state changes** (session:state, session:input_state)
- Pine Assistant sends **title updates**
- Pine Assistant sends **message status** updates (received, delivered, processed)
- Any message that is purely **informational** and does not ask you to do anything

### ASK THE HUMAN USER when:
- Pine Assistant asks for a **one-time password (OTP)** or verification code — you do NOT have this
- Pine Assistant asks for **authentication information** (PINs, security answers) — do NOT guess
- Pine Assistant asks about **user preferences** you don't know (acceptable price range, willingness to switch providers)
- Pine Assistant requests a **three-party call** — tell the user to answer their phone
- Pine Assistant asks for **scheduling confirmation** (proposed call time) — the user needs to be ready to answer the three-party call
- Pine Assistant asks for information you were **not given** by the user
- **NEVER hallucinate answers.** If you don't know, ask the human. Wrong answers (fake OTPs, guessed PINs) will cause the task to fail.

## Important Guidelines

- **Gather information upfront**: Before starting a task, collect as much as possible
  from the user — account numbers, PINs, addresses, target outcomes, acceptable ranges,
  walk-away conditions. This reduces back-and-forth with Pine Assistant.
- **Stay engaged after task start**: The task is NOT done when you call `pine_task_start`.
  Pine Assistant will continue sending events that may require user interaction.
- **Relay urgent events immediately**: Three-party calls, OTP requests, and scheduling
  confirmations are time-sensitive. Relay them to the user right away.
- **Don't relay noise**: Work logs, status updates, and acknowledgments are background
  information. Only relay them if the user specifically asks
- **Pro subscription required** for task execution.
- **Session URL**: The user can always check progress at `https://www.19pine.ai/app/chat/{session_id}`
