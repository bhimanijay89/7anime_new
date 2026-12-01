import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPANION_CONFIG, getValidatedDiscordClientId } from '../config.js';
import { getCompanionDataDir, getCompanionLogPath } from './logger.js';
import {
  getLockFilePath,
  isPidAlive,
  probeCompanionEndpoint,
  readLockFile,
  removeLockFile,
} from './single-instance.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const COMPANION_ROOT = path.resolve(CURRENT_DIR, '..', '..');

export const STARTUP_SHORTCUT_NAME = '7Anime Companion.lnk';
export const LAUNCHER_VBS_NAME = 'launch-companion.vbs';

export interface StartupPaths {
  startupDir: string;
  shortcutPath: string;
  dataDir: string;
  vbsLauncherPath: string;
  workerScriptPath: string;
  supervisorScriptPath: string;
  logPath: string;
}

export function resolveStartupPaths(overrides?: {
  startupDir?: string;
  dataDir?: string;
}): StartupPaths {
  const startupDir =
    overrides?.startupDir ??
    path.join(
      process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Startup'
    );
  const dataDir = overrides?.dataDir ?? getCompanionDataDir();

  return {
    startupDir,
    shortcutPath: path.join(startupDir, STARTUP_SHORTCUT_NAME),
    dataDir,
    vbsLauncherPath: path.join(dataDir, LAUNCHER_VBS_NAME),
    workerScriptPath: path.join(COMPANION_ROOT, 'dist', 'index.js'),
    supervisorScriptPath: path.join(COMPANION_ROOT, 'dist', 'lifecycle', 'supervisor.js'),
    logPath: getCompanionLogPath(),
  };
}

/**
 * Generates a hidden Windows Script Host (wscript.exe) VBScript launcher.
 * Contains zero credentials, tokens, or secrets; uses absolute paths to avoid cwd assumptions.
 */
export function buildVbsLauncherContent(options: {
  nodePath: string;
  supervisorScriptPath: string;
  workingDir: string;
}): string {
  const esc = (s: string) => s.replace(/"/g, '""');
  return [
    "' 7Anime Desktop Presence Companion Hidden Auto-Start Launcher",
    "' Contains no credentials or secrets.",
    'Set objShell = CreateObject("WScript.Shell")',
    `objShell.CurrentDirectory = "${esc(options.workingDir)}"`,
    `objShell.Run """${esc(options.nodePath)}"" ""${esc(options.supervisorScriptPath)}""", 0, False`,
    '',
  ].join('\r\n');
}

function resolveWScriptPath(): string {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return path.join(systemRoot, 'System32', 'wscript.exe');
}

function createWindowsShortcut(paths: StartupPaths, wscriptPath: string): void {
  const psScript = `
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($env:ANIME7_SHORTCUT_PATH)
$sc.TargetPath = $env:ANIME7_WSCRIPT_PATH
$sc.Arguments = '//B //NoLogo "' + $env:ANIME7_VBS_PATH + '"'
$sc.WorkingDirectory = $env:ANIME7_WORKDIR
$sc.Description = '7Anime Discord Rich Presence Companion'
$sc.WindowStyle = 7
$sc.Save()
`;

  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        ANIME7_SHORTCUT_PATH: paths.shortcutPath,
        ANIME7_WSCRIPT_PATH: wscriptPath,
        ANIME7_VBS_PATH: paths.vbsLauncherPath,
        ANIME7_WORKDIR: COMPANION_ROOT,
      },
    }
  );
}

function readWindowsShortcutInfo(shortcutPath: string): {
  targetPath: string;
  arguments: string;
  workingDirectory: string;
} | null {
  if (!fs.existsSync(shortcutPath) || process.platform !== 'win32') return null;
  try {
    const psScript = `
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($env:ANIME7_SHORTCUT_PATH)
[pscustomobject]@{
  targetPath = $sc.TargetPath
  arguments = $sc.Arguments
  workingDirectory = $sc.WorkingDirectory
} | ConvertTo-Json -Compress
`;
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        encoding: 'utf-8',
        windowsHide: true,
        env: { ...process.env, ANIME7_SHORTCUT_PATH: shortcutPath },
      }
    );
    return JSON.parse(out.trim());
  } catch {
    return null;
  }
}

