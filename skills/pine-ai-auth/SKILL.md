---
name: Pine AI Auth
description: Authenticate with Pine AI using email verification
tools: [pine_auth_request, pine_auth_verify]
---

# Pine AI Authentication

To use Pine AI, the user needs to authenticate with their email address.

## Steps

1. Ask the user for their email address.
2. Call `pine_auth_request` with their email.
3. Tell the user to check their email for a 6-digit verification code.
4. When they provide the code, call `pine_auth_verify` with email, code, and request_token.
5. Save the returned `access_token` and `user_id` in the plugin configuration.

## When to use

Use this when:
- The user wants to use Pine AI but hasn't authenticated yet.
- The user's token has expired.
- The user explicitly asks to log in or authenticate.
