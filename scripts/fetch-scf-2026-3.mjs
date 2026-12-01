#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const SCF_2026_3_URL =
  'https://raw.githubusercontent.com/securecontrolsframework/securecontrolsframework/main/secure-controls-framework-scf-2026-3.xlsx';

export const SCF_2026_3_SHA256 =
  '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697';

export const DEFAULT_SCF_WORKBOOK_PATH = path.resolve(
  REPO_ROOT,
  'data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
);

export const SCF_CC_BY_ND_ATTRIBUTION =
  'Secure Controls Framework (SCF) 2026.3 — Copyright © Secure Controls Framework Council, LLC. Licensed under Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND 4.0).';

/**
 * Compute SHA-256 hex digest of a file on disk.
 * @param {string} filePath
 * @returns {Promise<string>}
 */
export async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Verify a workbook file against the expected SHA-256 hash.
 * @param {string} filePath
 * @param {string} [expectedSha256]
 * @returns {Promise<{ valid: boolean; actualSha256: string; expectedSha256: string; byteLength: number }>}
 */
export async function verifyWorkbookSha256(
  filePath,
  expectedSha256 = SCF_2026_3_SHA256,
) {
  const stat = await fs.promises.stat(filePath);
  const actualSha256 = await computeFileSha256(filePath);
  return {
    valid: actualSha256.toLowerCase() === expectedSha256.toLowerCase(),
    actualSha256,
    expectedSha256: expectedSha256.toLowerCase(),
    byteLength: stat.size,
  };
}

/**
 * Idempotently fetch and verify the authoritative SCF 2026.3 Excel workbook.
 * If the target file already exists and matches the expected SHA-256, skips download.
 * If a downloaded file fails SHA-256 verification, deletes the bad file and throws.
 *
 * @param {{ targetPath?: string; url?: string; expectedSha256?: string; force?: boolean; quiet?: boolean }} [options]
 */
export async function fetchAndVerifyScfWorkbook(options = {}) {
  const targetPath = options.targetPath || DEFAULT_SCF_WORKBOOK_PATH;
  const url = options.url || SCF_2026_3_URL;
  const expectedSha256 = (options.expectedSha256 || SCF_2026_3_SHA256).toLowerCase();
  const force = Boolean(options.force);
  const quiet = Boolean(options.quiet);

  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });

  if (!force && fs.existsSync(targetPath)) {
    const check = await verifyWorkbookSha256(targetPath, expectedSha256);
    if (check.valid) {
      if (!quiet) {
        console.log(
          `[SCF 2026.3] Cache hit verified: ${targetPath} (${check.byteLength} bytes, sha256=${check.actualSha256})`,
        );
      }
      return {
        path: targetPath,
        sha256: check.actualSha256,
        byteLength: check.byteLength,
        cached: true,
        attribution: SCF_CC_BY_ND_ATTRIBUTION,
      };
    }
    if (!quiet) {
      console.warn(
        `[SCF 2026.3] Cached file SHA-256 mismatch (got ${check.actualSha256}, expected ${expectedSha256}). Removing and re-downloading...`,
      );
    }
    await fs.promises.unlink(targetPath);
  }

  if (!quiet) {
    console.log(`[SCF 2026.3] Downloading authoritative workbook from ${url}...`);
  }

  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'CISOTeam-v5.0-SCF-Fetcher' },
  });
  if (!response.ok) {
    throw new Error(
      `Failed to download SCF 2026.3 workbook: HTTP ${response.status} ${response.statusText}`,
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const tempPath = `${targetPath}.tmp.${process.pid}`;

  await fs.promises.writeFile(tempPath, buffer);
  const check = await verifyWorkbookSha256(tempPath, expectedSha256);
  if (!check.valid) {
    await fs.promises.unlink(tempPath).catch(() => {});
    throw new Error(
      `SCF 2026.3 SHA-256 verification failed! Expected ${expectedSha256}, got ${check.actualSha256}`,
    );
  }

  await fs.promises.rename(tempPath, targetPath);
  if (!quiet) {
    console.log(
      `[SCF 2026.3] Downloaded & verified: ${targetPath} (${check.byteLength} bytes, sha256=${check.actualSha256})`,
    );
  }

  return {
    path: targetPath,
    sha256: check.actualSha256,
    byteLength: check.byteLength,
    cached: false,
    attribution: SCF_CC_BY_ND_ATTRIBUTION,
  };
}

// CLI entrypoint when executed directly
const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const force = process.argv.includes('--force');
  const outIdx = process.argv.indexOf('--out');
  const targetPath = outIdx >= 0 && process.argv[outIdx + 1]
    ? path.resolve(process.argv[outIdx + 1])
    : DEFAULT_SCF_WORKBOOK_PATH;

  fetchAndVerifyScfWorkbook({ targetPath, force })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[SCF 2026.3] Error: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
