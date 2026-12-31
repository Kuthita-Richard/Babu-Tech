-- A customer's own earlier hold must not stop them trying again, for the same car and overlapping dates.
CREATE OR REPLACE FUNCTION place_hold(p_vehicle uuid, p_account uuid, p_from timestamptz, p_to timestamptz, p_ttl_s integer DEFAULT 900)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r tstzrange; hold_id uuid;
BEGIN
  IF p_account IS DISTINCT FROM app_account_id() THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_to <= p_from THEN RAISE EXCEPTION 'the end must be after the start' USING ERRCODE = 'check_violation'; END IF;
  IF p_ttl_s < 60 OR p_ttl_s > 3600 THEN RAISE EXCEPTION 'hold time must be 1 to 60 minutes' USING ERRCODE = 'check_violation'; END IF;
  r := tstzrange(p_from, p_to, '[)');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_vehicle::text, 1));
  DELETE FROM holds WHERE vehicle_id = p_vehicle AND (expires_at <= now() OR (account_id = p_account AND during && r));
  IF EXISTS (SELECT 1 FROM vehicle_blocks WHERE vehicle_id = p_vehicle AND during && r) THEN
    RAISE EXCEPTION 'the vehicle is not available for that period' USING ERRCODE = 'exclusion_violation';
  END IF;
  INSERT INTO holds (vehicle_id, account_id, during, expires_at) VALUES (p_vehicle, p_account, r, now() + make_interval(secs => p_ttl_s)) RETURNING id INTO hold_id;
  RETURN hold_id;
END $$;
