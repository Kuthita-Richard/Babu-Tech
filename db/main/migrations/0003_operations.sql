-- The Main database, part 3: customers, vehicles, rentals, and the importer's idempotent record of what it took in.

CREATE EXTENSION IF NOT EXISTS btree_gist; -- lets one exclusion constraint compare a uuid and a time range together

CREATE TABLE parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'organisation')),
  full_name text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 200),
  phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text CHECK (email IS NULL OR (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE UNIQUE INDEX parties_phone ON parties (phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX parties_email ON parties (email) WHERE email IS NOT NULL;

-- Which Front account is which party. The account lives in another database, so there is no foreign key across.
CREATE TABLE customer_links (
  front_account_id uuid PRIMARY KEY,
  party_id uuid NOT NULL UNIQUE REFERENCES parties (id),
  method text NOT NULL CHECK (method IN ('created', 'matched_verified_contact')),
  linked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration text NOT NULL UNIQUE CHECK (registration ~ '^[A-Z0-9 ]{4,12}$'),
  make text NOT NULL CHECK (length(make) BETWEEN 1 AND 60),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 60),
  year integer NOT NULL CHECK (year BETWEEN 1990 AND 2100),
  branch_id text NOT NULL CHECK (length(branch_id) BETWEEN 1 AND 60),
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor > 0),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'maintenance', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---- rentals: the state machine is a table --------------------------------------------------------------------------------
CREATE TABLE rental_transitions (
  from_state text NOT NULL,
  to_state text NOT NULL,
  -- The policy action a person needs for this move. The API asks the permission engine; the database only knows the move is legal.
  action text NOT NULL,
  PRIMARY KEY (from_state, to_state)
);
INSERT INTO rental_transitions VALUES
  ('requested', 'confirmed', 'car_hire.update_team'),
  ('requested', 'rejected', 'car_hire.update_team'),
  ('requested', 'cancelled', 'car_hire.update_team'),
  ('confirmed', 'active', 'car_hire.update_team'),
  ('confirmed', 'cancelled', 'car_hire.update_team'),
  ('active', 'returned', 'car_hire.update_team');

CREATE TABLE rentals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid NOT NULL REFERENCES parties (id),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id),
  during tstzrange NOT NULL CHECK (NOT isempty(during) AND NOT lower_inf(during) AND NOT upper_inf(during)),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'active', 'returned', 'cancelled', 'rejected')),
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  deposit_minor bigint CHECK (deposit_minor IS NULL OR deposit_minor >= 0),
  driver_name text NOT NULL,
  driver_licence text NOT NULL,
  pickup text NOT NULL,
  notes text,
  source_submission_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Two confirmed or active rentals of one vehicle can never overlap: refused by the database, however the row arrives.
  EXCLUDE USING gist (vehicle_id WITH =, during WITH &&) WHERE (status IN ('confirmed', 'active'))
);
CREATE INDEX rentals_party ON rentals (party_id);
CREATE INDEX rentals_status ON rentals (status, created_at);

CREATE TABLE rental_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rental_id uuid NOT NULL REFERENCES rentals (id),
  event text NOT NULL,
  actor text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rental_events_rental ON rental_events (rental_id, id);

-- Work for the projector: things the customer's view and the availability blocks must reflect. Written by the rental trigger only.
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL CHECK (topic ~ '^[a-z_.]{3,60}$'),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX outbox_pending ON outbox (id) WHERE processed_at IS NULL;

CREATE FUNCTION app_actor() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT left(coalesce(nullif(current_setting('app.actor', true), ''), 'system'), 100) $$;

