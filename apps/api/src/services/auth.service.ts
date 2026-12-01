import crypto from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { ROLE_PERMISSIONS, type AccountType, type Permission } from '@cisoteam/shared';
import type { Db } from '../db/connection.js';
import type { AppConfig } from '../config.js';
import type { AuditService } from './audit.service.js';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  accountType: AccountType;
  role: string;
  permissions: Permission[];
  totpEnabled: boolean;
  isActive: boolean;
  accessPolicyRev: number;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secretBase32: string, stepOffset = 0, nowMs = Date.now()): string {
  const counter = Math.floor(nowMs / 1000 / 30) + stepOffset;
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    if (generateTotpCode(secretBase32, offset) === clean) return true;
  }
  return false;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export class AuthService {
  constructor(
    private db: Db,
    private config: AppConfig,
    private audit: AuditService
  ) {}

  async hashPassword(password: string): Promise<string> {
    return argon2Hash(password, {
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
  }

  async verifyPassword(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await argon2Verify(passwordHash, password);
    } catch {
      return false;
    }
  }

  private mapUserRow(row: Record<string, unknown>): AuthUser {
    const role = String(row.role);
    const explicitPerms = JSON.parse(String(row.permissions_json || '[]')) as Permission[];
    const rolePerms = ROLE_PERMISSIONS[role] ?? [];
    const merged = Array.from(new Set([...rolePerms, ...explicitPerms])) as Permission[];
    return {
      id: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name),
      accountType: String(row.account_type) as AccountType,
      role,
      permissions: merged,
      totpEnabled: Number(row.totp_enabled) === 1,
      isActive: Number(row.is_active) === 1,
      accessPolicyRev: Number(row.access_policy_rev ?? 1),
    };
  }

  async registerUser(params: {
    email: string;
    displayName: string;
    password: string;
    role?: string;
    accountType?: AccountType;
    extraPermissions?: Permission[];
    actorUserId?: string | null;
  }): Promise<AuthUser> {
    const email = params.email.trim().toLowerCase();
    const existing = this.db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      throw new Error('A user with this email already exists');
    }
    const id = `usr_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const pwHash = await this.hashPassword(params.password);
    const role = params.role || 'grc_analyst';
    const accountType = params.accountType || 'standard';
    const extraPerms = JSON.stringify(params.extraPermissions ?? []);

    this.db
      .prepare(
        `INSERT INTO users (id, email, display_name, password_hash, account_type, role, permissions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, email, params.displayName.trim(), pwHash, accountType, role, extraPerms, now, now);

    this.audit.log({
      actorUserId: params.actorUserId ?? id,
      action: 'auth.user_registered',
      entityType: 'user',
      entityId: id,
      details: { email, role, accountType },
    });

    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    return this.mapUserRow(row);
  }

  async login(
    emailRaw: string,
    password: string,
    userAgent?: string
  ): Promise<{ token: string; user: AuthUser; requiresMfa: boolean }> {
    const email = emailRaw.trim().toLowerCase();
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
      | Record<string, unknown>
      | undefined;

    if (!row || Number(row.is_active) !== 1) {
      this.audit.log({
        action: 'auth.login_failed',
        entityType: 'user',
        outcome: 'denied',
        details: { email, reason: 'not_found_or_inactive' },
      });
      throw new Error('Invalid email or password');
    }

    if (row.locked_until && new Date(String(row.locked_until)).getTime() > Date.now()) {
      this.audit.log({
        actorUserId: String(row.id),
        action: 'auth.login_locked',
        entityType: 'user',
        entityId: String(row.id),
        outcome: 'denied',
        details: { lockedUntil: row.locked_until },
      });
      throw new Error('Account temporarily locked due to repeated failed attempts');
    }

    const ok = await this.verifyPassword(String(row.password_hash), password);
    if (!ok) {
      const attempts = Number(row.failed_attempts || 0) + 1;
      const lockedUntil =
        attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      this.db
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?')
        .run(attempts, lockedUntil, new Date().toISOString(), String(row.id));
      this.audit.log({
        actorUserId: String(row.id),
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: String(row.id),
        outcome: 'denied',
        details: { attempts, lockedUntil },
      });
      throw new Error('Invalid email or password');
    }

    this.db
      .prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), String(row.id));

    const user = this.mapUserRow(row);
    const token = crypto.randomBytes(32).toString('hex');
    const sessionId = `ses_${crypto.randomUUID()}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.sessionTtlHours * 3600 * 1000).toISOString();
    const requiresMfa = user.totpEnabled;

    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, mfa_verified, expires_at, created_at, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sessionId,
        user.id,
        hashToken(token),
        requiresMfa ? 0 : 1,
        expiresAt,
        now.toISOString(),
        userAgent ?? ''
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'auth.login_success',
      entityType: 'session',
      entityId: sessionId,
      details: { requiresMfa },
    });

    return { token, user, requiresMfa };
  }

  getSession(token: string): { sessionId: string; user: AuthUser; mfaVerified: boolean } | null {
    const row = this.db
      .prepare(
        `SELECT s.id as session_id, s.mfa_verified, s.revoked_at, s.expires_at, u.*
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(hashToken(token)) as Record<string, unknown> | undefined;

    if (!row) return null;
    if (row.revoked_at) return null;
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) return null;
    if (Number(row.is_active) !== 1) return null;

    return {
      sessionId: String(row.session_id),
      user: this.mapUserRow(row),
      mfaVerified: Number(row.mfa_verified) === 1,
    };
  }

  revokeSession(token: string, actorUserId?: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
      .run(now, hashToken(token));
    this.audit.log({
      actorUserId: actorUserId ?? null,
      action: 'auth.session_revoked',
      entityType: 'session',
    });
  }

  revokeAllUserSessions(userId: string, actorUserId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, userId);
    this.audit.log({
      actorUserId,
      action: 'auth.all_sessions_revoked',
      entityType: 'user',
      entityId: userId,
    });
  }

  setupTotp(userId: string): { secret: string; otpauthUrl: string; recoveryCodes: string[] } {
    const userRow = this.db.prepare('SELECT email FROM users WHERE id = ?').get(userId) as
      | { email: string }
      | undefined;
    if (!userRow) throw new Error('User not found');

    const secret = base32Encode(crypto.randomBytes(20));
    const recoveryCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(2).toString('hex')}-${crypto.randomBytes(2).toString('hex')}`.toUpperCase()
    );
    const hashedCodes = recoveryCodes.map((c) => hashToken(c));

    this.db
      .prepare('UPDATE users SET totp_secret = ?, recovery_codes_json = ?, updated_at = ? WHERE id = ?')
      .run(secret, JSON.stringify(hashedCodes), new Date().toISOString(), userId);

    this.audit.log({
      actorUserId: userId,
      action: 'auth.totp_setup_initiated',
      entityType: 'user',
      entityId: userId,
    });

    return {
      secret,
      otpauthUrl: `otpauth://totp/CISOTeam:${encodeURIComponent(userRow.email)}?secret=${secret}&issuer=CISOTeam`,
      recoveryCodes,
    };
  }

  verifyAndEnableTotp(userId: string, code: string, sessionId?: string): boolean {
    const row = this.db.prepare('SELECT totp_secret, recovery_codes_json FROM users WHERE id = ?').get(userId) as
      | { totp_secret: string | null; recovery_codes_json: string }
      | undefined;
    if (!row?.totp_secret) return false;

    let valid = verifyTotpCode(row.totp_secret, code);
    if (!valid) {
      const hashed = hashToken(code.trim().toUpperCase());
      const codes = JSON.parse(row.recovery_codes_json || '[]') as string[];
      const idx = codes.indexOf(hashed);
      if (idx !== -1) {
        codes.splice(idx, 1);
        this.db
          .prepare('UPDATE users SET recovery_codes_json = ? WHERE id = ?')
          .run(JSON.stringify(codes), userId);
        valid = true;
      }
    }

    if (!valid) return false;

    this.db
      .prepare('UPDATE users SET totp_enabled = 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), userId);
    if (sessionId) {
      this.db.prepare('UPDATE sessions SET mfa_verified = 1 WHERE id = ?').run(sessionId);
    }
    this.audit.log({
      actorUserId: userId,
      action: 'auth.totp_verified',
      entityType: 'user',
      entityId: userId,
    });
    return true;
  }

  updateUserRoleAndAccess(
    targetUserId: string,
    updates: { role?: string; accountType?: AccountType; isActive?: boolean; extraPermissions?: Permission[] },
    actorUserId: string
  ): AuthUser {
    const existing = this.db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error('User not found');

    const nextRole = updates.role ?? String(existing.role);
    const nextAccountType = updates.accountType ?? String(existing.account_type);
    const nextActive = updates.isActive === undefined ? Number(existing.is_active) : updates.isActive ? 1 : 0;
    const nextPerms =
      updates.extraPermissions !== undefined
        ? JSON.stringify(updates.extraPermissions)
        : String(existing.permissions_json);
    const nextRev = Number(existing.access_policy_rev ?? 1) + 1;

    this.db
      .prepare(
        `UPDATE users
         SET role = ?, account_type = ?, is_active = ?, permissions_json = ?, access_policy_rev = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextRole, nextAccountType, nextActive, nextPerms, nextRev, new Date().toISOString(), targetUserId);

    this.audit.log({
      actorUserId,
      action: 'admin.user_access_updated',
      entityType: 'user',
      entityId: targetUserId,
      details: { role: nextRole, accountType: nextAccountType, isActive: nextActive === 1, accessPolicyRev: nextRev },
    });

    const updated = this.db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId) as Record<string, unknown>;
    return this.mapUserRow(updated);
  }

  listUsers(): AuthUser[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUserRow(r));
  }

  hasPermission(user: AuthUser, perm: Permission): boolean {
    return user.permissions.includes(perm);
  }
}
