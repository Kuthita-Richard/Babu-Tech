import type pg from 'pg';
import { type AuditEvent, appendAudit } from '@co/audit';

/** Where audit events go. The production sink writes to the audit database; tests use an in-memory one. */
export interface AuditSink {
  record(event: AuditEvent): Promise<void>;
}

/** Raised when an event that must be recorded BEFORE a change could not be. Nothing was changed. */
export class AuditUnavailable extends Error {}

export const databaseAudit = (pool: pg.Pool): AuditSink => ({
  async record(event) {
    await appendAudit(pool, event);
  },
});