CREATE FUNCTION rental_write_side_effects(p_rental uuid, p_event text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r rentals%ROWTYPE; link customer_links%ROWTYPE;
BEGIN
  IF pg_trigger_depth() < 1 THEN RAISE EXCEPTION 'written by the rental trigger only' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM rentals WHERE id = p_rental;
  INSERT INTO rental_events (rental_id, event, actor) VALUES (p_rental, p_event, app_actor());
  SELECT * INTO link FROM customer_links WHERE party_id = r.party_id;
  INSERT INTO outbox (topic, payload) VALUES ('rental.changed', jsonb_build_object(
    'rentalId', r.id, 'status', r.status, 'vehicleId', r.vehicle_id,
    'accountId', link.front_account_id,
    'from', lower(r.during), 'to', upper(r.during), 'at', now()));
END $$;

CREATE FUNCTION rentals_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'rentals are never deleted: cancel them' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'requested' THEN RAISE EXCEPTION 'a rental starts as a request' USING ERRCODE = 'integrity_constraint_violation'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.party_id <> OLD.party_id OR NEW.vehicle_id <> OLD.vehicle_id OR NEW.source_submission_id <> OLD.source_submission_id
     OR NEW.daily_rate_minor <> OLD.daily_rate_minor OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'who, which vehicle, the rate and the source of a rental never change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'requested' AND (NEW.during IS DISTINCT FROM OLD.during) THEN
    RAISE EXCEPTION 'the period can only change while the rental is still a request' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    SELECT true INTO ok FROM rental_transitions t WHERE t.from_state = OLD.status AND t.to_state = NEW.status;
    IF ok IS NOT TRUE THEN RAISE EXCEPTION 'a rental cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation'; END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER rentals_rules BEFORE INSERT OR UPDATE OR DELETE ON rentals FOR EACH ROW EXECUTE FUNCTION rentals_rules();

CREATE FUNCTION rentals_after() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN PERFORM rental_write_side_effects(NEW.id, 'requested');
  ELSIF NEW.status <> OLD.status THEN PERFORM rental_write_side_effects(NEW.id, 'status:' || NEW.status);
  ELSIF NEW.deposit_minor IS DISTINCT FROM OLD.deposit_minor OR NEW.during IS DISTINCT FROM OLD.during THEN PERFORM rental_write_side_effects(NEW.id, 'edited');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER rentals_after AFTER INSERT OR UPDATE ON rentals FOR EACH ROW EXECUTE FUNCTION rentals_after();

CREATE FUNCTION frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% on % is not allowed: this record is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation'; END $$;
CREATE TRIGGER rental_events_frozen BEFORE UPDATE OR DELETE ON rental_events FOR EACH ROW EXECUTE FUNCTION frozen();

CREATE FUNCTION outbox_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'outbox rows are kept' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF NEW.topic <> OLD.topic OR NEW.payload <> OLD.payload OR NEW.created_at <> OLD.created_at OR (OLD.processed_at IS NOT NULL AND NEW.processed_at IS DISTINCT FROM OLD.processed_at) THEN
    RAISE EXCEPTION 'an outbox row can only be marked processed, once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_rules BEFORE UPDATE OR DELETE ON outbox FOR EACH ROW EXECUTE FUNCTION outbox_rules();

-- ---- the importer's record: what was taken in, from where, and what became of it ---------------------------------------------
CREATE TABLE import_records (
  submission_id uuid PRIMARY KEY,
  front_account_id uuid NOT NULL,
  line text NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  result text NOT NULL CHECK (result IN ('created', 'rejected')),
  rental_id uuid REFERENCES rentals (id),
  reject_reason text,
  imported_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((result = 'created' AND rental_id IS NOT NULL AND reject_reason IS NULL) OR (result = 'rejected' AND rental_id IS NULL AND reject_reason IS NOT NULL))
);
CREATE TRIGGER import_records_frozen BEFORE UPDATE OR DELETE ON import_records FOR EACH ROW EXECUTE FUNCTION frozen();

/**
 * Takes one committed rental submission into Main, exactly once. Safe to call again for the same submission: it returns the first
 * result. The hash is recomputed here from the canonical text, so a payload that changed anywhere on the way is refused, not trusted.
 * A submission that cannot become a rental (unknown vehicle, retired vehicle) is recorded as rejected, never silently dropped.
 */
CREATE FUNCTION import_rental(p_submission uuid, p_account uuid, p_hash text, p_canonical text, p_email text, p_phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  doc jsonb; prior import_records%ROWTYPE; veh vehicles%ROWTYPE; pid uuid; rid uuid; reason text; rng tstzrange; how text; t_from timestamptz; t_to timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('import:' || p_submission::text, 0));
  SELECT * INTO prior FROM import_records WHERE submission_id = p_submission;
  IF FOUND THEN RETURN prior.rental_id; END IF;

  IF encode(sha256(convert_to(p_canonical, 'UTF8')), 'hex') <> p_hash THEN
    RAISE EXCEPTION 'submission % does not match its hash: refused', p_submission USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  doc := p_canonical::jsonb;

  -- Times must be exact ISO text. PostgreSQL would otherwise accept words such as 'tomorrow', 'now', 'epoch' or 'infinity'.
  IF (doc ->> 'from') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
     OR (doc ->> 'to') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
     OR (doc ->> 'vehicleId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    reason := 'the request could not be read';
  ELSE
    BEGIN
      SELECT * INTO veh FROM vehicles WHERE id = (doc ->> 'vehicleId')::uuid;
      t_from := (doc ->> 'from')::timestamptz;
      t_to := (doc ->> 'to')::timestamptz;
      IF t_to > t_from THEN rng := tstzrange(t_from, t_to, '[)'); END IF;
    EXCEPTION WHEN others THEN
      reason := 'the request could not be read';
    END;
  END IF;
  IF reason IS NULL AND veh.id IS NULL THEN reason := 'no such vehicle'; END IF;
  IF reason IS NULL AND veh.status <> 'available' THEN reason := 'vehicle is not available for hire'; END IF;
  IF reason IS NULL AND (rng IS NULL OR isempty(rng) OR lower_inf(rng) OR upper_inf(rng)) THEN reason := 'the period is not valid'; END IF;
  IF reason IS NULL AND (doc ->> 'driverName') IS NULL THEN reason := 'driver details are missing'; END IF;

  IF reason IS NOT NULL THEN
    INSERT INTO import_records (submission_id, front_account_id, line, payload_hash, result, reject_reason) VALUES (p_submission, p_account, 'rental', p_hash, 'rejected', reason);
    RETURN NULL;
  END IF;

  SELECT party_id INTO pid FROM customer_links WHERE front_account_id = p_account;
  IF pid IS NULL THEN
    how := 'created';
    SELECT id INTO pid FROM parties WHERE (p_email IS NOT NULL AND email = p_email) OR (p_phone IS NOT NULL AND phone = p_phone) ORDER BY created_at LIMIT 1;
    IF pid IS NOT NULL AND EXISTS (SELECT 1 FROM customer_links WHERE party_id = pid) THEN
      -- The same person already has another account. Merging two accounts is a staff decision, so this is recorded, not guessed.
      INSERT INTO import_records (submission_id, front_account_id, line, payload_hash, result, reject_reason)
      VALUES (p_submission, p_account, 'rental', p_hash, 'rejected', 'this contact already belongs to another account');
      RETURN NULL;
    END IF;
    IF pid IS NOT NULL THEN how := 'matched_verified_contact';
    ELSE INSERT INTO parties (full_name, phone, email) VALUES (doc ->> 'driverName', p_phone, p_email) RETURNING id INTO pid;
    END IF;
    INSERT INTO customer_links (front_account_id, party_id, method) VALUES (p_account, pid, how);
  END IF;

  INSERT INTO rentals (party_id, vehicle_id, during, daily_rate_minor, currency, driver_name, driver_licence, pickup, notes, source_submission_id)
  VALUES (pid, veh.id, rng, veh.daily_rate_minor, veh.currency, doc ->> 'driverName', doc ->> 'driverLicence', doc ->> 'pickup', doc ->> 'notes', p_submission)
  RETURNING id INTO rid;
  INSERT INTO import_records (submission_id, front_account_id, line, payload_hash, result, rental_id) VALUES (p_submission, p_account, 'rental', p_hash, 'created', rid);
  RETURN rid;
END $$;

-- ---- privileges --------------------------------------------------------------------------------------------------------------
REVOKE ALL ON parties, customer_links, vehicles, rentals, rental_events, rental_transitions, outbox, import_records FROM PUBLIC;
REVOKE ALL ON FUNCTION import_rental(uuid, uuid, text, text, text, text), rental_write_side_effects(uuid, text), app_actor() FROM PUBLIC;
GRANT SELECT ON parties, customer_links, vehicles, rentals, rental_events, rental_transitions, import_records, outbox TO co_main_office, co_main_reporter;
GRANT SELECT ON parties, customer_links, vehicles, rentals, rental_transitions, outbox, import_records TO co_main_worker;
GRANT INSERT, UPDATE ON vehicles TO co_main_office;
GRANT INSERT ON parties TO co_main_office;
GRANT UPDATE (full_name, phone, email) ON parties TO co_main_office;
GRANT UPDATE (during, status, deposit_minor, notes) ON rentals TO co_main_office;
GRANT UPDATE (processed_at) ON outbox TO co_main_worker;
GRANT EXECUTE ON FUNCTION import_rental(uuid, uuid, text, text, text, text) TO co_main_worker;
GRANT EXECUTE ON FUNCTION rental_write_side_effects(uuid, text), app_actor() TO co_main_office, co_main_worker;
