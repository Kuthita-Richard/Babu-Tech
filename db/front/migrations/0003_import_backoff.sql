-- A submission the importer cannot take in (failed integrity check, inactive account, a transient error) must not be retried on every
-- pass, or enough of them at the head of the queue would starve everything behind them. Each failure delays the next try, up to an hour.
ALTER TABLE submissions
  ADD COLUMN import_attempts smallint NOT NULL DEFAULT 0 CHECK (import_attempts >= 0),
  ADD COLUMN retry_after timestamptz;

-- Items waiting to be tried again are found by a partial index.
DROP INDEX submissions_to_import;
CREATE INDEX submissions_to_import ON submissions (committed_at) WHERE state = 'committed';

CREATE FUNCTION defer_import(p_submission uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE submissions
      SET import_attempts = least(import_attempts + 1, 30),
          retry_after = now() + least(interval '1 hour', interval '30 seconds' * power(2, least(import_attempts, 7)))
    WHERE id = p_submission AND state = 'committed' $$;
REVOKE ALL ON FUNCTION defer_import(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION defer_import(uuid) TO co_front_worker;
GRANT SELECT (import_attempts, retry_after) ON submissions TO co_front_worker;