export async function startBackgroundCompanion(paths = resolveStartupPaths()): Promise<{
  started: boolean;
  alreadyRunning: boolean;
  pid?: number;
}> {
  const probe = await probeCompanionEndpoint(COMPANION_CONFIG.WS_HOST, COMPANION_CONFIG.WS_PORT);
  if (probe.status === 'companion_running') {
    console.log(
      `[Companion] Already running on ws://${COMPANION_CONFIG.WS_HOST}:${COMPANION_CONFIG.WS_PORT} (PID ${probe.pid ?? 'unknown'}, version ${probe.version ?? 'unknown'}). Reusing existing instance.`
    );
    return { started: false, alreadyRunning: true, pid: probe.pid };
  }

  if (probe.status === 'port_conflict') {
    throw new Error(
      `Port ${COMPANION_CONFIG.WS_PORT} on ${COMPANION_CONFIG.WS_HOST} is already in use by another application (${probe.reason}). Stop the conflicting app or change COMPANION_PORT.`
    );
  }

  if (!fs.existsSync(paths.supervisorScriptPath) || !fs.existsSync(paths.workerScriptPath)) {
    throw new Error(
      'Companion build output not found. Run "npm run build:companion" before starting in background.'
    );
  }

  const child = spawn(process.execPath, [paths.supervisorScriptPath], {
    cwd: COMPANION_ROOT,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  // Wait briefly (up to 6s) for /health to respond cleanly
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    const check = await probeCompanionEndpoint(COMPANION_CONFIG.WS_HOST, COMPANION_CONFIG.WS_PORT);
    if (check.status === 'companion_running') {
      console.log(
        `[Companion] Started cleanly in background on ws://${COMPANION_CONFIG.WS_HOST}:${COMPANION_CONFIG.WS_PORT} (worker PID ${check.pid ?? 'active'}).`
      );
      return { started: true, alreadyRunning: false, pid: check.pid };
    }
  }

  console.log('[Companion] Background supervisor launched; check logs if health endpoint is still initializing.');
  return { started: true, alreadyRunning: false, pid: child.pid };
}

export async function stopVerifiedCompanion(): Promise<void> {
  const supervisorLock = getLockFilePath('supervisor');
  const workerLock = getLockFilePath('worker');
  const probe = await probeCompanionEndpoint(COMPANION_CONFIG.WS_HOST, COMPANION_CONFIG.WS_PORT);

  const candidatePids = new Set<number>();
  const supRecord = readLockFile(supervisorLock);
  const workRecord = readLockFile(workerLock);

  if (supRecord && isPidAlive(supRecord.pid)) candidatePids.add(supRecord.pid);
  if (workRecord && isPidAlive(workRecord.pid)) candidatePids.add(workRecord.pid);
  if (probe.status === 'companion_running' && probe.pid && isPidAlive(probe.pid)) {
    candidatePids.add(probe.pid);
  }

  if (candidatePids.size === 0) {
    removeLockFile(supervisorLock);
    removeLockFile(workerLock);
    console.log('[Companion] No active 7Anime Companion process detected.');
    return;
  }

  for (const pid of candidatePids) {
    try {
      process.kill(pid, 'SIGTERM');
      console.log(`[Companion] Sent shutdown signal to verified 7Anime Companion PID ${pid}.`);
    } catch {
      // Process already exited
    }
  }

  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    const stillAlive = Array.from(candidatePids).some((pid) => isPidAlive(pid));
    if (!stillAlive) break;
  }

  removeLockFile(supervisorLock);
  removeLockFile(workerLock);
}

export async function installAutoStart(options?: {
  noStart?: boolean;
  startupDir?: string;
  dataDir?: string;
}): Promise<StartupPaths> {
  if (process.platform !== 'win32') {
    throw new Error('Windows auto-start installation is supported on Windows hosts only.');
  }

  // Validate configuration (root .env or companion/.env or process.env) without printing secrets
  getValidatedDiscordClientId();

  const paths = resolveStartupPaths(options);
  if (!fs.existsSync(paths.workerScriptPath) || !fs.existsSync(paths.supervisorScriptPath)) {
    throw new Error(
      `Companion build files missing (${paths.supervisorScriptPath}). Run "npm run build:companion" first.`
    );
  }

  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.startupDir, { recursive: true });

  const vbsContent = buildVbsLauncherContent({
    nodePath: process.execPath,
    supervisorScriptPath: paths.supervisorScriptPath,
    workingDir: COMPANION_ROOT,
  });
  fs.writeFileSync(paths.vbsLauncherPath, vbsContent, 'utf-8');

  const wscriptPath = resolveWScriptPath();
  createWindowsShortcut(paths, wscriptPath);

  console.log('[Startup] Installed Windows per-user auto-start successfully.');
  console.log(`  Startup Shortcut : ${paths.shortcutPath}`);
  console.log(`  Hidden Launcher  : ${paths.vbsLauncherPath}`);
  console.log(`  Log File         : ${paths.logPath}`);
  console.log('  Admin Privileges : Not required (per-user Startup folder)');

  if (!options?.noStart) {
    await startBackgroundCompanion(paths);
  }

  return paths;
}

