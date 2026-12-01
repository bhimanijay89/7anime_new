import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPANION_CONFIG } from '../config.js';
import { StructuredLogger } from './logger.js';
import {
  acquireSingleInstanceLock,
  getLockFilePath,
  probeCompanionEndpoint,
  removeLockFile,
} from './single-instance.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.resolve(CURRENT_DIR, '..', 'index.js');

const RESTART_DELAYS_MS = [2000, 5000, 10000, 20000, 30000];
const CRASH_WINDOW_MS = 120000;
const MAX_CRASHES_IN_WINDOW = 5;

async function runSupervisor(): Promise<void> {
  const logger = new StructuredLogger();
  const lockPath = getLockFilePath('supervisor');

  // 1. Check whether an active Companion HTTP/WS server already owns the port
  const probe = await probeCompanionEndpoint(COMPANION_CONFIG.WS_HOST, COMPANION_CONFIG.WS_PORT);
  if (probe.status === 'companion_running') {
    logger.info(
      'Supervisor',
      `7Anime Companion is already running on ${COMPANION_CONFIG.WS_HOST}:${COMPANION_CONFIG.WS_PORT} (PID ${probe.pid ?? 'unknown'}). Exiting cleanly without duplicate.`
    );
    process.exit(0);
  }
  if (probe.status === 'port_conflict') {
    logger.error(
      'Supervisor',
      `Port ${COMPANION_CONFIG.WS_PORT} is occupied by another application (${probe.reason}). Refusing to start duplicate or kill unrelated processes.`
    );
    process.exit(1);
  }

  // 2. Acquire supervisor single-instance lock
  const lock = acquireSingleInstanceLock(lockPath, COMPANION_CONFIG.WS_PORT, 'supervisor');
  if (!lock.acquired) {
    logger.info(
      'Supervisor',
      `Supervisor instance already active (PID ${lock.existingPid}). Exiting cleanly.`
    );
    process.exit(0);
  }

  if (!fs.existsSync(WORKER_SCRIPT)) {
    logger.error('Supervisor', `Compiled worker not found at ${WORKER_SCRIPT}. Run "npm run build:companion" first.`);
    removeLockFile(lockPath, process.pid);
    process.exit(1);
  }

  let shuttingDown = false;
  let activeChild: ChildProcess | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  const recentCrashTimestamps: number[] = [];

  const cleanupAndExit = (code: number) => {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    removeLockFile(lockPath, process.pid);
    process.exit(code);
  };

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Supervisor', `Received ${signal}; stopping 7Anime Companion cleanly...`);
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (!activeChild || activeChild.killed) {
      cleanupAndExit(0);
      return;
    }

    const forceTimer = setTimeout(() => {
      try {
        activeChild?.kill('SIGKILL');
      } catch {}
      cleanupAndExit(0);
    }, 5000);
    forceTimer.unref?.();

    activeChild.once('exit', () => {
      clearTimeout(forceTimer);
      cleanupAndExit(0);
    });

    try {
      activeChild.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      cleanupAndExit(0);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  const launchWorker = () => {
    if (shuttingDown) return;

    logger.info('Supervisor', `Launching companion worker: ${WORKER_SCRIPT}`);
    const child = spawn(process.execPath, [WORKER_SCRIPT], {
      cwd: path.resolve(CURRENT_DIR, '..', '..'),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ANIME7_COMPANION_DAEMON: '1',
      },
    });
    activeChild = child;

    const pipeStream = (stream: NodeJS.ReadableStream | null) => {
      if (!stream) return;
      let remainder = '';
      stream.on('data', (chunk: Buffer) => {
        remainder += chunk.toString('utf-8');
        const lines = remainder.split(/\r?\n/);
        remainder = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) logger.writeRawLine(line);
        }
      });
      stream.on('end', () => {
        if (remainder.trim()) logger.writeRawLine(remainder);
      });
    };

    pipeStream(child.stdout);
    pipeStream(child.stderr);

    child.once('exit', (code, signal) => {
      activeChild = null;
      if (shuttingDown) {
        cleanupAndExit(0);
        return;
      }

      if (code === 0) {
        logger.info('Supervisor', 'Companion worker exited cleanly with status 0.');
        cleanupAndExit(0);
        return;
      }

      const now = Date.now();
      recentCrashTimestamps.push(now);
      while (recentCrashTimestamps.length > 0 && now - recentCrashTimestamps[0] > CRASH_WINDOW_MS) {
        recentCrashTimestamps.shift();
      }

      if (recentCrashTimestamps.length >= MAX_CRASHES_IN_WINDOW) {
        logger.error(
          'Supervisor',
          `Worker crashed ${recentCrashTimestamps.length} times within ${Math.round(CRASH_WINDOW_MS / 1000)}s (last code=${code}, signal=${signal}). Stopping supervisor to prevent restart loop.`
        );
        cleanupAndExit(1);
        return;
      }

      const delayMs =
        RESTART_DELAYS_MS[Math.min(recentCrashTimestamps.length - 1, RESTART_DELAYS_MS.length - 1)];
      logger.warn(
        'Supervisor',
        `Worker exited unexpectedly (code=${code}, signal=${signal}). Restarting in ${Math.round(delayMs / 1000)}s...`
      );
      restartTimer = setTimeout(() => {
        restartTimer = null;
        launchWorker();
      }, delayMs);
    });
  };

  launchWorker();
}

runSupervisor().catch((err) => {
  console.error('[Supervisor Fatal]', err);
  process.exit(1);
});
