---
name: Pine Assistant
description: Pine Assistant handles tasks on the user's behalf via phone calls, computer use, email, and fax — customer service, reservations, personal calls, outreach, and more
tools: [pine_create_session, pine_task_start, pine_task_stop, pine_sessions, pine_social_share, pine_upload_attachment, pine_send_message, pine_send_form_response, pine_send_auth_confirmation, pine_send_location_response, pine_send_location_selection, pine_delete_attachment, pine_update_call_reminder]
---

# Pine Assistant

Pine Assistant is a personal AI agent that handles tasks on behalf of the user — primarily
via phone calls, but also through computer use (browser automation), emails, and faxes.
Pine is a **service with multiple sessions** — each task runs in its own session.

## CRITICAL: Session-scoped communication

Pine is NOT a simple channel — it manages **many independent sessions**. Each session
represents a separate task (e.g., negotiating a Comcast bill, booking a restaurant,
calling a consulate). You must always interact with Pine at the session level.

**Every Pine event you receive is prefixed with a session header:**
```
[Pine session: <session_id>]
<event content>
```

**Always read the session ID** from this header before acting. When using any Pine tool,
pass the correct `session_id` from the event header. Never assume there is only one
active session — the user may have several running concurrently.

**How replies work:**
- When you receive a Pine event, your **text reply goes to the human user** on their
  originating channel (Telegram/WhatsApp/etc.) — NOT to Pine. The plugin routes this
  automatically by tracking which user channel was active when the session was created.
- To **respond to Pine**, always use the appropriate session-specific tool:
  - Forms → `pine_send_form_response(session_id, ...)`
  - Auth/OTP → `pine_send_auth_confirmation(session_id, ...)`
  - Location requests → `pine_send_location_response(session_id, ...)` or `pine_send_location_selection(session_id, ...)`
  - General text/questions → `pine_send_message(session_id, ...)`
- **Your direct reply to a Pine event = message to the user.**
  **To talk to Pine = use the appropriate pine tool with the session_id.**
- **Do NOT** include Pine internal details (work log steps, thinking status) in messages
  to the user. Only relay questions that need answers, payment info, and results.

## CRITICAL: Always look up active sessions first

**NEVER claim you don't know about a session or task.** Before creating a new session,
answering questions about Pine tasks, or saying you have no context, you MUST call
`pine_sessions({ action: "list" })` to check all active sessions. This is mandatory —
the user expects you to be aware of all their Pine tasks at all times.

**Mandatory session lookup triggers — call `pine_sessions({ action: "list" })` when:**
- The user mentions anything that could relate to a Pine task (a company name, account,
  refund, call, booking, etc.)
- The user asks you to do something that Pine could handle — check if a session already
  exists for it before creating a new one
- The user asks about progress, status, or follow-up on any task
- You receive a Pine event and need to understand the broader context
- You are about to create a new session — verify no existing session covers the same task

**NEVER do any of these without listing sessions first:**
- Say "I don't have context about that" or "Can you remind me?"
- Create a duplicate session for a task that already exists
- Assume a task doesn't exist because you don't remember it

If the user mentions something and you find a matching session:
- If the session is still **active** (state is `chat`, `in_progress`, etc.) → resume it.
  Call `pine_sessions({ action: "history", session_id })` to catch up on its state.
- If the session is **finished** (state is `completed`, `finished`, `cancelled`, etc.) →
  do NOT continue in that session. Instead, read its history for context (relevant details,
  prior outcomes, what was tried), then create a **new session** and reference what you
  learned. This gives Pine a fresh task context while preserving continuity for the user.

## Multi-session awareness

The user may have multiple Pine tasks running at the same time (e.g., one session calling
a consulate, another negotiating a bill). You MUST keep them separate:

1. **Read the `[Pine session: ...]` header** on every inbound event to identify the session.
2. **Use the correct `session_id`** in every tool call — do not mix up sessions.
3. **Use `pine_sessions({ action: "list" })`** liberally — call it whenever there is any
   doubt about which session the user is referring to, or to refresh your memory.
4. When the user asks about "my Pine task" or "how's that call going", use the session
   list to find the right session. If ambiguous, ask the user which task they mean.
5. When the user asks from a different channel (e.g., they started a task via TUI but
   follow up on WhatsApp), use `pine_sessions` to look up the session and
   `pine_sessions({ action: "history", session_id })` to catch up on its state.

## When to use Pine Assistant

Pine Assistant can handle a wide range of tasks. Its primary strength is phone calls,
but it also has built-in search and map capabilities, computer automation (browser),
emails, and faxes. Use it when the user wants:

- **Customer service** (primary strength): negotiate bills, cancel subscriptions, dispute
  charges, file complaints, get refunds, resolve account issues
- **Search & discovery**: find restaurants, businesses, or service providers nearby using
  Pine's built-in map search. Pine can search, compare options, and then call to book.
- **Reservations & appointments**: book restaurants, schedule doctor/dentist appointments,
  make hotel reservations, reserve services
- **Outreach & research**: call businesses to gather information, compare quotes, verify
  hours or availability
- **Online tasks**: handle web-based account actions, submit forms on websites, send emails
  or faxes on the user's behalf

If the user asks Pine to do something, let Pine decide whether it can handle it — don't
preemptively reject requests based on assumptions about Pine's capabilities.

## Before you start: check authentication

If any Pine Assistant tool returns **"Pine Assistant not connected"**, it means the plugin is not
authenticated yet. Follow the `pine-assistant-auth` skill to set up authentication first, then
come back here.

## Resuming / following up on an existing session

If the user mentions anything that could relate to an existing Pine task — a company name,
an account, a task description, or even vague references like "that refund" or "the call":

1. **Always** call `pine_sessions({ action: "list" })` to find matching sessions. The
   response includes `tracked_channel` info showing which user channel each session is
   linked to. Search by title, description, or any keyword the user mentioned.
2. Check the session's **state**:
   - **Active** (`chat`, `in_progress`, etc.) → call
     `pine_sessions({ action: "history", session_id: "..." })` to fetch message history
     and join for live events. Continue from where it left off.
   - **Finished** (`completed`, `finished`, `cancelled`, etc.) → the session is done.
     Read its history for context, but do NOT send new messages to it. If the user wants
     to retry or continue the same task, create a **new session** and include relevant
     context from the old one in your first message to Pine.
3. Read the history to understand the current state, then act accordingly.

**Never say "I don't have context" or "Can you remind me?"** — the session list is
always available to you. Look it up.

For active sessions, the `history` action also joins the session, so future events will
arrive automatically. You can also call
`pine_sessions({ action: "join", session_id: "..." })` to subscribe to events without
fetching history.

This works even when the user follows up from a **different channel** than where the
session was created (e.g., started via TUI, following up on WhatsApp).

## How Events Flow (autonomous — no polling needed)

The openclaw-pine plugin maintains a **persistent Socket.IO connection** to Pine Assistant.
All Pine events (text, forms, state changes) arrive as **inbound messages** — they appear
in your conversation automatically. You do NOT need to poll or call any tool to receive them.

Each event is tagged with `[Pine session: <session_id>]` so you always know which
session it belongs to.

Work logs, thinking steps, and background progress are silently filtered by the plugin.
You only receive actionable events that need your attention.

## The Complete Flow

### Phase 1: Check Existing Sessions, Then Create if Needed

1. **First**, call `pine_sessions({ action: "list" })` to check whether a session for
   this task already exists. Match by topic, company name, or description.
   - If an existing **active** session matches → resume it (go to "Resuming / following up").
   - If an existing session matches but is **finished** → read its history for context
     (what was tried, outcomes, relevant details), then create a new session below and
     include that context in your first message to Pine.
   - If no match → proceed to create a new session.
2. Call `pine_create_session` to start a new session.
3. Send the user's request as a message via `pine_send_message`.
4. Tell the user the session link so they can follow along.
5. **Do NOT ask "want me to start?" or hand back control.** Continue handling Pine events
   autonomously as they arrive.

### Phase 2: Information Gathering (events arrive automatically)

Pine will research the request and ask for details. You will receive:
- **Text responses** asking questions — answer if you can via `pine_send_message`, ask user if you can't
- **Forms** (`[FORM — ACTION REQUIRED]`) requesting specific information — relay to the user,
  wait for answers, then submit via `pine_send_form_response`

Pine may send **multiple rounds** of questions/forms. Ask the user for what you don't know.
**Do NOT try to start the task during this phase** — Pine is still gathering information.

**Real example**: User says "Negotiate my Comcast bill". Pine will:
- Research deals and plan a strategy (filtered silently by the plugin)
- Send a form: Full Name on Account, Service Address, Phone Number, Current Plan, etc.
- You relay the form to the user, fill what you know, ask for the rest
- Submit via `pine_send_form_response` with the message_id and field values
- Pine may send more questions — keep answering

### Phase 3: Billing Event (determines how the task starts)

