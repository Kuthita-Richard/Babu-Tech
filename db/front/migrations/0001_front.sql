-- The Front database: what the public side may touch. Customer accounts and sign-in, drafts and committed submissions,
-- consent, raw payment callbacks, the customer's read-only view of Main, and temporary vehicle holds.
-- It holds no staff data and has no path to Main: a committed submission is PULLED by the importer from the back-office side.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---- helpers ----------------------------------------------------------------------------------------------------------
-- The customer API sets app.account_id for each transaction. No setting, or a malformed one, means "nobody": every policy fails closed.
CREATE FUNCTION app_account_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN current_setting('app.account_id', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               THEN current_setting('app.account_id', true)::uuid END $$;
CREATE FUNCTION app_actor() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT left(coalesce(nullif(current_setting('app.actor', true), ''), 'system'), 100) $$;
-- Direct membership only. pg_has_role() answers "yes" for every superuser, which would make an owner look like a customer.
CREATE FUNCTION in_group(p_group text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT current_user = p_group OR EXISTS (
     SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member
      WHERE g.rolname = p_group AND u.rolname = current_user) $$;
CREATE FUNCTION is_customer_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT in_group('co_front_customer') $$;
CREATE FUNCTION is_worker_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT in_group('co_front_worker') $$;

-- ---- accounts, one-time codes, sessions ----------------------------------------------------------------------------------
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text CHECK (email IS NULL OR (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$' AND length(email) <= 254)),
  phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_signin_at timestamptz,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX accounts_email ON accounts (email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX accounts_phone ON accounts (phone) WHERE phone IS NOT NULL;

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_hash bytea NOT NULL CHECK (octet_length(target_hash) = 32),
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  purpose text NOT NULL CHECK (purpose IN ('signin', 'track')),
  expires_at timestamptz NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX otp_codes_target ON otp_codes (target_hash, created_at DESC);

CREATE FUNCTION otp_forward_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.attempts < OLD.attempts THEN RAISE EXCEPTION 'attempts cannot go down' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
    RAISE EXCEPTION 'a used code cannot be reused' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER otp_codes_forward_only BEFORE UPDATE ON otp_codes FOR EACH ROW EXECUTE FUNCTION otp_forward_only();

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts (id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_agent_hash bytea CHECK (user_agent_hash IS NULL OR octet_length(user_agent_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX sessions_account ON sessions (account_id);
CREATE FUNCTION session_revocation_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'a revoked session cannot be restored' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sessions_revocation_final BEFORE UPDATE ON sessions FOR EACH ROW EXECUTE FUNCTION session_revocation_final();

-- The customer API never reads these three tables directly. It calls these functions, which do exactly one thing each.
CREATE FUNCTION otp_issue(p_target bytea, p_code bytea, p_purpose text, p_ttl_s integer DEFAULT 600, p_cooldown_s integer DEFAULT 60, p_hourly_cap integer DEFAULT 5)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE last_at timestamptz; recent integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(encode(p_target, 'hex'), 0));
  SELECT max(created_at), count(*) FILTER (WHERE created_at > now() - interval '1 hour') INTO last_at, recent
    FROM otp_codes WHERE target_hash = p_target AND created_at > now() - interval '1 hour';
  IF last_at IS NOT NULL AND last_at > now() - make_interval(secs => p_cooldown_s) THEN RETURN false; END IF;
  IF recent >= p_hourly_cap THEN RETURN false; END IF;
  INSERT INTO otp_codes (target_hash, code_hash, purpose, expires_at) VALUES (p_target, p_code, p_purpose, now() + make_interval(secs => p_ttl_s));
  RETURN true;
END $$;

-- Verify a code and sign in, in one step. Returns the account id, or NULL for EVERY kind of failure.
-- A wrong guess is counted and kept (the function returns normally, so the count commits). Only the newest code counts.
CREATE FUNCTION sign_in(p_target bytea, p_code bytea, p_email text, p_phone text, p_token bytea, p_ua bytea,
                        p_max_attempts integer DEFAULT 5, p_session_ttl_s integer DEFAULT 604800)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE o otp_codes%ROWTYPE; acct accounts%ROWTYPE;
BEGIN
  IF (p_email IS NULL) = (p_phone IS NULL) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(encode(p_target, 'hex'), 0));
  SELECT * INTO o FROM otp_codes WHERE target_hash = p_target AND purpose = 'signin' ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND OR o.consumed_at IS NOT NULL OR o.expires_at <= now() OR o.attempts >= p_max_attempts THEN RETURN NULL; END IF;
  UPDATE otp_codes SET attempts = attempts + 1 WHERE id = o.id;
  IF o.code_hash <> p_code THEN RETURN NULL; END IF;
  UPDATE otp_codes SET consumed_at = now() WHERE id = o.id;

  IF p_email IS NOT NULL THEN
    INSERT INTO accounts (email) VALUES (p_email) ON CONFLICT (email) WHERE email IS NOT NULL DO NOTHING;
    SELECT * INTO acct FROM accounts WHERE email = p_email;
  ELSE
    INSERT INTO accounts (phone) VALUES (p_phone) ON CONFLICT (phone) WHERE phone IS NOT NULL DO NOTHING;
    SELECT * INTO acct FROM accounts WHERE phone = p_phone;
  END IF;
  IF acct.status <> 'active' THEN RETURN NULL; END IF;
  UPDATE accounts SET last_signin_at = now() WHERE id = acct.id;
  INSERT INTO sessions (account_id, token_hash, user_agent_hash, expires_at) VALUES (acct.id, p_token, p_ua, now() + make_interval(secs => p_session_ttl_s));
  RETURN acct.id;
END $$;

CREATE FUNCTION session_account(p_token bytea, p_idle_s integer DEFAULT 86400)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
  SELECT x.* INTO s FROM sessions x JOIN accounts a ON a.id = x.account_id
   WHERE x.token_hash = p_token AND x.revoked_at IS NULL AND x.expires_at > now()
     AND x.last_seen_at > now() - make_interval(secs => p_idle_s) AND a.status = 'active';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF s.last_seen_at < now() - interval '60 seconds' THEN UPDATE sessions SET last_seen_at = now() WHERE id = s.id; END IF;
  RETURN s.account_id;
END $$;

CREATE FUNCTION session_end(p_token bytea) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE sessions SET revoked_at = now() WHERE token_hash = p_token AND revoked_at IS NULL $$;

-- The signed-in customer's own account details, and nothing else of anyone else's.
CREATE VIEW my_account WITH (security_barrier = true) AS
  SELECT id, email, phone, status, created_at FROM accounts WHERE id = app_account_id();

-- ---- profile and consent ----------------------------------------------------------------------------------------------
CREATE TABLE customers_front (
  account_id uuid PRIMARY KEY REFERENCES accounts (id),
  full_name text CHECK (full_name IS NULL OR length(full_name) BETWEEN 1 AND 200),
  verification_level text NOT NULL DEFAULT 'none' CHECK (verification_level IN ('none', 'contact_verified', 'id_submitted')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts (id),
  purpose text NOT NULL CHECK (purpose ~ '^[a-z_]{3,60}$'),
  notice_version text NOT NULL CHECK (length(notice_version) BETWEEN 1 AND 40),
  channel text NOT NULL CHECK (channel IN ('web', 'app', 'staff', 'paper')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at)
);
CREATE INDEX consents_account ON consents (account_id, purpose);
-- A consent record is evidence: it can be withdrawn once, never edited or removed.
CREATE FUNCTION consents_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'consent records are never deleted' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF NEW.account_id <> OLD.account_id OR NEW.purpose <> OLD.purpose OR NEW.notice_version <> OLD.notice_version
     OR NEW.channel <> OLD.channel OR NEW.granted_at <> OLD.granted_at OR OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a consent record can only be withdrawn, once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consents_rules BEFORE UPDATE OR DELETE ON consents FOR EACH ROW EXECUTE FUNCTION consents_rules();

-- ---- submissions: the state machine is a table ------------------------------------------------------------------------
CREATE TABLE submission_transitions (
  from_state text NOT NULL,
  to_state text NOT NULL,
  by_customer boolean NOT NULL,
  by_worker boolean NOT NULL,
  PRIMARY KEY (from_state, to_state)
);
INSERT INTO submission_transitions VALUES
  ('draft', 'submitted', true, false),
  ('submitted', 'verified', true, false),
  ('verified', 'committed', true, false),
  ('submitted', 'committed', true, false),
  ('draft', 'committed', true, false),
  ('committed', 'imported', false, true),
  ('draft', 'withdrawn', true, false),
  ('submitted', 'withdrawn', true, false),
  ('verified', 'withdrawn', true, false),
  ('draft', 'expired', false, true),
  ('submitted', 'expired', false, true),
  ('verified', 'expired', false, true);

CREATE TABLE submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts (id),
  line text NOT NULL CHECK (line IN ('loan', 'rental', 'service')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'submitted', 'verified', 'committed', 'imported', 'withdrawn', 'expired')),
  schema_version integer NOT NULL CHECK (schema_version >= 1),
  draft_payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(draft_payload) = 'object' AND pg_column_size(draft_payload) <= 262144),
  -- Set at commitment: the exact text that was hashed, its SHA-256, and when. The database recomputes the hash.
  payload_canonical text,
  payload_hash text CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  committed_at timestamptz,
  imported_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, account_id),
  CHECK ((state IN ('committed', 'imported')) = (payload_hash IS NOT NULL AND payload_canonical IS NOT NULL AND committed_at IS NOT NULL)
         OR state IN ('withdrawn', 'expired'))
);
CREATE INDEX submissions_account ON submissions (account_id, created_at DESC);
CREATE INDEX submissions_to_import ON submissions (committed_at) WHERE state = 'committed';

CREATE TABLE submission_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id uuid NOT NULL,
  account_id uuid NOT NULL,
  event text NOT NULL CHECK (length(event) BETWEEN 1 AND 100),
  actor text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (submission_id, account_id) REFERENCES submissions (id, account_id)
);
CREATE INDEX submission_events_sub ON submission_events (submission_id, id);

-- The timeline is written only by the submission trigger. This function refuses to run any other way, so nobody can forge an event.
CREATE FUNCTION log_submission_event(p_submission uuid, p_account uuid, p_event text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_trigger_depth() < 1 THEN RAISE EXCEPTION 'events are written by the submission trigger only' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO submission_events (submission_id, account_id, event, actor) VALUES (p_submission, p_account, p_event, app_actor());
END $$;

CREATE FUNCTION submissions_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean; hash text;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'submissions are never deleted' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN RAISE EXCEPTION 'a submission starts as a draft' USING ERRCODE = 'integrity_constraint_violation'; END IF;
    RETURN NEW;
  END IF;

  -- Who, what line, and which version never change.
  IF NEW.id <> OLD.id OR NEW.account_id <> OLD.account_id OR NEW.line <> OLD.line OR NEW.schema_version <> OLD.schema_version THEN
    RAISE EXCEPTION 'owner, line and schema version of a submission never change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Once committed, the content is locked for good. Later changes are change requests in Main.
  IF OLD.state IN ('committed', 'imported') AND (NEW.draft_payload IS DISTINCT FROM OLD.draft_payload
     OR NEW.payload_canonical IS DISTINCT FROM OLD.payload_canonical OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash
     OR NEW.committed_at IS DISTINCT FROM OLD.committed_at) THEN
    RAISE EXCEPTION 'a committed submission is locked' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.state IN ('draft') = false AND NEW.draft_payload IS DISTINCT FROM OLD.draft_payload AND OLD.state NOT IN ('submitted', 'verified') THEN
    RAISE EXCEPTION 'this submission can no longer be edited' USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.state <> OLD.state THEN
    SELECT CASE WHEN is_customer_role() THEN t.by_customer WHEN is_worker_role() THEN t.by_worker ELSE true END INTO ok
      FROM submission_transitions t WHERE t.from_state = OLD.state AND t.to_state = NEW.state;
    IF ok IS NOT TRUE THEN
      RAISE EXCEPTION 'a submission cannot go from % to % (by this role)', OLD.state, NEW.state USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.state = 'committed' THEN
      IF NEW.payload_canonical IS NULL THEN RAISE EXCEPTION 'committing needs the canonical payload' USING ERRCODE = 'integrity_constraint_violation'; END IF;
      hash := encode(sha256(convert_to(NEW.payload_canonical, 'UTF8')), 'hex');
      IF NEW.payload_hash IS DISTINCT FROM hash THEN RAISE EXCEPTION 'payload hash does not match the payload' USING ERRCODE = 'integrity_constraint_violation'; END IF;
      IF NEW.payload_canonical::jsonb IS DISTINCT FROM NEW.draft_payload THEN RAISE EXCEPTION 'the committed text is not the draft' USING ERRCODE = 'integrity_constraint_violation'; END IF;
      NEW.committed_at := now();
    END IF;
    IF NEW.state = 'imported' THEN NEW.imported_at := now(); END IF;
    PERFORM log_submission_event(NEW.id, NEW.account_id, 'state:' || NEW.state);
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER submissions_rules BEFORE INSERT OR UPDATE OR DELETE ON submissions FOR EACH ROW EXECUTE FUNCTION submissions_rules();

-- The first timeline entry is written after the row exists, so the timeline can point at it.
CREATE FUNCTION submissions_created() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM log_submission_event(NEW.id, NEW.account_id, 'created'); RETURN NULL; END $$;
CREATE TRIGGER submissions_created AFTER INSERT ON submissions FOR EACH ROW EXECUTE FUNCTION submissions_created();

CREATE FUNCTION events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'the timeline is append-only' USING ERRCODE = 'integrity_constraint_violation'; END $$;
CREATE TRIGGER submission_events_frozen BEFORE UPDATE OR DELETE ON submission_events FOR EACH ROW EXECUTE FUNCTION events_append_only();

-- Old unfinished drafts expire. Done by a function so the worker never needs to read anyone's draft.
CREATE FUNCTION expire_stale(p_older_than interval) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer;
BEGIN
  IF p_older_than < interval '1 day' THEN RAISE EXCEPTION 'drafts cannot expire in under a day' USING ERRCODE = 'check_violation'; END IF;
  UPDATE submissions SET state = 'expired' WHERE state IN ('draft', 'submitted', 'verified') AND updated_at < now() - p_older_than;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---- documents (quarantined uploads) ------------------------------------------------------------------------------------
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL,
  account_id uuid NOT NULL,
  storage_path text NOT NULL CHECK (length(storage_path) BETWEEN 1 AND 300 AND storage_path ~ '^[A-Za-z0-9/_.-]+$' AND storage_path !~ '\.\.'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime text NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 15728640),
  scan_status text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (submission_id, account_id) REFERENCES submissions (id, account_id)
);
CREATE INDEX documents_submission ON documents (submission_id);
CREATE FUNCTION documents_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'documents are never deleted here' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF NEW.id <> OLD.id OR NEW.submission_id <> OLD.submission_id OR NEW.account_id <> OLD.account_id OR NEW.storage_path <> OLD.storage_path
     OR NEW.sha256 <> OLD.sha256 OR NEW.mime <> OLD.mime OR NEW.size_bytes <> OLD.size_bytes THEN
    RAISE EXCEPTION 'only the scan result of a document can change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.scan_status <> 'pending' AND NEW.scan_status <> OLD.scan_status THEN
    RAISE EXCEPTION 'a scan result is final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documents_rules BEFORE UPDATE OR DELETE ON documents FOR EACH ROW EXECUTE FUNCTION documents_rules();

-- ---- raw payment callbacks ---------------------------------------------------------------------------------------------
CREATE TABLE payment_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider ~ '^[a-z_]{2,30}$'),
  -- The provider's own id for this event. The same callback arriving twice is stored once.
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 200),
  raw_payload text NOT NULL CHECK (length(raw_payload) BETWEEN 2 AND 65536),
  received_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'verified', 'rejected', 'processed')),
  UNIQUE (provider, external_id)
);
CREATE FUNCTION payment_inbox_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment callbacks are never deleted' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF NEW.provider <> OLD.provider OR NEW.external_id <> OLD.external_id OR NEW.raw_payload <> OLD.raw_payload OR NEW.received_at <> OLD.received_at THEN
    RAISE EXCEPTION 'a received callback is evidence and cannot be edited' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('rejected', 'processed') AND NEW.status <> OLD.status THEN RAISE EXCEPTION 'a finished callback stays finished' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_inbox_rules BEFORE UPDATE OR DELETE ON payment_inbox FOR EACH ROW EXECUTE FUNCTION payment_inbox_rules();

