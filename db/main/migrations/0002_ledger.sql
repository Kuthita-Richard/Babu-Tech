-- The Main database, part 2: the ledger. Append-only, double-entry, hash-chained.
-- Journals enter through ONE function, post_journal(), which takes the exact canonical text the application hashed.
-- Everything stored is derived from that text inside the database, so the rows and the hashed text cannot disagree.

CREATE FUNCTION chain_hash(prev text, seq bigint, canonical text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT encode(sha256(
     convert_to('co.chain.v1', 'UTF8') || '\x00'::bytea || convert_to(prev, 'UTF8') || '\x00'::bytea
     || convert_to(seq::text, 'UTF8') || '\x00'::bytea || convert_to(canonical, 'UTF8')), 'hex') $$;

CREATE TABLE ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[0-9A-Za-z._-]{1,20}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What an account is never changes. A mistake is fixed by a new account and a reversing journal, not an edit.
CREATE FUNCTION ledger_account_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'accounts are closed (active = false), never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.code <> OLD.code OR NEW.type <> OLD.type OR NEW.currency <> OLD.currency OR NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'an account''s code, type and currency never change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_accounts_rules BEFORE UPDATE OR DELETE ON ledger_accounts FOR EACH ROW EXECUTE FUNCTION ledger_account_rules();

CREATE TABLE journals (
  seq bigint PRIMARY KEY CHECK (seq >= 1),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[0-9a-f]{64}$'),
  payload_canonical text NOT NULL CHECK (length(payload_canonical) BETWEEN 2 AND 262144),
  posted_at timestamptz NOT NULL,
  memo text NOT NULL,
  reversal_of uuid REFERENCES journals (id),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX journals_one_reversal ON journals (reversal_of) WHERE reversal_of IS NOT NULL;
CREATE INDEX journals_posted ON journals (posted_at);

CREATE TABLE ledger_entries (
  journal_seq bigint NOT NULL REFERENCES journals (seq),
  line integer NOT NULL CHECK (line >= 1),
  account_id uuid NOT NULL REFERENCES ledger_accounts (id),
  side text NOT NULL CHECK (side IN ('debit', 'credit')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  PRIMARY KEY (journal_seq, line)
);
CREATE INDEX ledger_entries_account ON ledger_entries (account_id, journal_seq);

CREATE FUNCTION ledger_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the ledger is append-only. Post a reversing journal instead.', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER journals_frozen BEFORE UPDATE OR DELETE ON journals FOR EACH ROW EXECUTE FUNCTION ledger_no_change();
CREATE TRIGGER journals_no_truncate BEFORE TRUNCATE ON journals FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_change();
CREATE TRIGGER entries_frozen BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_no_change();
CREATE TRIGGER entries_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_change();

-- Second layer: whatever path rows arrive by, at commit every journal must balance in every currency, with both sides present.
CREATE FUNCTION ledger_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad integer; sides integer;
BEGIN
  SELECT count(*) INTO bad FROM (
    SELECT currency FROM ledger_entries WHERE journal_seq = NEW.journal_seq
    GROUP BY currency HAVING sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0) x;
  SELECT count(DISTINCT side) INTO sides FROM ledger_entries WHERE journal_seq = NEW.journal_seq;
  IF bad > 0 OR sides < 2 THEN
    RAISE EXCEPTION 'journal % does not balance: debits must equal credits in every currency', NEW.journal_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();

CREATE FUNCTION ledger_head() RETURNS TABLE (seq bigint, hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT j.seq, j.hash FROM journals j ORDER BY j.seq DESC LIMIT 1 $$;

CREATE FUNCTION post_journal(p_seq bigint, p_prev text, p_hash text, p_canonical text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  doc jsonb; last_seq bigint; last_hash text; expected integer; stored integer;
  orig journals%ROWTYPE; rev_key text; mirror_ok boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(7342004);
  doc := p_canonical::jsonb;

  SELECT j.seq, j.hash INTO last_seq, last_hash FROM journals j ORDER BY j.seq DESC LIMIT 1;
  IF last_seq IS NULL THEN
    IF p_seq <> 1 OR p_prev <> repeat('0', 64) THEN RAISE EXCEPTION 'the first journal must be number 1' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  ELSIF p_seq <> last_seq + 1 OR p_prev <> last_hash THEN
    RAISE EXCEPTION 'journal % does not follow journal %', p_seq, last_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_hash <> chain_hash(p_prev, p_seq, p_canonical) THEN
    RAISE EXCEPTION 'journal % has a hash that does not match its content', p_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF jsonb_typeof(doc) <> 'object' OR NOT (doc ?& ARRAY['key', 'postedAt', 'memo', 'lines']) OR jsonb_typeof(doc -> 'lines') <> 'array' THEN
    RAISE EXCEPTION 'journal %: malformed', p_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  expected := jsonb_array_length(doc -> 'lines');
  IF expected < 2 THEN RAISE EXCEPTION 'a journal needs at least two lines' USING ERRCODE = 'integrity_constraint_violation'; END IF;

  rev_key := doc ->> 'reversalOfKey';
  IF rev_key IS NOT NULL THEN
    SELECT * INTO orig FROM journals WHERE idempotency_key = rev_key;
    IF NOT FOUND THEN RAISE EXCEPTION 'cannot reverse %: no such journal', rev_key USING ERRCODE = 'integrity_constraint_violation'; END IF;
  END IF;

  INSERT INTO journals (seq, idempotency_key, prev_hash, hash, payload_canonical, posted_at, memo, reversal_of)
  VALUES (p_seq, doc ->> 'key', p_prev, p_hash, p_canonical, (doc ->> 'postedAt')::timestamptz, doc ->> 'memo', orig.id);

  INSERT INTO ledger_entries (journal_seq, line, account_id, side, amount_minor, currency)
  SELECT p_seq, t.ord::int, a.id, t.l ->> 'side', (t.l -> 'amount' ->> 'v')::bigint, t.l ->> 'currency'
    FROM jsonb_array_elements(doc -> 'lines') WITH ORDINALITY AS t(l, ord)
    JOIN ledger_accounts a ON a.code = t.l ->> 'account'
   WHERE t.l -> 'amount' ->> '$' = 'bigint';
  GET DIAGNOSTICS stored = ROW_COUNT;
  IF stored <> expected THEN
    RAISE EXCEPTION 'journal %: a line names an unknown account or has a malformed amount', p_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
              WHERE e.journal_seq = p_seq AND (NOT a.active OR a.currency <> e.currency)) THEN
    RAISE EXCEPTION 'journal %: a line uses a closed account or the wrong currency', p_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM ledger_entries WHERE journal_seq = p_seq GROUP BY currency
              HAVING sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0)
     OR (SELECT count(DISTINCT side) FROM ledger_entries WHERE journal_seq = p_seq) < 2 THEN
    RAISE EXCEPTION 'journal %: debits must equal credits in every currency, with both sides present', p_seq USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF rev_key IS NOT NULL THEN
    -- A reversal is the exact mirror: same accounts, same amounts, opposite sides.
    SELECT (SELECT array_agg(ROW(account_id, CASE side WHEN 'debit' THEN 'credit' ELSE 'debit' END, amount_minor, currency)::text ORDER BY account_id, side, amount_minor)
              FROM ledger_entries WHERE journal_seq = orig.seq)
         = (SELECT array_agg(ROW(account_id, side, amount_minor, currency)::text ORDER BY account_id, side, amount_minor)
              FROM ledger_entries WHERE journal_seq = p_seq)
      INTO mirror_ok;
    IF mirror_ok IS NOT TRUE THEN RAISE EXCEPTION 'a reversal must mirror the original journal exactly' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  END IF;
END $$;

-- Natural-sign balances: debit-normal accounts (asset, expense) count debits positive, the rest credits positive.
CREATE VIEW account_balances AS
SELECT a.id AS account_id, a.code, a.name, a.type, a.currency,
       COALESCE(sum(e.amount_minor) FILTER (WHERE e.side = 'debit'), 0)::bigint AS debits,
       COALESCE(sum(e.amount_minor) FILTER (WHERE e.side = 'credit'), 0)::bigint AS credits,
       (CASE WHEN a.type IN ('asset', 'expense') THEN 1 ELSE -1 END
        * (COALESCE(sum(e.amount_minor) FILTER (WHERE e.side = 'debit'), 0) - COALESCE(sum(e.amount_minor) FILTER (WHERE e.side = 'credit'), 0)))::bigint AS balance
  FROM ledger_accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id
 GROUP BY a.id;

REVOKE ALL ON ledger_accounts, journals, ledger_entries, account_balances FROM PUBLIC;
REVOKE ALL ON FUNCTION post_journal(bigint, text, text, text), ledger_head() FROM PUBLIC;
GRANT SELECT ON ledger_accounts, journals, ledger_entries, account_balances TO co_main_office, co_main_worker, co_main_reporter;
GRANT INSERT ON ledger_accounts TO co_main_office;
GRANT UPDATE (name, active) ON ledger_accounts TO co_main_office;
GRANT EXECUTE ON FUNCTION post_journal(bigint, text, text, text), ledger_head() TO co_main_office, co_main_worker;
