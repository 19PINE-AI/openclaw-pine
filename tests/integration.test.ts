/**
 * T12: OpenClaw Pine AI Plugin Integration Tests
 *
 * Tests the plugin components against real Pine AI service.
 * Requires: PINE_INTEGRATION=1 PINE_ACCESS_TOKEN=... PINE_USER_ID=...
 */

import { PineAI, S2CEvent } from 'pine-assistant';
import { PineGateway } from '../src/gateway.js';
import { formatEventForAgent } from '../src/event-formatter.js';

const SKIP = !process.env.PINE_INTEGRATION;
const ACCESS_TOKEN = process.env.PINE_ACCESS_TOKEN ?? '';
const USER_ID = process.env.PINE_USER_ID ?? '';
const BASE_URL = process.env.PINE_BASE_URL ?? 'https://www.19pine.ai';

const describeIntegration = SKIP ? describe.skip : describe;

describeIntegration('T12: Plugin Gateway', () => {
  test('gateway connects and joins active sessions', async () => {
    const gateway = new PineGateway();
    const dispatched: string[] = [];

    const controller = new AbortController();
    await gateway.start({
      config: { access_token: ACCESS_TOKEN, user_id: USER_ID, base_url: BASE_URL },
      abortSignal: controller.signal,
      dispatchToAgent: async (_key, text) => {
        dispatched.push(text);
      },
      log: { info: console.log, error: console.error },
    });

    expect(gateway.getClient()?.connected).toBe(true);

    controller.abort();
    gateway.stop();
  }, 30_000);

  test('gateway can create session and send message', async () => {
    const gateway = new PineGateway();
    const controller = new AbortController();

    await gateway.start({
      config: { access_token: ACCESS_TOKEN, user_id: USER_ID, base_url: BASE_URL },
      abortSignal: controller.signal,
      dispatchToAgent: async () => {},
      log: { info: () => {}, error: console.error },
    });

    const client = gateway.getClient()!;
    const session = await client.sessions.create();
    expect(session.id).toBeTruthy();

    await gateway.joinSession(session.id, {
      config: { access_token: ACCESS_TOKEN, user_id: USER_ID, base_url: BASE_URL },
      abortSignal: controller.signal,
      dispatchToAgent: async () => {},
    });

    // Send a message via the gateway
    gateway.sendMessage(session.id, 'Hello from plugin test');

    // Cleanup
    await client.sessions.delete(session.id);
    controller.abort();
    gateway.stop();
  }, 30_000);
});

describeIntegration('T12: Event Formatter', () => {
  test('formats text event correctly', () => {
    const event = {
      type: S2CEvent.SESSION_TEXT,
      sessionId: '123',
      data: { content: 'Hello from Pine AI' },
    };
    const result = formatEventForAgent(event as any, '123');
    expect(result).toBe('Hello from Pine AI');
  });

  test('formats task_ready event correctly', () => {
    const event = {
      type: S2CEvent.SESSION_TASK_READY,
      sessionId: '123',
      data: { required: 100 },
    };
    const result = formatEventForAgent(event as any, '123');
    expect(result).toContain('Task ready');
    expect(result).toContain('100');
  });

  test('formats reward event with subscription', () => {
    const event = {
      type: S2CEvent.SESSION_REWARD,
      sessionId: '123',
      data: { charge_type: 'subscription' },
    };
    const result = formatEventForAgent(event as any, '123');
    expect(result).toContain('no payment needed');
  });

  test('formats reward event with payment required', () => {
    const event = {
      type: S2CEvent.SESSION_REWARD,
      sessionId: '456',
      data: { charge_type: 'fixed_fee' },
    };
    const result = formatEventForAgent(event as any, '456');
    expect(result).toContain('19pine.ai/app/chat/456');
  });

  test('formats form event with fields', () => {
    const event = {
      type: S2CEvent.SESSION_FORM_TO_USER,
      sessionId: '123',
      data: {
        message_to_user: 'Please provide your account info',
        form: { fields: [{ name: 'account_number', type: 'text', label: 'Account Number' }] },
      },
    };
    const result = formatEventForAgent(event as any, '123');
    expect(result).toContain('account_number');
    expect(result).toContain('JSON');
  });

  test('returns null for input_state (internal event)', () => {
    const event = {
      type: S2CEvent.SESSION_INPUT_STATE,
      sessionId: '123',
      data: { content: 'waiting_input' },
    };
    const result = formatEventForAgent(event as any, '123');
    expect(result).toBeNull();
  });
});
