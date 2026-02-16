---
name: pine-assistant-auth
description: Set up or refresh Pine Assistant authentication via the built-in auth tools.
tools: [pine_auth_request, pine_auth_verify]
metadata:
  { "openclaw": { "emoji": "🔑" } }
---

# Pine Assistant Auth Setup

## When to use

Use this skill when **any** of these are true:

- The user asks to set up Pine Assistant, configure Pine, or authenticate
- A Pine Assistant tool returns **"Pine Assistant not connected"** — this means the channel is not authenticated
- A Pine Assistant tool invocation returns "not authenticated" or credentials are missing
- A Pine Assistant operation fails with `TOKEN_EXPIRED`, `UNAUTHORIZED`, or a 401 response
- The user says their Pine Assistant token isn't working
- `openclaw health` shows **"Pine Assistant: not configured"**

Do **not** use this skill for creating sessions or starting tasks — see the `pine-assistant` skill for that.

## Prerequisites

- The user must have a **Pine AI account** (sign up at https://19pine.ai)

## Important: email verification requires user presence

This auth flow sends a verification code to the user's email inbox. The user **must be available** to check their email and tell you the code. This cannot be automated.

**Recommended timing:** Run this flow right after plugin installation or when the user explicitly asks to set up Pine Assistant — not during an unattended or automated workflow.

## Step-by-step instructions

### Step 1: Ask the user for their Pine AI email

Ask: "What email address is your Pine AI account registered with?"

Do not proceed until you have the email.

### Step 2: Send a verification code

Call the `pine_auth_request` tool with the user's email:

```
pine_auth_request({ email: "user@example.com" })
```

This sends a verification code to their email. If the request fails with a 400/422, the email may not be registered — ask the user to check their email or sign up at https://19pine.ai.

### Step 3: Ask the user for the verification code

Tell the user: "I've sent a verification code to your email. Please check your inbox (and spam folder) and tell me the code."

Wait for the user to provide the code. Do not guess or skip this step.

### Step 4: Verify the code and save credentials

Call the `pine_auth_verify` tool with the email and code:

```
pine_auth_verify({ email: "user@example.com", code: "123456" })
```

The tool automatically:
- Verifies the code with Pine AI
- Saves credentials to `~/.openclaw/openclaw.json` under `plugins.entries.openclaw-pine`
- Sets `enabled: true` on the plugin entry — no need for `openclaw doctor --fix`
- Adds all Pine tools to `tools.allow` so they are available to the agent

**If verification fails:**
- Invalid code — ask the user to double-check the code and try again (call `pine_auth_verify` with the corrected code).
- Expired token — go back to step 2 to send a new code.

### Step 5: Restart the gateway

Tell the user to restart the gateway for the new credentials to take effect:

"Authentication successful! Pine Assistant is now enabled. Please restart the gateway to activate it:"

```
openclaw gateway restart
```

The gateway **must be restarted** after authentication for the new credentials to take effect. After restart, Pine Assistant will connect automatically and join active sessions.

## Token refresh

Access tokens expire periodically. When a Pine Assistant operation fails with `TOKEN_EXPIRED`, a 401 error, or "Pine Assistant not connected" after a previously working setup:

1. Inform the user their token may have expired and needs to be refreshed
2. Re-run this auth flow starting from step 1

## Security notes

- Never log or echo the access token in plaintext beyond what is needed
- The token is stored in a local config file with the same permissions as the user's home directory
- Do not commit config files containing tokens to version control
