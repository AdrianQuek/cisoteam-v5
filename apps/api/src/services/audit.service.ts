import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';

const SECRET_KEYS = /password|secret|token|apikey|api_key|totp/i;

export function redactSecrets(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(redactSecrets);
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : redactSecrets(v);
    }
    return out;
  }
  return obj;
}

export class AuditService {
  constructor(private db: Db) {}

  log(params: {
    actorUserId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    outcome?: 'success' | 'denied' | 'error';
    details?: Record<string, unknown>;
  }): string {
    const id = `aud_${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    const detailsJson = JSON.stringify(redactSecrets(params.details ?? {}));
    const prev = this.db
      .prepare('SELECT event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1')
      .get() as { event_hash: string } | undefined;
    const prevHash = prev?.event_hash ?? 'GENESIS';
    const payload = `${prevHash}|${id}|${params.actorUserId ?? ''}|${params.action}|${params.entityType}|${params.entityId ?? ''}|${params.outcome ?? 'success'}|${detailsJson}|${createdAt}`;
    const eventHash = crypto.createHash('sha256').update(payload).digest('hex');

    this.db
      .prepare(
        `INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, outcome, details_json, prev_hash, event_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.actorUserId ?? null,
        params.action,
        params.entityType,
        params.entityId ?? null,
        params.outcome ?? 'success',
        detailsJson,
        prevHash,
        eventHash,
        createdAt
      );
    return id;
  }

  list(limit = 100): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare(
        `SELECT a.*, u.email as actor_email, u.display_name as actor_name
         FROM audit_events a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.rowid DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      details: JSON.parse(String(r.details_json || '{}')),
    }));
  }

  verifyChain(): { valid: boolean; checked: number; firstInvalidId?: string } {
    const rows = this.db
      .prepare('SELECT * FROM audit_events ORDER BY rowid ASC')
      .all() as Array<Record<string, unknown>>;
    let expectedPrev = 'GENESIS';
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return { valid: false, checked: rows.length, firstInvalidId: String(r.id) };
      }
      const payload = `${r.prev_hash}|${r.id}|${r.actor_user_id ?? ''}|${r.action}|${r.entity_type}|${r.entity_id ?? ''}|${r.outcome}|${r.details_json}|${r.created_at}`;
      const computed = crypto.createHash('sha256').update(payload).digest('hex');
      if (computed !== r.event_hash) {
        return { valid: false, checked: rows.length, firstInvalidId: String(r.id) };
      }
      expectedPrev = String(r.event_hash);
    }
    return { valid: true, checked: rows.length };
  }
}
