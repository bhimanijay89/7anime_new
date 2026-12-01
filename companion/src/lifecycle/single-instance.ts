import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { getCompanionDataDir } from './logger.js';

export const COMPANION_SERVICE_ID = '7anime-presence-companion';

export interface LockRecord {
  pid: number;
  port: number;
  startedAt: string;
  role: 'worker' | 'supervisor';
}

export type EndpointProbeResult =
  | { status: 'available' }
  | {
      status: 'companion_running';
      version?: string;
      discordConnected?: boolean;
      pid?: number;
    }
  | {
      status: 'port_conflict';
      reason: string;
    };

export function getLockFilePath(role: 'worker' | 'supervisor' = 'worker'): string {
  return path.join(
    getCompanionDataDir(),
    role === 'supervisor' ? 'supervisor.lock' : 'companion.lock'
  );
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means the process exists under another privilege context
    return err?.code === 'EPERM';
  }
}

export function readLockFile(lockPath: string): LockRecord | null {
  try {
    if (!fs.existsSync(lockPath)) return null;
    const raw = fs.readFileSync(lockPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LockRecord>;
    if (
      typeof parsed.pid === 'number' &&
      Number.isInteger(parsed.pid) &&
      parsed.pid > 0
    ) {
      return {
        pid: parsed.pid,
        port: typeof parsed.port === 'number' ? parsed.port : 17077,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
        role: parsed.role === 'supervisor' ? 'supervisor' : 'worker',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeLockFile(lockPath: string, record: LockRecord): void {
  const dir = path.dirname(lockPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(lockPath, JSON.stringify(record, null, 2), 'utf-8');
}

export function removeLockFile(lockPath: string, ownerPid?: number): void {
  try {
    if (!fs.existsSync(lockPath)) return;
    if (ownerPid !== undefined) {
      const existing = readLockFile(lockPath);
      if (existing && existing.pid !== ownerPid) {
        return;
      }
    }
    fs.unlinkSync(lockPath);
  } catch {
    // Ignore cleanup errors during shutdown
  }
}

function checkTcpListening(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let settled = false;
    const done = (listening: boolean) => {
      if (settled) return;
      settled = true;
      sock.removeAllListeners();
      sock.destroy();
      resolve(listening);
    };
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
    sock.setTimeout(timeoutMs, () => done(false));
  });
}

function fetchCompanionHealth(
  host: string,
  port: number,
  timeoutMs = 1200
): Promise<{
  isCompanion: boolean;
  version?: string;
  discordConnected?: boolean;
  pid?: number;
  reason?: string;
}> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host,
        port,
        path: '/health',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          if (res.statusCode !== 200) {
            resolve({
              isCompanion: false,
              reason: `HTTP ${res.statusCode ?? 'unknown'} on /health`,
            });
            return;
          }
          try {
            const json = JSON.parse(text) as Record<string, unknown>;
            if (json?.service === COMPANION_SERVICE_ID) {
              resolve({
                isCompanion: true,
                version: typeof json.version === 'string' ? json.version : undefined,
                discordConnected:
                  typeof json.discordConnected === 'boolean' ? json.discordConnected : undefined,
                pid: typeof json.pid === 'number' ? json.pid : undefined,
              });
            } else {
              resolve({
                isCompanion: false,
                reason: `Service mismatch (${String(json?.service ?? 'unknown')})`,
              });
            }
          } catch {
            resolve({
              isCompanion: false,
              reason: 'Non-JSON HTTP response on /health',
            });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ isCompanion: false, reason: 'Timed out waiting for /health response' });
    });

    req.on('error', (err) => {
      resolve({ isCompanion: false, reason: err.message });
    });

    req.end();
  });
}

/**
 * Probes whether 127.0.0.1:<port> is free, owned by an active 7Anime Companion,
 * or occupied by an unrelated application.
 */
export async function probeCompanionEndpoint(
  host: string,
  port: number
): Promise<EndpointProbeResult> {
  const isListening = await checkTcpListening(host, port);
  if (!isListening) {
    return { status: 'available' };
  }

  const health = await fetchCompanionHealth(host, port);
  if (health.isCompanion) {
    return {
      status: 'companion_running',
      version: health.version,
      discordConnected: health.discordConnected,
      pid: health.pid,
    };
  }

  return {
    status: 'port_conflict',
    reason: health.reason || `Port ${port} is held by an unrecognized process`,
  };
}

/**
 * Cleans stale lock files if their owning PID is no longer alive,
 * and acquires a lock for the current PID.
 */
export function acquireSingleInstanceLock(
  lockPath: string,
  port: number,
  role: 'worker' | 'supervisor'
): { acquired: boolean; existingPid?: number; cleanedStale?: boolean } {
  const existing = readLockFile(lockPath);
  let cleanedStale = false;

  if (existing) {
    if (existing.pid !== process.pid && isPidAlive(existing.pid)) {
      return { acquired: false, existingPid: existing.pid };
    }
    removeLockFile(lockPath);
    cleanedStale = true;
  }

  writeLockFile(lockPath, {
    pid: process.pid,
    port,
    startedAt: new Date().toISOString(),
    role,
  });

  return { acquired: true, cleanedStale };
}
