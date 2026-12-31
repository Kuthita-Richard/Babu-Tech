-- What a customer may see of the fleet in order to ask for a car: no plate, no branch, no status. Only bookable cars.
CREATE TABLE fleet_catalogue (
  vehicle_id uuid PRIMARY KEY,
  make text NOT NULL,
  model text NOT NULL,
  year integer NOT NULL,
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor > 0),
  currency text NOT NULL
);
GRANT SELECT ON fleet_catalogue TO co_front_customer;
GRANT SELECT, INSERT, UPDATE, DELETE ON fleet_catalogue TO co_front_worker;
