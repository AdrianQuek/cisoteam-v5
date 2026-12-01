import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import type { Response as SupertestResponse } from 'supertest';
import request from 'supertest';
import { expect } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createApp, type AppContext } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
export const V4_REPO_ROOT = '/home/antigravity/AdrianQuek/cisoteam-v4';
export const WORKBOOK_PATH = path.resolve(
  REPO_ROOT,
  'data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
);
export const EXPECTED_SCF_SHA256 =
  '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697';
export const EXPECTED_SCF_BYTES = 5_378_907;
export const DEFAULT_DEMO_PASSWORD = 'CISOTeam2026!';

export const EXPECTED_COUNTS = {
  controls: 1591,
  domains: 34,
  focalDocuments: 270,
  strmErrata: 157,
  erls: 422,
  assessmentObjectives: 6446,
  risks: 65,
  threats: 45,
  privacyPrinciples: 263,
  mergedControls: 23,
  coreFundamentals: 104,
  cmmcL1Aos: 58,
} as const;

export interface SeededDemoAccount {
  email: string;
  role: string;
  primaryWorkspaceId: string;
}

export const SEEDED_DEMO_ACCOUNTS: readonly SeededDemoAccount[] = [
  { email: 'ciso@spectra.local', role: 'administrator', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'practitioner@spectra.local', role: 'vciso_practitioner', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'vendor@acme-cloud.local', role: 'vendor_user', primaryWorkspaceId: 'ws_vendor_acme' },
  { email: 'assessor@cyber3pao.local', role: '3pao_assessor', primaryWorkspaceId: 'ws_3pao_cyber' },
  { email: 'qc@cyber3pao.local', role: '3pao_qc_reviewer', primaryWorkspaceId: 'ws_3pao_cyber' },
  { email: 'blue@spectra.local', role: 'blue_analyst', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'red@spectra.local', role: 'red_operator', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'purple@spectra.local', role: 'purple_lead', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'auditor@spectra.local', role: 'auditor_readonly', primaryWorkspaceId: 'ws_spectra_osa' },
  { email: 'restricted@spectra.local', role: 'restricted_viewer', primaryWorkspaceId: 'ws_spectra_osa' },
] as const;

export interface E2EContext {
  tmpDir: string;
  tempDir: string;
  ctx: AppContext;
  app: AppContext['app'];
  db: AppContext['db'];
  config: AppContext['config'];
  cleanup: () => void;
}

export interface AuthSession {
  token: string;
  user: {
    id: string;
    email: string;
    role: string;
    displayName?: string;
  };
  cookie: string;
  cookies: string[];
}

export function enforceZeroApiKeyEnv(): void {
  const keyName = 'GEMINI_' + 'API_KEY';
  delete process.env[keyName];
  expect(process.env[keyName]).toBeUndefined();
}

export async function createE2EContext(prefix = 'suite'): Promise<E2EContext> {
  enforceZeroApiKeyEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `cisoteam-e2e-${prefix}-`));
  const config = loadConfig({
    dataDir: tmpDir,
    databasePath: path.join(tmpDir, `cisoteam-e2e-${prefix}.db`),
    evidenceDir: path.join(tmpDir, 'evidence'),
    omlxBaseUrl: 'http://127.0.0.1:19999/v1',
    demoMode: true,
  });
  let ctx: AppContext | undefined;
  try {
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);
  } catch (err) {
    try {
      ctx?.close();
    } catch {
      // ignore close errors during failed bootstrap cleanup
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  const cleanup = () => {
    try {
      ctx.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };

  return {
    tmpDir,
    tempDir: tmpDir,
    ctx,
    app: ctx.app,
    db: ctx.db,
    config,
    cleanup,
  };
}

export const createE2EHarness = createE2EContext;

export async function loginAs(
  app: AppContext['app'],
  email: string,
  password = DEFAULT_DEMO_PASSWORD,
): Promise<AuthSession> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status, `loginAs(${email}) failed: ${JSON.stringify(res.body)}`).toBe(200);
  expect(typeof res.body.token).toBe('string');

  const rawCookies = res.headers['set-cookie'];
  const cookieList = Array.isArray(rawCookies)
    ? rawCookies
    : typeof rawCookies === 'string'
      ? [rawCookies]
      : [];
  const sessionCookie =
    cookieList.find((c) => c.startsWith('cisoteam_session='))?.split(';')[0] ??
    `cisoteam_session=${res.body.token}`;

  return {
    token: res.body.token as string,
    user: res.body.user as AuthSession['user'],
    cookie: sessionCookie,
    cookies: cookieList,
  };
}

