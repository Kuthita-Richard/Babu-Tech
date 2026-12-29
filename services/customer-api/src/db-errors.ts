import { meaningOfDbError } from '@co/sql';
import type { ErrorCode } from '@co/web';

/** The shared table lives in @co/sql; this adapts it to the web base's error codes. */
export const meaningOf = (error: unknown): ErrorCode | null => meaningOfDbError(error);
