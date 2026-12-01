import path from 'node:path';

export interface AppConfig {
  nodeEnv: string;
  host: string;
  port: number;
  corsOrigin: string;
  dataDir: string;
  databasePath: string;
  evidenceDir: string;
  sessionSecret: string;
  sessionTtlHours: number;
  demoMode: boolean;
  aiProvider: string;
  omlxBaseUrl: string;
  omlxDisplayName: string;
  omlxModelBinding: string;
  omlxApiKey: string;
  aiCloudFallback: boolean;
  aiMaxConcurrency: number;
  aiRequestTimeoutMs: number;
  offlineMode: boolean;
  allowScfUpdateCheck: boolean;
  allowPublicSourceObservatory: boolean;
  learningSchedulerEnabled: boolean;
  learningTimezone: string;
  learningLocalTime: string;
  redMaxConcurrentRuns: number;
  redDefaultTimeoutMs: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 4100),
    corsOrigin: process.env.CORS_ORIGIN || 'http://127.0.0.1:5179',
    dataDir,
    databasePath: process.env.DATABASE_PATH
      ? path.resolve(process.env.DATABASE_PATH)
      : path.join(dataDir, 'cisoteam.db'),
    evidenceDir: process.env.EVIDENCE_DIR
      ? path.resolve(process.env.EVIDENCE_DIR)
      : path.join(dataDir, 'evidence'),
    sessionSecret: process.env.SESSION_SECRET || 'local-dev-cisoteam-v4-session-secret-not-for-prod',
    sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),
    demoMode: (process.env.DEMO_MODE ?? 'true') === 'true',
    aiProvider: process.env.AI_PROVIDER || 'omlx',
    omlxBaseUrl: (process.env.OMLX_BASE_URL || 'http://127.0.0.1:8000/v1').replace(/\/+$/, ''),
    omlxDisplayName: process.env.OMLX_DISPLAY_NAME || 'Qwen 3.8 Flash Next',
    omlxModelBinding: process.env.OMLX_MODEL_BINDING || '',
    omlxApiKey: process.env.OMLX_API_KEY || '',
    aiCloudFallback: false, // Hard-disabled in delivered configuration per Section 5
    aiMaxConcurrency: Number(process.env.AI_MAX_CONCURRENCY || 2),
    aiRequestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000),
    offlineMode: (process.env.OFFLINE_MODE ?? 'false') === 'true',
    allowScfUpdateCheck: (process.env.ALLOW_SCF_UPDATE_CHECK ?? 'true') === 'true',
    allowPublicSourceObservatory: (process.env.ALLOW_PUBLIC_SOURCE_OBSERVATORY ?? 'false') === 'true',
    learningSchedulerEnabled: (process.env.LEARNING_SCHEDULER_ENABLED ?? 'false') === 'true',
    learningTimezone: process.env.LEARNING_TIMEZONE || 'Asia/Singapore',
    learningLocalTime: process.env.LEARNING_LOCAL_TIME || '02:00',
    redMaxConcurrentRuns: Number(process.env.RED_MAX_CONCURRENT_RUNS || 2),
    redDefaultTimeoutMs: Number(process.env.RED_DEFAULT_TIMEOUT_MS || 15000),
    ...overrides,
  };
}