-- ---- the customer's read-only view of Main (written only by the projector) --------------------------------------------
CREATE TABLE portal_view (
  account_id uuid NOT NULL REFERENCES accounts (id),
  object_type text NOT NULL CHECK (object_type ~ '^[a-z_]{2,40}$'),
  object_id text NOT NULL CHECK (length(object_id) BETWEEN 1 AND 100),
  status text NOT NULL CHECK (length(status) BETWEEN 1 AND 60),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object' AND pg_column_size(summary) <= 16384),
  as_of timestamptz NOT NULL,
  PRIMARY KEY (account_id, object_type, object_id)
);
-- An older update never overwrites a newer one (updates can arrive out of order).
CREATE FUNCTION portal_view_newest_wins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.as_of < OLD.as_of THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_view_newest_wins BEFORE UPDATE ON portal_view FOR EACH ROW EXECUTE FUNCTION portal_view_newest_wins();

-- ---- vehicle availability and holds ----------------------------------------------------------------------------------
CREATE TABLE vehicle_blocks (
  vehicle_id uuid NOT NULL,
  during tstzrange NOT NULL CHECK (NOT isempty(during) AND NOT lower_inf(during) AND NOT upper_inf(during)),
  reason text NOT NULL DEFAULT 'rented' CHECK (reason IN ('rented', 'maintenance', 'reserved')),
  source_ref text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 100),
  PRIMARY KEY (vehicle_id, source_ref)
);
CREATE INDEX vehicle_blocks_range ON vehicle_blocks USING gist (vehicle_id, during);

