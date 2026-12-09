import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { CompanionWebSocketServer } from '../server/websocket-server.js';
import { PresenceCoordinator } from '../coordinator/presence-coordinator.js';
import type { DiscordActivity, DiscordIpcClient } from '../discord/ipc-client.js';
import {
  acquireSingleInstanceLock,
  probeCompanionEndpoint,
  readLockFile,
  removeLockFile,
  writeLockFile,
} from '../lifecycle/single-instance.js';
import {
  buildVbsLauncherContent,
  installAutoStart,
  uninstallAutoStart,
} from '../lifecycle/startup-manager.js';

class MockDiscordIpcClient extends EventEmitter {
  public connected = true;
  public user = { id: '555666', username: 'HostedUser' };
  public async setActivity(_a: DiscordActivity | null): Promise<boolean> {
    return true;
  }
  public async clearActivity(): Promise<boolean> {
    return true;
  }
  public disconnect(): void {
    this.connected = false;
  }
}

test('single-instance: probeCompanionEndpoint detects companion_running, port_conflict, and available', async () => {
  const mockIpc = new MockDiscordIpcClient() as unknown as DiscordIpcClient;
  const coordinator = new PresenceCoordinator(mockIpc);
  const server = new CompanionWebSocketServer(coordinator);

  const companionPort = await server.start(0);
  const runningProbe = await probeCompanionEndpoint('127.0.0.1', companionPort);
  assert.equal(runningProbe.status, 'companion_running');
  if (runningProbe.status === 'companion_running') {
    assert.equal(runningProbe.version, '1.0.0');
    assert.equal(runningProbe.discordConnected, true);
    assert.equal(runningProbe.pid, process.pid);
  }

  // Verify hosted Vercel origin /health GET & OPTIONS PNA preflight headers
  const preflight = await fetch(`http://127.0.0.1:${companionPort}/health`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://7anime-new.vercel.app',
      'Access-Control-Request-Private-Network': 'true',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://7anime-new.vercel.app');
  assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

  const healthRes = await fetch(`http://127.0.0.1:${companionPort}/health`, {
    headers: { Origin: 'https://7anime-new.vercel.app' },
  });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://7anime-new.vercel.app');

  const customDomainHealth = await fetch(`http://127.0.0.1:${companionPort}/health`, {
    headers: { Origin: 'https://www.7anime.qd.je' },
  });
  assert.equal(customDomainHealth.status, 200);
  assert.equal(customDomainHealth.headers.get('access-control-allow-origin'), 'https://www.7anime.qd.je');

  await server.close();
  coordinator.shutdown();

  // After shutdown, port is available again
  const availableProbe = await probeCompanionEndpoint('127.0.0.1', companionPort);
  assert.equal(availableProbe.status, 'available');

  // Unrelated HTTP server occupying a port must trigger port_conflict
  const unrelatedServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ service: 'unrelated-app' }));
  });
  await new Promise<void>((resolve) => unrelatedServer.listen(0, '127.0.0.1', resolve));
  const conflictPort = (unrelatedServer.address() as any).port as number;

  const conflictProbe = await probeCompanionEndpoint('127.0.0.1', conflictPort);
  assert.equal(conflictProbe.status, 'port_conflict');

  await new Promise<void>((resolve) => unrelatedServer.close(() => resolve()));
});

test('single-instance: cleans stale lock file and writes current PID lock', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '7anime-lock-test-'));
  const lockPath = path.join(tmpDir, 'companion.lock');

  try {
    // Write a stale lock referencing an invalid dead PID
    writeLockFile(lockPath, {
      pid: 99999999,
      port: 17077,
      startedAt: '2026-01-01T00:00:00.000Z',
      role: 'worker',
    });

    const acquired = acquireSingleInstanceLock(lockPath, 17077, 'worker');
    assert.equal(acquired.acquired, true);
    assert.equal(acquired.cleanedStale, true);

    const record = readLockFile(lockPath);
    assert.equal(record?.pid, process.pid);

    removeLockFile(lockPath, process.pid);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('startup-manager: VBS launcher contains zero credentials and isolated install/uninstall works cleanly', async () => {
  const vbs = buildVbsLauncherContent({
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    supervisorScriptPath: 'E:\\7ANIME_NEW\\companion\\dist\\lifecycle\\supervisor.js',
    workingDir: 'E:\\7ANIME_NEW\\companion',
  });
  assert.ok(vbs.includes('CreateObject("WScript.Shell")'));
  assert.ok(vbs.includes('0, False'));
  assert.ok(!vbs.includes('DISCORD_CLIENT_ID='));
  assert.ok(!vbs.includes('DISCORD_CLIENT_SECRET'));

  if (process.platform !== 'win32') return;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), '7anime-startup-test-'));
  const startupDir = path.join(tmpRoot, 'Startup');
  const dataDir = path.join(tmpRoot, 'Data');

  const origClientId = process.env.DISCORD_CLIENT_ID;
  process.env.DISCORD_CLIENT_ID = '1573059571008671808';

  try {
    const installed = await installAutoStart({ noStart: true, startupDir, dataDir });
    assert.equal(fs.existsSync(installed.shortcutPath), true);
    assert.equal(fs.existsSync(installed.vbsLauncherPath), true);

    const vbsOnDisk = fs.readFileSync(installed.vbsLauncherPath, 'utf-8');
    assert.ok(!vbsOnDisk.includes('1573059571008671808'));

    await uninstallAutoStart({ stopRunning: false, startupDir, dataDir });
    assert.equal(fs.existsSync(installed.shortcutPath), false);
    assert.equal(fs.existsSync(installed.vbsLauncherPath), false);
  } finally {
    if (origClientId === undefined) delete process.env.DISCORD_CLIENT_ID;
    else process.env.DISCORD_CLIENT_ID = origClientId;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
