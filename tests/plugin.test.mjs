/**
 * Offline plugin contract tests (no Pine credentials or network needed).
 * Run with `npm test` (builds first, then `node --test`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The Pine SDK persists a device id under $HOME/.pine — keep tests hermetic.
process.env.HOME = mkdtempSync(join(tmpdir(), 'openclaw-pine-test-'));

const manifest = JSON.parse(readFileSync(new URL('../openclaw.plugin.json', import.meta.url), 'utf8'));
const { default: register } = await import('../dist/index.js');
const { PineGateway, waitForAbort } = await import('../dist/gateway.js');

/** Fake plugin API mirroring how OpenClaw collects tool names and channels. */
function loadPlugin() {
  const toolNames = [];
  const channels = [];
  const api = {
    runtime: {},
    registerTool(tool, opts) {
      if (opts?.names) toolNames.push(...opts.names);
      if (opts?.name) toolNames.push(opts.name);
      if (typeof tool !== 'function') toolNames.push(tool.name);
    },
    registerChannel(reg) {
      channels.push(reg.plugin);
    },
    registerCli() {},
  };
  register(api);
  return { toolNames, channels };
}

test('every registered tool is declared in contracts.tools (OpenClaw 2026.10+)', () => {
  const { toolNames } = loadPlugin();
  const declared = manifest.contracts?.tools ?? [];
  assert.ok(toolNames.length > 0);
  assert.deepEqual([...toolNames].sort(), [...declared].sort());
  assert.equal(new Set(declared).size, declared.length, 'contracts.tools has duplicates');
});

test('manifest channels and channelConfigs match the registered channel id', () => {
  const { channels } = loadPlugin();
  assert.equal(channels.length, 1);
  const id = channels[0].id;
  assert.deepEqual(manifest.channels, [id]);
  assert.ok(manifest.channelConfigs?.[id]?.schema, `channelConfigs.${id}.schema missing`);
});

test('startAccount returns immediately when the account is already aborted', async () => {
  const { channels } = loadPlugin();
  const controller = new AbortController();
  controller.abort();
  await channels[0].gateway.startAccount({
    cfg: {},
    accountId: 'default',
    account: { access_token: 't', user_id: 'u', base_url: 'http://127.0.0.1:9' },
    runtime: {},
    abortSignal: controller.signal,
  });
});

test('failed connect rejects and releases the client', async () => {
  const gateway = new PineGateway();
  const controller = new AbortController();
  await assert.rejects(
    gateway.start({
      // Port 9 (discard) is closed on CI runners: immediate connect_error.
      config: { access_token: 't', user_id: 'u', base_url: 'http://127.0.0.1:9', ready_timeout_ms: 5_000 },
      abortSignal: controller.signal,
      dispatchToAgent: async () => {},
    }),
  );
  assert.equal(gateway.getClient(), null);
  controller.abort();
});

test('abort during connect returns promptly instead of waiting out the ready timeout', async () => {
  // A TCP server that accepts and never answers: the socket.io handshake hangs.
  const sockets = new Set();
  const server = createServer((s) => sockets.add(s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const gateway = new PineGateway();
    const controller = new AbortController();
    const started = Date.now();
    const run = gateway.start({
      config: { access_token: 't', user_id: 'u', base_url: `http://127.0.0.1:${port}`, ready_timeout_ms: 8_000 },
      abortSignal: controller.signal,
      dispatchToAgent: async () => {},
    });
    setTimeout(() => controller.abort(), 200);
    await run;
    assert.ok(Date.now() - started < 5_000, 'start() did not return after abort');
    assert.equal(gateway.getClient(), null);
  } finally {
    for (const s of sockets) s.destroy();
    server.close();
  }
});

test('waitForAbort resolves only after abort', async () => {
  const controller = new AbortController();
  let done = false;
  const p = waitForAbort(controller.signal).then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false);
  controller.abort();
  await p;
  assert.equal(done, true);
});