CREATE TABLE holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts (id),
  during tstzrange NOT NULL CHECK (NOT isempty(during) AND NOT lower_inf(during) AND NOT upper_inf(during)),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Two live holds on the same vehicle can never overlap: the database refuses, however the rows arrive.
  EXCLUDE USING gist (vehicle_id WITH =, during WITH &&)
);
CREATE INDEX holds_expiry ON holds (expires_at);

-- The only way a customer places a hold. Expired holds are cleared first; blocked periods and live holds both refuse.
CREATE FUNCTION place_hold(p_vehicle uuid, p_account uuid, p_from timestamptz, p_to timestamptz, p_ttl_s integer DEFAULT 900)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r tstzrange; hold_id uuid;
BEGIN
  IF p_account IS DISTINCT FROM app_account_id() THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_to <= p_from THEN RAISE EXCEPTION 'the end must be after the start' USING ERRCODE = 'check_violation'; END IF;
  IF p_ttl_s < 60 OR p_ttl_s > 3600 THEN RAISE EXCEPTION 'hold time must be 1 to 60 minutes' USING ERRCODE = 'check_violation'; END IF;
  r := tstzrange(p_from, p_to, '[)');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_vehicle::text, 1));
  DELETE FROM holds WHERE vehicle_id = p_vehicle AND expires_at <= now();
  IF EXISTS (SELECT 1 FROM vehicle_blocks WHERE vehicle_id = p_vehicle AND during && r) THEN
    RAISE EXCEPTION 'the vehicle is not available for that period' USING ERRCODE = 'exclusion_violation';
  END IF;
  INSERT INTO holds (vehicle_id, account_id, during, expires_at) VALUES (p_vehicle, p_account, r, now() + make_interval(secs => p_ttl_s)) RETURNING id INTO hold_id;
  RETURN hold_id;
