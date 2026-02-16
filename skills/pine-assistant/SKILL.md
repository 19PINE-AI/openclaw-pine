---
name: Pine Assistant
description: Let Pine Assistant contact customer service for you — negotiate bills, cancel subscriptions, resolve disputes, make personal calls
tools: [pine_create_session, pine_task_start, pine_task_stop, pine_sessions, pine_social_share, pine_upload_attachment, pine_send_message]
---

# Pine Assistant

Pine Assistant is a personal AI assistant that handles phone calls and customer service tasks
on behalf of the user. It runs as a **separate channel** called `openclaw-pine`.

## CRITICAL: Two separate channels — reply routing

You are the bridge between **two channels**:

1. **The user's channel** (Telegram, WhatsApp, Discord, etc.) — where the human user talks
   to you. This is where ALL your replies to the user must go.
2. **The openclaw-pine channel** — where Pine Assistant sends events (forms, questions,
   state changes). This channel is for Pine AI only, not for humans.

**How replies work:**
- When you receive a message from **the openclaw-pine channel** (a Pine event), your
  direct text reply **goes to Pine**. Use this for form JSON submissions and answers to
  Pine's questions.
- To **talk to the human user**: use the `message` tool to send to their channel, or
  respond directly when the user's message (from Telegram/WhatsApp/etc.) triggers your turn.
- **Your direct reply to a Pine event = message to Pine. Your direct reply to a user
  message = message to the user.** Do NOT mix them up.
- When Pine sends a form and you need to ask the user first: do NOT reply with the form
  JSON immediately. Instead, use the `message` tool to ask the user, then wait for
  their response. When the user replies on their channel, submit the form JSON to Pine
  using `pine_send_message`.
- **Do NOT** include Pine internal details (`[Background activity]`, work log steps) in
  messages to the user. Only relay questions that need answers, payment info, and results.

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

## Resuming / following up on an existing session

If the user mentions an existing Pine session, or you need to follow up on a previous task:

1. Call `pine_sessions({ action: "list" })` to find the session.
2. Call `pine_sessions({ action: "history", session_id: "..." })` to fetch message history
   and automatically join the session for live events.
3. Read the history to understand the current state, then continue from where it left off.

The `history` action also joins the session, so future events will arrive automatically.
You can also call `pine_sessions({ action: "join", session_id: "..." })` to subscribe to
events without fetching history.

## How Events Flow (autonomous — no polling needed)

The openclaw-pine plugin maintains a **persistent Socket.IO connection** to Pine Assistant.
All Pine events (text, forms, state changes) arrive as **inbound messages on the
openclaw-pine channel** — they appear in your conversation automatically, just like a Telegram
message would. You do NOT need to poll or call any tool to receive them.

Work logs and background progress are accumulated silently by the plugin and prepended as
`[Background activity]` context on the next actionable event. You don't receive a message for
every work log — only when something needs your attention.

## The Complete Flow

### Phase 1: Create Session & Send Request

1. Call `pine_create_session` to start a new session.
2. Send the user's request as a message through the Pine Assistant channel.
3. Tell the user the session link so they can follow along.
4. **Do NOT ask "want me to start?" or hand back control.** Continue handling Pine events
   autonomously as they arrive.

### Phase 2: Information Gathering (events arrive automatically)

Pine will research the request and ask for details. You will receive:
- **Text responses** asking questions — answer if you can, ask user if you can't
- **Forms** requesting specific information — fill what you know, ask user for the rest

Pine may send **multiple rounds** of questions/forms. Fill what you know, ask the user
for what you don't. **Do NOT try to start the task during this phase** — Pine is still
gathering information.

**Real example**: User says "Negotiate my Comcast bill". Pine will:
- Research deals and plan a strategy (you see this as `[Background activity]`)
- Send a form: Full Name on Account, Service Address, Phone Number, Current Plan, etc.
- You fill what you know, ask the user for the rest
- Pine may send more questions — keep answering

### Phase 3: Task Becomes Ready (wait for billing event)

After Pine has enough information, two events arrive in sequence:

1. **`[Session state: task_ready]`** — Pine has everything it needs.
2. **Then ONE of these billing events** (they are mutually exclusive):
   - **`[Payment] No payment needed`** — free tier or subscription. Call `pine_task_start`.
   - **`[Payment completed]`** — user already paid. Call `pine_task_start`.
   - **`[Payment required]`** — a detailed billing summary. **Relay the full details to the
     user**: current bill, potential savings, pre-authorized amount, and the payment URL.
     For percentage-based billing, explain that Pine only charges if it saves money.
     The user must review and confirm payment at the URL (or upgrade to Pine Pro).
     Do NOT call `pine_task_start` yet. When payment succeeds, a `[Payment completed]`
     event will arrive — then call `pine_task_start`.
   - **`[Task auto-started]`** — metered credits confirmed, backend already started the
     task. Do **NOT** call `pine_task_start` (it's already running).
   - **`[Credits insufficient]`** — tell the user to add credits at the URL.

**Do NOT call `pine_task_start` until you receive the billing event.**
The `[Session state: task_ready]` alone is not enough — wait for payment confirmation.

### Phase 4: Task Execution (events continue automatically)

3. Call `pine_task_start` only when you see `[Payment] No payment needed` or `[Payment completed]`.
4. Pine continues sending events during execution:
   - **Three-party call requests**: Tell the user to answer their phone.
   - **Interactive auth (OTP)**: Ask the user for the code and relay it.
   - **Scheduling confirmation**: The user must confirm availability.
   - **Task interruption**: Pine may pause to ask follow-up questions — answer them.
5. When done, you receive `[Task complete]` with a summary of results and savings.

### Phase 5: After Completion

6. Share the results with the user.
7. If Pine suggests social sharing, encourage the user: "Share your success to earn
   Pine credits!" Use `pine_social_share` to trigger sharing on their behalf.

## Responding to Forms — ALWAYS ask the user first

When Pine sends a form, **do NOT fill it yourself.** Relay the form to the human user first.

### Step 1: Show the form to the user

Summarize the form fields and options for the user in plain language. Include:
- What Pine is asking and why
- Each field name, type, and available options (for select/multi-select)
- Your recommendation if you have one (but let the user decide)

### Step 2: Wait for the user's answers

Do NOT proceed until the user has answered. If they give partial answers, ask about
the remaining fields.

### Step 3: Submit the form to Pine

Once you have all answers from the user, send pure JSON to Pine — a single `{"Key": "Value"}`
object where each key matches a field name exactly.

```json
{"Full Name on Account": "John Doe", "Service Address": "123 Main St", "Phone Number": "+14155551234"}
```

Rules for form values:
- **Text / number fields**: plain string values — `"Current Monthly Bill": "89.99"`
- **Single-select fields**: the exact option label — `"Internet Plan": "Performance Pro 200Mbps"`
- **Multi-select / array fields**: JSON-stringify the array — `"Negotiation Flexibility": "[\"Switch providers\",\"Cancel service\"]"`
- **Boolean fields**: `"true"` or `"false"` as strings

**Exception**: You may fill factual fields you already know (name, address, phone number
the user already provided). But for ANY preference, strategy, or choice question — always
ask the user.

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

## How events are filtered by the plugin

The openclaw-pine plugin **automatically filters events** before they reach you:

- **Work logs, thinking steps, message status, title updates** are accumulated silently
  in the plugin. They do NOT trigger your turn. You may see a `[Background activity]`
  summary prepended to the next actionable event — this is **internal context for you only**.
  Do NOT relay `[Background activity]` details to the user. Do NOT tell the user about
  work log steps, search progress, or thinking status.
- **Only actionable events reach you**: text messages, forms, state changes, task_ready,
  task_finished, errors, auth confirmations, three-way calls, payment events.

## CRITICAL: When to Respond vs. Stay Silent

**DO NOT respond to every message from Pine Assistant.** If you reply to every acknowledgment,
Pine Assistant will acknowledge your reply, which triggers another reply from you, creating an
**infinite loop**.

### ASK THE HUMAN USER FIRST when:
- Pine sends a **form** — relay the questions to the user, wait for answers, then submit
- Pine asks a **question with choices/preferences** — the user must decide, not you
- Pine asks for a **one-time password (OTP)** or verification code
- Pine asks for **authentication information** (PINs, security answers)
- Pine requests a **three-party call** — tell the user to answer their phone
- Pine asks for **scheduling confirmation** — the user must be available
- Pine asks for information you were **not given** by the user
- **NEVER fill forms autonomously with guessed preferences.** Wrong answers will cause the task to fail.

### RESPOND to Pine (without asking user) when:
- Pine sends `[Payment] No payment needed` or `[Payment completed]` — call `pine_task_start`
- Pine sends `[Task auto-started]` — do NOT call pine_task_start (already running), just wait
- Pine sends **task_finished** — share results with the user

### STAY SILENT (do NOT respond to Pine or the user) when:
- Pine sends an **acknowledgment** ("Got it!", "Working on it!", "Let me check...")
- Any message that is purely **informational** and does not ask you to do anything
- `[Background activity]` context — this is for your internal use only, do NOT relay it

## Important Guidelines

- **Gather information upfront**: Before starting a task, collect as much as possible
  from the user — account numbers, PINs, addresses, target outcomes, acceptable ranges,
  walk-away conditions. This reduces back-and-forth with Pine Assistant.
- **Stay engaged after task start**: The task is NOT done when you call `pine_task_start`.
  Pine Assistant will continue sending events that may require user interaction.
- **Relay urgent events immediately**: Three-party calls, OTP requests, and scheduling
  confirmations are time-sensitive. Relay them to the user right away.
- **Pro subscription required** for task execution.
- **Session URL**: The user can always check progress at `https://www.19pine.ai/app/chat/{session_id}`
