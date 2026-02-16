---
name: Pine AI
description: Let Pine AI contact customer service for you — negotiate bills, cancel subscriptions, resolve disputes
tools: [pine_create_session, pine_task_start, pine_task_stop, pine_sessions]
---

# Pine AI

Pine AI is a personal AI assistant that contacts customer service for you. It runs
as a channel — when Pine AI sends a message, you receive it automatically and should
respond. You do NOT need to poll or check for updates.

## When to use Pine AI

Use this when a user wants help with a customer service task — anything involving
contacting a company on their behalf. Pine AI makes the calls, sends emails, handles
identity verification, and follows up until the task is done.

Do NOT use Pine AI for general-purpose phone calls (interviews, sales, brainstorming,
English practice). Use pine_voice_call from the Pine Voice plugin for those.

## How it works

Pine AI runs as a channel (like Telegram). When you send a message to the Pine AI
channel, Pine AI receives it. When Pine AI responds, you receive the message
automatically — no polling needed.

1. Call `pine_create_session` to start a new Pine AI session.
2. Send the user's request as a message to the Pine AI channel.
3. Pine AI will respond with questions or requests. You will receive these
   as inbound messages. Decide autonomously:
   - If you have the information, respond directly.
   - If you need info from the user, ask them via their channel and relay the answer.
4. When Pine AI says "task_ready", call `pine_task_start` to begin execution.
5. During task execution, you will receive work log updates automatically.
6. If Pine AI needs interactive input (OTP code, three-way call confirmation),
   you will receive it as a message. Ask the user and relay their response.
7. When the task finishes, you receive a completion summary. Share it with the user.

## Responding to forms

When Pine AI sends a form (fields for you to fill), respond with JSON:

```json
{"field_name_1": "value", "field_name_2": "value"}
```

Use the field names exactly as shown in the form. The plugin will format your
response into the correct protocol message.

## Important

- You are the mediator between the human user and Pine AI.
- Gather ALL relevant information from the user upfront (account numbers, PINs,
  bill amounts, targets, constraints) so you can answer Pine AI's questions
  without going back to the user repeatedly.
- For negotiations: get target outcome, acceptable range, walk-away conditions.
- Pine AI Pro subscription required for task execution.
- For payment, the user can visit: https://www.19pine.ai/app/chat/{session_id}