After Pine has enough information, you will receive ONE of these billing events.
The plugin suppresses the internal `task_ready` state change — you will only see
the billing event itself:

- **`[Payment] No payment needed`** — free tier or subscription. Call `pine_task_start`.
- **`[Payment completed]`** — user already paid. Call `pine_task_start`.
- **`[Payment required]`** — a detailed billing summary. **Relay the full details to the
  user**: current bill, potential savings, pre-authorized amount, and the payment URL.
  For percentage-based billing, explain that Pine only charges if it saves money.
  The user must review and confirm payment at the URL (or upgrade to Pine Pro).
  Do NOT call `pine_task_start` yet. When payment succeeds, a `[Payment completed]`
  event will arrive — then call `pine_task_start`.
- **`[Task auto-started]`** — metered credits confirmed, backend already started the
  task. Do **NOT** call `pine_task_start` (it's already running). Tell the user
  the task has started.
- **`[Credits insufficient]`** — tell the user to add credits at the URL.

**Only call `pine_task_start` after `[Payment] No payment needed` or `[Payment completed]`.**
**Never call it on `[Task auto-started]` — the task is already running.**

### Phase 4: Task Execution (events continue automatically)

Once the task is running, Pine continues sending events. **Relay ALL important updates
to the user** — during task execution, the user needs to know what's happening:
- **Three-party call requests** (`[Three-way call]`): URGENT. Tell the user to answer
  their phone immediately. Include the caller ID number so they know which call to pick up.
- **Interactive auth / OTP** (`[AUTH NEEDED]`): The event includes `verification_types`
  (e.g. `otp`, `verbal_authorization`, `security_questions`) and a `confirmation_id`.
  Ask the user for the required data, then submit via `pine_send_auth_confirmation`.
  **NEVER guess OTPs, PINs, or security answers.**
- **Location requests** (`[Location needed]`): Ask the user for their location coordinates,
  then submit via `pine_send_location_response`.
- **Location selection** (`[Location selection]`): Pine presents location options (e.g.
  restaurants, stores) for the user to choose from. When relaying these to the user,
  always include the **name, full address, and a Google Maps link** for each option
  (format: `https://www.google.com/maps/search/?api=1&query=NAME+ADDRESS`). This helps
  the user evaluate the options. After the user picks, submit via
  `pine_send_location_selection`.
- **Scheduling / call reminders**: The user must confirm availability. Use
  `pine_update_call_reminder` to reschedule or cancel a scheduled call.
- **Computer use intervention** (`[Action needed — computer use]`): Pine needs the user's
  help — e.g., CAPTCHA, 2FA on a website, or a step Pine can't automate. Tell the user
  to open the Pine web session and take over the computer directly from there.
- **Task interruption**: Pine may pause to ask follow-up questions — answer them via
  `pine_send_message`.
- **Status updates from Pine** (e.g., "I'm on the line with Bank of America", "calling
  you now", "went to voicemail"): Relay these to the user so they know what's going on.

When done, you receive `[Task complete]` with a summary of results and savings.

### Phase 5: After Completion

1. Share the results with the user.
2. If Pine suggests social sharing, encourage the user: "Share your success to earn
   Pine credits!" Use `pine_social_share` to trigger sharing on their behalf.

## Responding to Forms

When Pine sends a form (marked `[FORM — ACTION REQUIRED]`), the event includes a
`message_id` and a list of fields with their types and options. Decide whether you can
fill it yourself or need to ask the user:

- **If you can confidently fill ALL fields** from information the user already provided
  (name, address, phone, account numbers, etc.), submit the form directly via
  `pine_send_form_response` without asking. Tell the user what you submitted.
- **If ANY field is uncertain or unknown** — especially preferences, strategy choices,
  or information the user hasn't mentioned — ALWAYS ask the user for those fields before
  submitting.

### Asking the user

Summarize the fields you need answers for in plain language. Include:
- What Pine is asking and why
- Each field name, type, and available options (for select/multi-select)
- Your recommendation if you have one (but let the user decide)

Do NOT proceed until the user has answered. If they give partial answers, ask about
the remaining fields.

### Submitting the form

Use `pine_send_form_response` with:
- `session_id`: the Pine session
- `message_id`: from the `[FORM — ACTION REQUIRED]` event (or `"0"` to use the most
  recent form automatically)
- `form_data`: a `{"field_name": "value"}` object where each key matches a field name exactly

Example:
```json
{"Full Name on Account": "John Doe", "Service Address": "123 Main St", "Phone Number": "+14155551234"}
```

Rules for form_data values:
- **Text / number fields**: plain string values — `"Current Monthly Bill": "89.99"`
- **Single-select fields**: the exact option label — `"Internet Plan": "Performance Pro 200Mbps"`
- **Multi-select / array fields**: JSON-stringify the array — `"Negotiation Flexibility": "[\"Switch providers\",\"Cancel service\"]"`
- **Boolean fields**: `"true"` or `"false"` as strings

## Uploading Documents & Sending Attachments

For tasks like bill disputes, the user may need to upload evidence (bills, screenshots).

1. Upload the file with `pine_upload_attachment` — returns attachment metadata (id, name, etc.)
2. Send a message with the attachments using `pine_send_message`:
   - Pass the `session_id`, a `content` message, and the `attachments` array from step 1
   - Example: upload returns `[{"id": "abc123", "name": "bill.pdf", ...}]`,
     then call `pine_send_message` with `attachments: [{"id": "abc123", "name": "bill.pdf", ...}]`
3. If the wrong file was uploaded, use `pine_delete_attachment` with the attachment ID to
   remove it before sending.

## Handling Unknown Events

Pine Assistant may send event types you don't recognize. **Always relay the raw content to the
user.** Pine Assistant evolves rapidly and may add new interaction types. The content is always
human-readable.

## How events are filtered by the plugin

The openclaw-pine plugin **automatically filters events** before they reach you:

- **Work logs, thinking steps, message status, title updates, and `task_ready` state** are
  silently filtered by the plugin. They do NOT trigger your turn and you never see them.
- **Only actionable events reach you**: text messages, forms, billing events (payment/credits),
  task_finished, errors, auth confirmations, three-way calls, location requests,
  location selections, computer use interventions, call reminders.
- Every event that reaches you is prefixed with `[Pine session: <id>]` for session identification.

## CRITICAL: When to Respond vs. Stay Silent

**DO NOT respond to every message from Pine Assistant.** If you reply to every acknowledgment,
Pine Assistant will acknowledge your reply, which triggers another reply from you, creating an
**infinite loop**.

### ASK THE HUMAN USER FIRST when:
- Pine sends a **form** (`[FORM — ACTION REQUIRED]`) with fields you can't confidently fill — ask the user, then submit via `pine_send_form_response`
- Pine asks a **question with choices/preferences** — the user must decide, not you
- Pine sends `[AUTH NEEDED]` requesting an OTP, PIN, or security answer — ask the user, then submit via `pine_send_auth_confirmation`
- Pine sends `[Location needed]` — ask the user for coordinates, then submit via `pine_send_location_response`
- Pine sends `[Location selection]` with options — present each option with its name, address, and Google Maps link, then submit the user's choice via `pine_send_location_selection`
- Pine requests a **three-party call** (`[Three-way call]`) — tell the user to answer their phone immediately
- Pine asks for **scheduling confirmation** — the user must be available. Use `pine_update_call_reminder` to reschedule if needed.
- Pine asks for information you were **not given** by the user
- **NEVER fill forms autonomously with guessed preferences.** Wrong answers will cause the task to fail.

### RESPOND to Pine (without asking user) when:
- Pine sends `[Payment] No payment needed` or `[Payment completed]` — call `pine_task_start`
- Pine sends `[Task auto-started]` — do NOT call `pine_task_start` (already running), tell the user the task has started
- Pine sends **task_finished** — share results with the user

### STAY SILENT (do NOT respond to Pine or the user) when:
- Pine sends an **acknowledgment** ("Got it!", "Working on it!", "Let me check...")
- Any message that is purely **informational** and does not ask you to do anything

## Important Guidelines

- **Always check sessions first**: When in doubt, call `pine_sessions({ action: "list" })`.
  It costs nothing and prevents duplicate sessions, lost context, and confused replies.
  Treat it as your memory — you should call it at the start of any Pine-related interaction.
- **Gather information upfront**: Before starting a task, collect as much as possible
  from the user — account numbers, PINs, addresses, target outcomes, acceptable ranges,
  walk-away conditions. This reduces back-and-forth with Pine Assistant.
- **Stay engaged after task start**: The task is NOT done when you call `pine_task_start`.
  Pine Assistant will continue sending events that may require user interaction.
- **Relay urgent events immediately**: Three-party calls, OTP requests, and scheduling
  confirmations are time-sensitive. Relay them to the user right away.
- **Pro subscription required** for task execution.
- **Session URL**: The user can always check progress at `https://www.19pine.ai/app/chat/{session_id}`
