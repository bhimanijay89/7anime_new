import { COMPANION_CONFIG, getValidatedDiscordClientId } from './config.js';
import { DiscordIpcClient } from './discord/ipc-client.js';
import { PresenceCoordinator } from './coordinator/presence-coordinator.js';
import { CompanionWebSocketServer } from './server/websocket-server.js';
import { StructuredLogger } from './lifecycle/logger.js';
import {
  acquireSingleInstanceLock,
  getLockFilePath,
  probeCompanionEndpoint,
  removeLockFile,
} from './lifecycle/single-instance.js';

async function bootstrap() {
  const isSupervisedDaemon = process.env.ANIME7_COMPANION_DAEMON === '1';
  const logger = new StructuredLogger({ writeToFile: !isSupervisedDaemon });

  logger.info('Companion', '====================================================');
  logger.info('Companion', `7Anime Desktop Presence Companion v${COMPANION_CONFIG.VERSION}`);
  logger.info('Companion', 'Local Discord Rich Presence Bridge');
  logger.info('Companion', '====================================================');

  // 1. Single-instance & port-ownership check before starting
  const endpointProbe = await probeCompanionEndpoint(
    COMPANION_CONFIG.WS_HOST,
    COMPANION_CONFIG.WS_PORT
  );

  if (endpointProbe.status === 'companion_running') {
    logger.info(
      'SingleInstance',
      `7Anime Companion is already running on ws://${COMPANION_CONFIG.WS_HOST}:${COMPANION_CONFIG.WS_PORT} (PID ${endpointProbe.pid ?? 'unknown'}, v${endpointProbe.version ?? '1.0.0'}). Reusing existing instance.`
    );
    process.exit(0);
  }

  if (endpointProbe.status === 'port_conflict') {
    logger.error(
      'SingleInstance',
      `Port ${COMPANION_CONFIG.WS_PORT} on ${COMPANION_CONFIG.WS_HOST} is occupied by another application (${endpointProbe.reason}). Stop the conflicting app or set COMPANION_PORT in .env.`
    );
    process.exit(1);
  }

  // 2. Verify and enforce configured Discord Application ID
  let validatedClientId: string;
  try {
    validatedClientId = getValidatedDiscordClientId();
  } catch (err: any) {
    logger.error('Config', err?.message || 'Invalid DISCORD_CLIENT_ID configuration');
    process.exit(1);
  }

  const workerLockPath = getLockFilePath('worker');
  const lock = acquireSingleInstanceLock(workerLockPath, COMPANION_CONFIG.WS_PORT, 'worker');
  if (!lock.acquired) {
    logger.info(
      'SingleInstance',
      `Another 7Anime Companion worker holds the startup lock (PID ${lock.existingPid}). Exiting cleanly.`
    );
    process.exit(0);
  }

  const ipcClient = new DiscordIpcClient(validatedClientId);
  const coordinator = new PresenceCoordinator(ipcClient);
  const wsServer = new CompanionWebSocketServer(coordinator);

  ipcClient.on('ready', (user) => {
    logger.info(
      'DiscordIPC',
      `Rich Presence active for Discord user: @${user?.username || 'unknown'} (${user?.id || 'n/a'})`
    );
  });

  ipcClient.on('disconnected', () => {
    logger.info('DiscordIPC', 'Discord client disconnected. Waiting for client...');
  });

  ipcClient.on('reconnect_exhausted', () => {
    logger.info(
      'DiscordIPC',
      `Initial reconnect attempts reached (${COMPANION_CONFIG.MAX_RECONNECT_ATTEMPTS}). Switching to passive background check every ${Math.round(COMPANION_CONFIG.IDLE_PROBE_INTERVAL_MS / 1000)}s.`
    );
  });

  coordinator.on('discord_error', (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn('DiscordIPC', msg);
  });

  coordinator.on('error', (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn('Coordinator', msg);
  });

  coordinator.on('activity_updated', (activity) => {
    logger.info('Activity', `Synchronized: "${activity.details}" | "${activity.state}"`);
  });

  coordinator.on('activity_cleared', () => {
    logger.info('Activity', 'Cleared presence activity.');
  });

  // 3. Start local WebSocket bridge server (Loopback 127.0.0.1 only)
  try {
    await wsServer.start();
  } catch (err: any) {
    if (err?.code === 'EADDRINUSE') {
      const raceProbe = await probeCompanionEndpoint(
        COMPANION_CONFIG.WS_HOST,
        COMPANION_CONFIG.WS_PORT
      );
      if (raceProbe.status === 'companion_running') {
        logger.info(
          'SingleInstance',
          `Detected existing 7Anime Companion on port ${COMPANION_CONFIG.WS_PORT}. Exiting duplicate startup cleanly.`
        );
        removeLockFile(workerLockPath, process.pid);
        process.exit(0);
      }
      logger.error(
        'CompanionWS',
        `Port ${COMPANION_CONFIG.WS_PORT} became occupied by another application. Stopping without modifying external processes.`
      );
    } else {
      logger.error('CompanionWS', `Failed to bind local companion WebSocket: ${err?.message || err}`);
    }
    removeLockFile(workerLockPath, process.pid);
    process.exit(1);
  }

  // 4. Connect to Discord Desktop IPC
  logger.info('DiscordIPC', 'Searching for local Discord desktop client on OS named pipes...');
  const connected = await ipcClient.connect();
  if (connected) {
    logger.info('DiscordIPC', 'Connected to Discord Desktop pipe; awaiting READY handshake...');
  } else {
    logger.info('DiscordIPC', 'Discord desktop client not currently running. Will connect automatically when opened.');
  }

  // Graceful termination
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Companion', `Received ${signal}; shutting down companion cleanly...`);
    await coordinator.clearActivity();
    coordinator.shutdown();
    await wsServer.close();
    removeLockFile(workerLockPath, process.pid);
    logger.info('Companion', 'Stopped.');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('exit', () => {
    removeLockFile(workerLockPath, process.pid);
  });
}

bootstrap().catch((err) => {
  console.error('[Fatal] Companion startup failure:', err);
  removeLockFile(getLockFilePath('worker'), process.pid);
  process.exit(1);
});
