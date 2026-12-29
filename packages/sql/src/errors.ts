/**
 * What a database refusal means to a caller, as a table. Anything not listed is an internal error, and the database's own message is
 * never passed on: it can contain the values that were sent. Both HTTP services use this one table.
 */
export type DbErrorMeaning = 'conflict' | 'invalid_request' | 'forbidden' | 'unavailable';

const MEANING: Record<string, DbErrorMeaning> = {
  '23505': 'conflict', // unique violation
  '23P01': 'conflict', // exclusion violation: the slot is taken
  '23000': 'conflict', // a state machine or a lock refused
  '23514': 'invalid_request', // a check constraint
  '23502': 'invalid_request',
  '23503': 'invalid_request', // foreign key: pointing at something that is not theirs or does not exist
  '22P02': 'invalid_request',
  '42501': 'forbidden',
  '40001': 'unavailable',
  '40P01': 'unavailable',
  '57014': 'unavailable', // statement timeout
  '53300': 'unavailable', // too many connections
};

export function meaningOfDbError(error: unknown): DbErrorMeaning | null {
  const code = (error as { code?: string } | null)?.code;
  return code !== undefined && Object.hasOwn(MEANING, code) ? (MEANING[code] as DbErrorMeaning) : null;
}