export async function uninstallAutoStart(options?: {
  stopRunning?: boolean;
  startupDir?: string;
  dataDir?: string;
}): Promise<void> {
  const paths = resolveStartupPaths(options);

  if (options?.stopRunning !== false) {
    await stopVerifiedCompanion();
  }

  if (fs.existsSync(paths.shortcutPath)) {
    fs.unlinkSync(paths.shortcutPath);
    console.log(`[Startup] Removed Startup shortcut: ${paths.shortcutPath}`);
  } else {
    console.log('[Startup] Startup shortcut was not present.');
  }

  if (fs.existsSync(paths.vbsLauncherPath)) {
    fs.unlinkSync(paths.vbsLauncherPath);
    console.log(`[Startup] Removed hidden launcher: ${paths.vbsLauncherPath}`);
  }

  console.log('[Startup] 7Anime Companion auto-start uninstalled cleanly.');
}

export async function printStartupStatus(): Promise<void> {
  const paths = resolveStartupPaths();
  const shortcutExists = fs.existsSync(paths.shortcutPath);
  const vbsExists = fs.existsSync(paths.vbsLauncherPath);
  const distBuilt =
    fs.existsSync(paths.workerScriptPath) && fs.existsSync(paths.supervisorScriptPath);
  const shortcutInfo = shortcutExists ? readWindowsShortcutInfo(paths.shortcutPath) : null;
  const probe = await probeCompanionEndpoint(COMPANION_CONFIG.WS_HOST, COMPANION_CONFIG.WS_PORT);
  const workerLock = readLockFile(getLockFilePath('worker'));
  const supLock = readLockFile(getLockFilePath('supervisor'));

  console.log('====================================================');
  console.log('  7Anime Companion — Windows Auto-Start Status');
  console.log('====================================================');
  console.log(`Auto-Start Shortcut : ${shortcutExists ? 'INSTALLED' : 'NOT INSTALLED'} (${paths.shortcutPath})`);
  console.log(`Hidden VBS Launcher : ${vbsExists ? 'PRESENT' : 'MISSING'} (${paths.vbsLauncherPath})`);
  if (shortcutInfo) {
    console.log(`Shortcut Target     : ${shortcutInfo.targetPath} ${shortcutInfo.arguments}`);
    console.log(`Shortcut WorkDir    : ${shortcutInfo.workingDirectory}`);
  }
  console.log(`Compiled Companion  : ${distBuilt ? 'READY' : 'MISSING (run npm run build:companion)'}`);
  console.log(`WebSocket Endpoint  : ws://${COMPANION_CONFIG.WS_HOST}:${COMPANION_CONFIG.WS_PORT}`);

  if (probe.status === 'companion_running') {
    console.log(
      `Runtime Status      : RUNNING (PID ${probe.pid ?? 'unknown'}, v${probe.version ?? '1.0.0'}, Discord IPC: ${probe.discordConnected ? 'CONNECTED' : 'WAITING FOR DISCORD DESKTOP'})`
    );
  } else if (probe.status === 'port_conflict') {
    console.log(`Runtime Status      : PORT CONFLICT (${probe.reason})`);
  } else {
    console.log('Runtime Status      : STOPPED');
  }

  console.log(
    `Supervisor Lock     : ${supLock ? `PID ${supLock.pid} (${isPidAlive(supLock.pid) ? 'ALIVE' : 'STALE'})` : 'NONE'}`
  );
  console.log(
    `Worker Lock         : ${workerLock ? `PID ${workerLock.pid} (${isPidAlive(workerLock.pid) ? 'ALIVE' : 'STALE'})` : 'NONE'}`
  );
  console.log(`Log File            : ${paths.logPath}`);
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const command = (process.argv[2] || 'status').toLowerCase();
  const hasNoStart = process.argv.includes('--no-start');

  (async () => {
    switch (command) {
      case 'install':
        await installAutoStart({ noStart: hasNoStart });
        break;
      case 'uninstall':
        await uninstallAutoStart();
        break;
      case 'start':
        getValidatedDiscordClientId();
        await startBackgroundCompanion();
        break;
      case 'stop':
        await stopVerifiedCompanion();
        break;
      case 'status':
      default:
        await printStartupStatus();
        break;
    }
  })().catch((err: any) => {
    console.error(`[Startup Error] ${err?.message || err}`);
    process.exit(1);
  });
}
