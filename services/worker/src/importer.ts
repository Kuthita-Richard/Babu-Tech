import { createHash } from 'node:crypto';
import type pg from 'pg';
import {
  accountContact,
  countCommittedOutside,
  deferImport,
  markImported,
  pullCommitted,
  type Line,
} from '@co/front';
import { importRental } from '@co/rentals';

/** The lines this importer knows how to take in. Others stay committed, untouched, and are only counted. */
export const HANDLED_LINES: readonly Line[] = ['rental'];

export interface ImportReport {
  imported: number;
  rejected: number;
  /** Lines nobody handles yet. They stay committed, untouched, until a handler exists. */
  skipped: number;
  /** Items that could not be processed this time (kept as committed, tried again next time). */
  failed: { submissionId: string; reason: string }[];
}

export interface ImporterDeps {
  front: pg.Pool;
  main: pg.Pool;
  limit?: number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

/**
 * One pass of the importer. Safe to run twice, and from several instances at once: taking a submission into Main is idempotent
 * (see import_rental), and marking it imported only happens after Main has it. If the process dies between the two, the next
 * pass finds the submission still committed, imports it again (a no-op in Main), and marks it.
 */
export async function runImporter(deps: ImporterDeps): Promise<ImportReport> {
  const log = deps.log ?? (() => undefined);
  const report: ImportReport = { imported: 0, rejected: 0, skipped: 0, failed: [] };
  report.skipped = await countCommittedOutside(deps.front, HANDLED_LINES);
  for (const item of await pullCommitted(deps.front, deps.limit ?? 50, HANDLED_LINES)) {
    try {
      // The hash is checked here too, before anything is sent to Main. A mismatch is never imported and never marked: it stays visible.
      if (createHash('sha256').update(item.payloadCanonical, 'utf8').digest('hex') !== item.payloadHash) {
        report.failed.push({ submissionId: item.id, reason: 'payload does not match its hash' });
        log('submission failed its integrity check', { submissionId: item.id });
        await deferImport(deps.front, item.id);
        continue;
      }
      const contact = await accountContact(deps.front, item.accountId);
      if (!contact) {
        report.failed.push({ submissionId: item.id, reason: 'the account is not active' });
        await deferImport(deps.front, item.id);
        continue;
      }
      const rentalId = await importRental(deps.main, {
        submissionId: item.id,
        accountId: item.accountId,
        payloadHash: item.payloadHash,
        payloadCanonical: item.payloadCanonical,
        email: contact.email,
        phone: contact.phone,
      });
      await markImported(deps.front, item.id);
      if (rentalId) report.imported += 1;
      else report.rejected += 1;
    } catch (error) {
      // One bad item must not block the ones behind it. The reason is the error's kind, never its text (it can contain customer data).
      report.failed.push({
        submissionId: item.id,
        reason: (error as { code?: string }).code ?? (error as Error).name,
      });
      log('import failed', { submissionId: item.id, code: (error as { code?: string }).code });
      await deferImport(deps.front, item.id).catch(() => undefined);
    }
  }
  return report;
}