END $$;

-- ---- row-level security: a customer sees only their own rows; the worker sees only what it needs -----------------------
ALTER TABLE customers_front ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE submission_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_view ENABLE ROW LEVEL SECURITY;
ALTER TABLE holds ENABLE ROW LEVEL SECURITY;

CREATE POLICY own ON customers_front FOR ALL TO co_front_customer USING (account_id = app_account_id()) WITH CHECK (account_id = app_account_id());
CREATE POLICY own ON consents FOR ALL TO co_front_customer USING (account_id = app_account_id()) WITH CHECK (account_id = app_account_id());
CREATE POLICY own ON submissions FOR ALL TO co_front_customer USING (account_id = app_account_id()) WITH CHECK (account_id = app_account_id());
CREATE POLICY own ON submission_events FOR SELECT TO co_front_customer USING (account_id = app_account_id());
CREATE POLICY own ON documents FOR ALL TO co_front_customer USING (account_id = app_account_id()) WITH CHECK (account_id = app_account_id());
CREATE POLICY own ON portal_view FOR SELECT TO co_front_customer USING (account_id = app_account_id());
CREATE POLICY own ON holds FOR SELECT TO co_front_customer USING (account_id = app_account_id());

CREATE POLICY pulled ON submissions FOR SELECT TO co_front_worker USING (state IN ('committed', 'imported'));
CREATE POLICY mark_imported ON submissions FOR UPDATE TO co_front_worker USING (state = 'committed') WITH CHECK (state IN ('committed', 'imported'));
CREATE POLICY timeline ON submission_events FOR SELECT TO co_front_worker USING (true);
CREATE POLICY for_import ON documents FOR SELECT TO co_front_worker USING (true);
CREATE POLICY scan ON documents FOR UPDATE TO co_front_worker USING (true) WITH CHECK (true);
CREATE POLICY project ON portal_view FOR ALL TO co_front_worker USING (true) WITH CHECK (true);
CREATE POLICY clear_expired ON holds FOR ALL TO co_front_worker USING (true) WITH CHECK (true);