export async function ingestScf2026Workbook(
  app: AppContext['app'],
  token: string,
): Promise<Record<string, unknown>> {
  const res = await request(app)
    .post('/api/grc/scf/import-workbook')
    .set('Authorization', `Bearer ${token}`)
    .send({ workbookPath: WORKBOOK_PATH });

  expect([200, 201], `SCF workbook import failed: ${JSON.stringify(res.body)}`).toContain(res.status);
  expect(res.body.workbookSha256).toBe(EXPECTED_SCF_SHA256);
  return res.body as Record<string, unknown>;
}

export const ingestScfWorkbook = ingestScf2026Workbook;

export function computeFileSha256(filePath: string): { sha256: string; bytes: number } {
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { sha256, bytes: buf.byteLength };
}

export interface FocalDocumentSummary {
  fdi: string;
  fdn: string;
  scf_column_header: string;
  geography?: string;
}

export async function resolveFocalDocumentFdi(
  app: AppContext['app'],
  token: string,
  pattern: RegExp,
  fallbackPattern?: RegExp,
): Promise<string> {
  const res = await request(app)
    .get('/api/grc/scf/focal-documents')
    .set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  const items = (res.body.items ?? []) as FocalDocumentSummary[];
  const match =
    items.find((d) => pattern.test(`${d.fdi} ${d.fdn} ${d.scf_column_header}`)) ??
    (fallbackPattern
      ? items.find((d) => fallbackPattern.test(`${d.fdi} ${d.fdn} ${d.scf_column_header}`))
      : undefined);
  expect(match, `No focal document matched ${pattern}`).toBeTruthy();
  return match!.fdi;
}

export interface ParsedSseEvent {
  event?: string;
  data: unknown;
  raw: string;
}

export function parseSseEvents(rawBody: string): ParsedSseEvent[] {
  const blocks = rawBody
    .split(/\r?\n\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const events: ParsedSseEvent[] = [];
  for (const block of blocks) {
    let eventName: string | undefined;
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join('\n');
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Keep raw string when SSE data frame is plain text or [DONE]
    }
    events.push({ event: eventName, data: parsed, raw });
  }
  return events;
}

export const collectSseEvents = parseSseEvents;

export function assertPkZipMagic(buffer: Buffer, label = 'ZIP/DOCX payload'): void {
  expect(Buffer.isBuffer(buffer), `${label} must be a Buffer`).toBe(true);
  expect(buffer.length, `${label} must be non-empty`).toBeGreaterThan(64);
  expect(buffer[0], `${label} byte 0 must be 0x50 ('P')`).toBe(0x50);
  expect(buffer[1], `${label} byte 1 must be 0x4b ('K')`).toBe(0x4b);
}

export async function assertValidZipArchive(
  buffer: Buffer,
  label = 'ZIP archive',
  requiredEntries: string[] = [],
): Promise<string[]> {
  assertPkZipMagic(buffer, label);
  const zip = await JSZip.loadAsync(buffer);
  const entryNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  expect(entryNames.length, `${label} must contain at least one file entry`).toBeGreaterThan(0);
  for (const req of requiredEntries) {
    expect(entryNames, `${label} missing required entry "${req}"`).toContain(req);
  }
  return entryNames;
}

export async function assertValidDocxArchive(
  buffer: Buffer,
  label = 'DOCX document',
): Promise<string> {
  assertPkZipMagic(buffer, label);
  const zip = await JSZip.loadAsync(buffer);
  const contentTypes = zip.file('[Content_Types].xml');
  const documentXml = zip.file('word/document.xml');
  expect(contentTypes, `${label} missing [Content_Types].xml`).toBeTruthy();
  expect(documentXml, `${label} missing word/document.xml`).toBeTruthy();
  const xmlText = await documentXml!.async('string');
  expect(xmlText.length, `${label} word/document.xml must be non-empty`).toBeGreaterThan(20);
  return xmlText;
}

export function assertValidOscalRoot(payload: unknown, expectedRootKey: string): Record<string, unknown> {
  expect(payload && typeof payload === 'object', `OSCAL payload must be an object`).toBe(true);
  const root = (payload as Record<string, unknown>)[expectedRootKey] as
    | Record<string, unknown>
    | undefined;
  expect(root, `OSCAL payload missing root key "${expectedRootKey}"`).toBeTruthy();
  expect(typeof root!.uuid).toBe('string');
  expect(String(root!.uuid).length).toBeGreaterThanOrEqual(32);

  const metadata = root!.metadata as Record<string, unknown> | undefined;
  expect(metadata, `OSCAL ${expectedRootKey} missing metadata`).toBeTruthy();
  expect(typeof metadata!.title).toBe('string');
  expect(metadata!['oscal-version']).toBe('1.1.2');
  return root!;
}

export function binaryParser(
  res: SupertestResponse,
  callback: (err: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on('end', () => {
    callback(null, Buffer.concat(chunks));
  });
  res.on('error', (err: Error) => {
    callback(err, Buffer.alloc(0));
  });
}
