import express from 'express';
import cors from 'cors';
import zlib from 'node:zlib';
import { config, getSanitizedConfigStatus, loadedEnvPath, validateEnvironment } from './config/env.js';
import { supabaseService } from './services/supabase/supabase.service.js';
import { healthRouter } from './routes/health.route.js';
import { animeRouter } from './routes/anime.route.js';
import { authRouter } from './routes/auth.route.js';
import { notificationRouter } from './routes/notification.route.js';
import { imageRouter } from './routes/image.route.js';
import { episodeSyncService } from './services/sync/episode-sync.service.js';
import { notificationDispatcher } from './services/notifications/notification-dispatcher.service.js';

const app = express();

// Security: Disable X-Powered-By banner
app.disable('x-powered-by');

// Enable trust proxy for correct client IP & protocol detection behind Render / Cloudflare
app.set('trust proxy', 1);

// Security Headers Middleware (OWASP recommended baseline)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g. mobile apps, curl, server-to-server, health checks)
    if (!origin) {
      return callback(null, true);
    }

    // Localhost origins are permitted ONLY during local development (NODE_ENV === 'development')
    const isDevOrigin =
      config.nodeEnv === 'development' && (
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:')
      );

    // In production, permit only configured production origins (e.g. https://www.7anime.qd.je, https://7anime.qd.je, https://7anime-new.vercel.app, CORS_ORIGIN, FRONTEND_URL)
    const isAllowed = isDevOrigin || config.corsOrigins.includes(origin);

    if (isAllowed) {
      return callback(null, true);
    }

    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  optionsSuccessStatus: 200,
};

// Configurable CORS with local development support
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '1mb' }));

// Lightweight zero-dependency gzip compression for JSON & text responses >= 1 KB
app.use((req, res, next) => {
  const accept = String(req.headers['accept-encoding'] || '');
  if (!accept.includes('gzip') || req.method === 'HEAD') {
    return next();
  }

  const origSend = res.send.bind(res);
  (res as any).send = (body: unknown) => {
    if (res.headersSent || res.statusCode === 304 || res.statusCode === 204 || res.getHeader('Content-Encoding')) {
      return origSend(body as any);
    }
    const buf =
      typeof body === 'string'
        ? Buffer.from(body)
        : Buffer.isBuffer(body)
          ? body
          : body && typeof body === 'object'
            ? Buffer.from(JSON.stringify(body))
            : null;
    if (!buf || buf.length < 1024) {
      return origSend(body as any);
    }
    if (body && typeof body === 'object' && !Buffer.isBuffer(body) && !res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    try {
      const gz = zlib.gzipSync(buf, { level: 4 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return origSend(gz);
    } catch {
      return origSend(body as any);
    }
  };
  next();
});

// Lightweight root health check for Render web service monitors
app.use('/health', healthRouter);

// API Routes
app.use('/api', healthRouter);
app.use('/api/anime', animeRouter);
app.use('/api/auth', authRouter);
app.use('/api/notifications', notificationRouter);
app.use('/api/img', imageRouter);

// Root informative gateway descriptor
app.get('/', (_req, res) => {
  res.json({
    name: '7Anime Backend API Gateway',
    version: '1.0.0',
    status: 'online',
    endpoints: {
      health: '/health',
      apiHealth: '/api/health',
      authStatus: '/api/auth/status',
      authConfig: '/api/auth/config',
      animeSearch: '/api/anime/search?q={query}',
      animeDetails: '/api/anime/{anilistId}',
      animeEpisodes: '/api/anime/{anilistId}/episodes',
      animeArtwork: '/api/anime/{anilistId}/artwork',
      animeLogo: '/api/anime/{anilistId}/logo',
      animeTrending: '/api/anime/trending',
    },
  });
});

// Explicit binding to 0.0.0.0 on Render dynamic PORT
const PORT = config.port;
const HOST = '0.0.0.0';

const server = app.listen(PORT, HOST, () => {
  const status = getSanitizedConfigStatus();
  const validation = validateEnvironment();

  console.log(`[7Anime Backend] Server listening on http://${HOST}:${PORT}`);
  console.log(`[7Anime Backend] Environment: ${status.nodeEnv} (loaded: ${loadedEnvPath})`);
  console.log(`[7Anime Backend] Integrations summary:`, {
    supabase: supabaseService.isReady(),
    supabaseAdmin: status.integrations.supabase.hasServiceRoleKey,
    upstashRedis: status.integrations.upstashRedis.configured,
    smtp: status.integrations.smtp.configured,
    googleLogin: status.integrations.googleLogin.configured,
    gmailMailer: status.integrations.gmailMailer.oauthClientConfigured,
    tmdb: status.integrations.tmdb.hasReadAccessToken || status.integrations.tmdb.hasApiKey,
    anilist: status.integrations.anilist.configured,
    mal: status.integrations.mal.configured,
    webPush: status.integrations.webPush.configured,
  });

  if (validation.warnings.length > 0) {
    validation.warnings.forEach((warn) => console.log(`[7Anime Backend Warning] ${warn}`));
  }

  // Start durable schedule-driven episode synchronization engine (no-op in test env)
  episodeSyncService.startScheduler();
  // Start background notification recovery & delivery worker (no-op in test env)
  notificationDispatcher.start();
});

// Graceful shutdown handling for Render zero-downtime deploys
const gracefulShutdown = (signal: string) => {
  console.log(`[7Anime Backend] Received ${signal}. Starting graceful shutdown...`);
  episodeSyncService.stopScheduler();
  notificationDispatcher.stop();
  server.close(() => {
    console.log('[7Anime Backend] HTTP server closed cleanly. Exiting process.');
    process.exit(0);
  });

  // Force close after 10s timeout
  setTimeout(() => {
    console.error('[7Anime Backend] Forceful shutdown after 10s timeout.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

export { app, server };
