-- The audit database: a tamper-evident, append-only record of who did what.
-- The application computes each entry's canonical text and hash. The database refuses anything that is not the next
-- link, refuses every change after the fact, and derives its searchable columns from the exact text that was hashed.

CREATE TABLE audit_log (
  seq bigint PRIMARY KEY CHECK (seq >= 1),
  prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$'),
  -- The exact bytes that were hashed. Everything below is derived from it, so they cannot disagree.
  payload_canonical text NOT NULL CHECK (length(payload_canonical) BETWEEN 2 AND 65536),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  actor text GENERATED ALWAYS AS ((payload_canonical::jsonb) ->> 'actor') STORED,
  action text GENERATED ALWAYS AS ((payload_canonical::jsonb) ->> 'action') STORED,
  subject_type text GENERATED ALWAYS AS ((payload_canonical::jsonb) #>> '{subject,type}') STORED,
  subject_id text GENERATED ALWAYS AS ((payload_canonical::jsonb) #>> '{subject,id}') STORED,
  request_id text GENERATED ALWAYS AS ((payload_canonical::jsonb) ->> 'requestId') STORED,
  CONSTRAINT audit_payload_shape CHECK (
    jsonb_typeof(payload_canonical::jsonb) = 'object'
    AND (payload_canonical::jsonb) ?& ARRAY['actor', 'action', 'subject', 'requestId', 'at']
  )
);
CREATE INDEX audit_log_actor ON audit_log (actor, seq);
CREATE INDEX audit_log_subject ON audit_log (subject_type, subject_id, seq);
CREATE INDEX audit_log_action ON audit_log (action, seq);
CREATE INDEX audit_log_request ON audit_log (request_id);

-- The same hash the application computes (see the chain package), so the database can check it instead of trusting it.
CREATE FUNCTION chain_hash(prev text, seq bigint, canonical text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT encode(sha256(
     convert_to('co.chain.v1', 'UTF8') || '\x00'::bytea || convert_to(prev, 'UTF8') || '\x00'::bytea
     || convert_to(seq::text, 'UTF8') || '\x00'::bytea || convert_to(canonical, 'UTF8')), 'hex') $$;

-- Each new row must be exactly the next link: seq one higher, prev_hash equal to the last hash.
-- SECURITY DEFINER: the writer may not read the log, but the guard must, to check the link. search_path is pinned so
-- nothing the caller defines can stand in for the real table.
CREATE FUNCTION audit_chain_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE last_seq bigint; last_hash text;
BEGIN
  SELECT seq, hash INTO last_seq, last_hash FROM audit_log ORDER BY seq DESC LIMIT 1;
  IF last_seq IS NULL THEN
    IF NEW.seq <> 1 OR NEW.prev_hash <> repeat('0', 64) THEN
      RAISE EXCEPTION 'the first audit entry must be number 1 after the genesis hash' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF NEW.seq <> last_seq + 1 OR NEW.prev_hash <> last_hash THEN
    RAISE EXCEPTION 'audit entry % does not follow entry %', NEW.seq, last_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.hash <> chain_hash(NEW.prev_hash, NEW.seq, NEW.payload_canonical) THEN
    RAISE EXCEPTION 'audit entry % has a hash that does not match its content', NEW.seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_chain_guard();

CREATE FUNCTION audit_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the audit record is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER audit_log_frozen BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_no_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_no_change();

-- Signed checkpoints: a head the application cannot rewrite later (the signature key lives outside the database).
CREATE TABLE audit_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_seq bigint NOT NULL CHECK (from_seq >= 1),
  to_seq bigint NOT NULL UNIQUE,
  root text NOT NULL CHECK (root ~ '^[0-9a-f]{64}$'),
  head_hash text NOT NULL CHECK (head_hash ~ '^[0-9a-f]{64}$'),
  key_id text NOT NULL CHECK (length(key_id) BETWEEN 1 AND 100),
  signature bytea NOT NULL CHECK (octet_length(signature) = 64),
  created_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_seq >= from_seq)
);
CREATE FUNCTION audit_checkpoint_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM audit_log WHERE seq = NEW.to_seq AND hash = NEW.head_hash) THEN
    RAISE EXCEPTION 'checkpoint does not match the audit entry at % ', NEW.to_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER audit_checkpoints_match BEFORE INSERT ON audit_checkpoints FOR EACH ROW EXECUTE FUNCTION audit_checkpoint_guard();
CREATE TRIGGER audit_checkpoints_frozen BEFORE UPDATE OR DELETE ON audit_checkpoints FOR EACH ROW EXECUTE FUNCTION audit_no_change();
CREATE TRIGGER audit_checkpoints_no_truncate BEFORE TRUNCATE ON audit_checkpoints FOR EACH STATEMENT EXECUTE FUNCTION audit_no_change();

-- The writer may add rows and learn only the current head, never read the history.
CREATE FUNCTION audit_head() RETURNS TABLE (seq bigint, hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT a.seq, a.hash FROM audit_log a ORDER BY a.seq DESC LIMIT 1 $$;

REVOKE ALL ON audit_log, audit_checkpoints FROM PUBLIC;
REVOKE ALL ON FUNCTION audit_head() FROM PUBLIC;
GRANT INSERT ON audit_log TO co_audit_writer;
GRANT EXECUTE ON FUNCTION audit_head() TO co_audit_writer, co_audit_verifier;
GRANT SELECT ON audit_log, audit_checkpoints TO co_audit_reader, co_audit_verifier;
GRANT INSERT ON audit_checkpoints TO co_audit_verifier;