-- ---- privileges ---------------------------------------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

-- The customer API: own rows through row-level security, and the sign-in and hold functions. No direct access to accounts, codes or sessions.
GRANT SELECT ON my_account TO co_front_customer;
GRANT SELECT, INSERT ON customers_front, consents TO co_front_customer;
GRANT UPDATE (full_name, verification_level, updated_at) ON customers_front TO co_front_customer;
GRANT UPDATE (withdrawn_at) ON consents TO co_front_customer;
GRANT SELECT, INSERT ON submissions TO co_front_customer;
GRANT SELECT ON documents TO co_front_customer;
-- A customer cannot choose the scan result of their own upload: only the scanner sets it.
GRANT INSERT (submission_id, account_id, storage_path, sha256, mime, size_bytes) ON documents TO co_front_customer;
GRANT UPDATE (draft_payload, state, payload_canonical, payload_hash) ON submissions TO co_front_customer;
GRANT SELECT ON submission_events, portal_view, holds, vehicle_blocks, submission_transitions TO co_front_customer;
GRANT INSERT ON payment_inbox TO co_front_customer;
GRANT EXECUTE ON FUNCTION log_submission_event(uuid, uuid, text), app_account_id(), app_actor(), in_group(text), is_customer_role(), is_worker_role(), otp_issue(bytea, bytea, text, integer, integer, integer),
  sign_in(bytea, bytea, text, text, bytea, bytea, integer, integer), session_account(bytea, integer), session_end(bytea),
  place_hold(uuid, uuid, timestamptz, timestamptz, integer) TO co_front_customer;

-- The worker (importer, projector, scanner, expiry): reads what is committed, marks it imported, projects the customer's view.
GRANT SELECT ON submissions, submission_events, documents, payment_inbox, holds, vehicle_blocks, submission_transitions TO co_front_worker;
GRANT UPDATE (state) ON submissions TO co_front_worker;
GRANT UPDATE (scan_status) ON documents TO co_front_worker;
GRANT UPDATE (status, verified_at) ON payment_inbox TO co_front_worker;
GRANT SELECT, INSERT, UPDATE ON portal_view TO co_front_worker;
GRANT INSERT, UPDATE, DELETE ON vehicle_blocks TO co_front_worker;
GRANT DELETE ON holds TO co_front_worker;
GRANT EXECUTE ON FUNCTION log_submission_event(uuid, uuid, text), app_account_id(), app_actor(), in_group(text), is_customer_role(), is_worker_role(), expire_stale(interval) TO co_front_worker;
