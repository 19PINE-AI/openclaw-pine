# openclaw-pine

OpenClaw channel plugin for Pine AI. Let Pine AI contact customer service for you.

## Install

```bash
openclaw plugins install openclaw-pine
```

## Configuration

Add to your OpenClaw config:

```yaml
channels:
  pine:
    access_token: "your-pine-access-token"
    user_id: "your-pine-user-id"
```

Or use the auth tools:
- `pine_auth_request` — send verification code
- `pine_auth_verify` — verify code and get credentials

## How it works

Pine AI runs as a **channel** — just like Telegram. The plugin maintains a persistent
Socket.IO connection to the Pine AI backend. When Pine AI sends an event (a question,
a form, a work log update, an OTP request), it arrives as an inbound message to the
agent automatically. The agent decides what to do: answer directly, ask the human
user, start a task, or relay an OTP code.

### Stream buffering

Text streaming is buffered internally. The agent receives one complete merged
message, not individual chunks — avoiding expensive per-chunk LLM calls.

### Tools

- `pine_create_session` — create a new session
- `pine_task_start` — start task execution (Pro subscription)
- `pine_task_stop` — stop a running task
- `pine_sessions` — list, get, or delete sessions

### Example

User: "Negotiate my Comcast bill down to $50/month"

1. Agent calls `pine_create_session`
2. Agent sends message through Pine AI channel
3. Pine AI asks questions (arrive as inbound messages)
4. Agent answers or relays to user
5. Pine AI says "task_ready" — agent calls `pine_task_start`
6. Pine AI executes (work logs stream in)
7. Task finishes with summary

## License

MIT
