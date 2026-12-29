import type pg from 'pg';
import { clearBlock, project, setBlock } from '@co/front';
import { markProcessed, pendingOutbox } from '@co/rentals';

export interface ProjectorDeps {
  front: pg.Pool;
  main: pg.Pool;
  limit?: number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

export interface ProjectReport {
  processed: number;
  failed: number;
}

/** What a customer is told about a rental status, in plain words. A table, so the wording is reviewed in one place. */
export const STATUS_LABEL: Readonly<Record<string, string>> = {
  requested: 'Request received',
  confirmed: 'Confirmed',
  active: 'In progress',
  returned: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Not accepted',
};

/** Statuses during which the vehicle is unavailable to others. */
const BLOCKS = new Set(['confirmed', 'active']);

/**
 * One pass over the outbox in order. Each item updates the customer's view and the availability blocks in the Front database,
 * and only then is marked processed, so a crash repeats an item rather than losing it. Repeating is harmless: the view takes
 * the newest `as_of`, blocks are one row per rental, and clearing a missing block is a no-op.
 */
export async function runProjector(deps: ProjectorDeps): Promise<ProjectReport> {
  const log = deps.log ?? (() => undefined);
  const report: ProjectReport = { processed: 0, failed: 0 };
  for (const item of await pendingOutbox(deps.main, deps.limit ?? 200)) {
    try {
      if (item.topic === 'rental.changed') {
        const p = item.payload as {
          rentalId: string;
          status: string;
          vehicleId: string;
          accountId: string | null;
          from: string;
          to: string;
          at: string;
        };
        const vehicle = (
          await deps.main.query<{ registration: string; make: string; model: string }>(
            'SELECT registration, make, model FROM vehicles WHERE id = $1',
            [p.vehicleId],
          )
        ).rows[0];
        if (p.accountId) {
          await project(deps.front, {
            accountId: p.accountId,
            objectType: 'rental',
            objectId: p.rentalId,
            status: STATUS_LABEL[p.status] ?? p.status,
            summary: {
              vehicle: vehicle ? `${vehicle.make} ${vehicle.model} (${vehicle.registration})` : null,
              from: p.from,
              to: p.to,
              code: p.status,
            },
            asOf: new Date(p.at),
          });
        }
        if (BLOCKS.has(p.status))
          await setBlock(deps.front, {
            vehicleId: p.vehicleId,
            from: new Date(p.from),
            to: new Date(p.to),
            reason: 'rented',
            sourceRef: p.rentalId,
          });
        else await clearBlock(deps.front, p.rentalId);
      }
      await markProcessed(deps.main, item.id);
      report.processed += 1;
    } catch (error) {
      report.failed += 1;
      log('projection failed', { outboxId: item.id, code: (error as { code?: string }).code });
      break; // keep order: later items wait until this one succeeds
    }
  }
  return report;
}
