-- Three rules that only the database can hold, because requests race each other. Found by the office API tests.

-- One number plate is one vehicle, however it was typed. Two rows for one car would let it be booked twice.
CREATE UNIQUE INDEX vehicles_plate_once ON vehicles (upper(replace(registration, ' ', '')));

-- One car is out with one person. The period exclusion does not cover this: a late return and the next booking do not overlap.
CREATE UNIQUE INDEX rentals_one_out_per_vehicle ON rentals (vehicle_id) WHERE status = 'active';

-- A car that is in maintenance or retired is neither promised nor handed out. The row lock makes a simultaneous retirement wait.
CREATE FUNCTION rental_vehicle_must_be_available() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  current_status text;
BEGIN
  SELECT status INTO current_status FROM vehicles WHERE id = NEW.vehicle_id FOR SHARE;
  IF current_status IS DISTINCT FROM 'available' THEN
    RAISE EXCEPTION 'the vehicle is not available' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rental_vehicle_must_be_available() FROM PUBLIC;

CREATE TRIGGER rentals_vehicle_available BEFORE UPDATE OF status ON rentals
  FOR EACH ROW WHEN (NEW.status IN ('confirmed', 'active') AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION rental_vehicle_must_be_available();
