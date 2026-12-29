-- Server-side staff sessions. The gateway proves who the person is; this table is the back office's own record of an open session, which
-- gives what a token alone cannot: an idle timeout, instant revocation (sign-out, deactivation) and a "proved themselves recently" time.
-- Only the SHA-256 of the cookie value is stored. All access is through the functions below, using the database clock.

CREATE TABLE staff_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff (id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  -- The identity provider's own id for the person. A session works only alongside a gateway token for the same subject.
  gateway_subject text NOT NULL CHECK (length(gateway_subject) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  -- When the person last proved themselves at the gateway. Money movement and access changes need this to be recent.
  reauth_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX staff_sessions_staff ON staff_sessions (staff_id) WHERE revoked_at IS NULL;

CREATE FUNCTION staff_session_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'sessions are revoked, not deleted' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'a revoked session cannot be restored' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.reauth_at < OLD.reauth_at THEN RAISE EXCEPTION 'proof of identity cannot move backwards' USING ERRCODE = 'integrity_constraint_violation'; END IF;
  IF NEW.staff_id <> OLD.staff_id OR NEW.token_hash <> OLD.token_hash OR NEW.gateway_subject <> OLD.gateway_subject OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'who a session belongs to and when it ends never change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_sessions_rules BEFORE UPDATE OR DELETE ON staff_sessions FOR EACH ROW EXECUTE FUNCTION staff_session_rules();

-- Opens a session for an ACTIVE staff member found by the verified email. NULL when there is no such person.
CREATE FUNCTION staff_open(p_email text, p_subject text, p_token bytea, p_reauth_at timestamptz, p_absolute_s integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE who staff%ROWTYPE;
BEGIN
  SELECT * INTO who FROM staff WHERE email = lower(p_email) AND active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Proof of identity can be as old as the gateway token, never newer than now.
  INSERT INTO staff_sessions (staff_id, token_hash, gateway_subject, expires_at, reauth_at)
  VALUES (who.id, p_token, p_subject, now() + make_interval(secs => p_absolute_s), least(p_reauth_at, now()));
  RETURN who.id;
END $$;

-- The open session for a cookie, or no row. Counts as activity (at most once every 30 seconds).
CREATE FUNCTION staff_session(p_token bytea, p_idle_s integer)
RETURNS TABLE (session_id uuid, staff_id uuid, email text, subject text, reauth_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s staff_sessions%ROWTYPE; who staff%ROWTYPE;
BEGIN
  SELECT * INTO s FROM staff_sessions x WHERE x.token_hash = p_token AND x.revoked_at IS NULL AND x.expires_at > now()
     AND x.last_seen_at > now() - make_interval(secs => p_idle_s);
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO who FROM staff t WHERE t.id = s.staff_id AND t.active;
  IF NOT FOUND THEN RETURN; END IF;
  IF s.last_seen_at < now() - interval '30 seconds' THEN UPDATE staff_sessions SET last_seen_at = now() WHERE id = s.id; END IF;
  RETURN QUERY SELECT s.id, who.id, who.email, s.gateway_subject, s.reauth_at;
END $$;

CREATE FUNCTION staff_mark_reauth(p_session uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ WITH u AS (UPDATE staff_sessions SET reauth_at = least(p_at, now()) WHERE id = p_session AND revoked_at IS NULL AND reauth_at < least(p_at, now()) RETURNING 1) SELECT EXISTS (SELECT 1 FROM u) $$;

CREATE FUNCTION staff_end(p_session uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ UPDATE staff_sessions SET revoked_at = now() WHERE id = p_session AND revoked_at IS NULL $$;

-- For deactivation and role changes: every open session of the person ends now. Returns how many.
CREATE FUNCTION staff_end_all(p_staff uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ WITH u AS (UPDATE staff_sessions SET revoked_at = now() WHERE staff_id = p_staff AND revoked_at IS NULL RETURNING 1) SELECT count(*)::int FROM u $$;

REVOKE ALL ON staff_sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION staff_open(text, text, bytea, timestamptz, integer), staff_session(bytea, integer), staff_mark_reauth(uuid, timestamptz), staff_end(uuid), staff_end_all(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION staff_open(text, text, bytea, timestamptz, integer), staff_session(bytea, integer), staff_mark_reauth(uuid, timestamptz), staff_end(uuid), staff_end_all(uuid) TO co_main_office;
