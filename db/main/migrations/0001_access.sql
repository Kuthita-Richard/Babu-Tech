-- The Main database, part 1: who works here and what each role may do.
-- These tables hold the DATA of the permission model. The list of actions lives in code (the policy package) because the
-- code is what actually implements them; here an administrator edits roles, levels, grants, limits and who holds what.

CREATE TABLE staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  deactivated_at timestamptz,
  CHECK ((active AND deactivated_at IS NULL) OR (NOT active AND deactivated_at IS NOT NULL))
);
CREATE UNIQUE INDEX staff_email ON staff (email);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{2,40}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_levels (
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  module text NOT NULL CHECK (module ~ '^[a-z][a-z_]{1,30}$'),
  level text NOT NULL CHECK (level IN ('none', 'viewer', 'officer_own', 'officer_team', 'manager', 'admin')),
  PRIMARY KEY (role_id, module)
);
CREATE TABLE role_grants (
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  PRIMARY KEY (role_id, action)
);
CREATE TABLE role_limits (
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  max_minor bigint NOT NULL CHECK (max_minor >= 0),
  PRIMARY KEY (role_id, action)
);
CREATE TABLE role_field_groups (
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  field_group text NOT NULL CHECK (field_group ~ '^[a-z_]+$'),
  PRIMARY KEY (role_id, field_group)
);
CREATE TABLE role_record_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  module text NOT NULL CHECK (module ~ '^[a-z][a-z_]{1,30}$'),
  rule jsonb NOT NULL CHECK (
    (rule ->> 'kind' = 'status_in' AND jsonb_typeof(rule -> 'statuses') = 'array')
    OR (rule ->> 'kind' = 'line_in' AND jsonb_typeof(rule -> 'lines') = 'array')
    OR (rule ->> 'kind' = 'amount_at_most' AND (rule ->> 'maxMinor') ~ '^[0-9]{1,18}$')
  )
);
CREATE INDEX role_record_rules_role ON role_record_rules (role_id);

-- Who holds which role, where and when.
CREATE TABLE staff_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff (id),
  role_id uuid NOT NULL REFERENCES roles (id),
  branch_id text CHECK (branch_id IS NULL OR length(branch_id) BETWEEN 1 AND 60),
  line text CHECK (line IS NULL OR line ~ '^[a-z_]+$'),
  valid_from timestamptz,
  valid_to timestamptz,
  granted_by uuid NOT NULL REFERENCES staff (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to > valid_from)
);
CREATE INDEX staff_roles_staff ON staff_roles (staff_id);

-- Pairs of roles nobody may hold together. Stored with the smaller id first so a pair exists once.
CREATE TABLE sod_conflicts (
  role_a uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  role_b uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  why text NOT NULL CHECK (length(why) BETWEEN 3 AND 500),
  PRIMARY KEY (role_a, role_b),
  CHECK (role_a < role_b)
);

-- Separation of duties is enforced here too, not only in the screen that assigns roles.
CREATE FUNCTION staff_roles_sod_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE clash text;
BEGIN
  SELECT c.why INTO clash
    FROM sod_conflicts c
    JOIN staff_roles other ON other.staff_id = NEW.staff_id AND other.id <> NEW.id
         AND (other.role_id = CASE WHEN c.role_a = NEW.role_id THEN c.role_b ELSE c.role_a END)
   WHERE (c.role_a = NEW.role_id OR c.role_b = NEW.role_id)
     AND (other.valid_to IS NULL OR other.valid_to > now())
     AND (NEW.valid_to IS NULL OR NEW.valid_to > now())
   LIMIT 1;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'separation of duties: %', clash USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_roles_sod BEFORE INSERT OR UPDATE ON staff_roles FOR EACH ROW EXECUTE FUNCTION staff_roles_sod_guard();

-- A person is never granted something by themselves.
ALTER TABLE staff_roles ADD CONSTRAINT no_self_grant CHECK (granted_by <> staff_id);

-- Deactivation stays deactivated until someone reactivates deliberately: stamp the time automatically.
CREATE FUNCTION staff_deactivation_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.active = false AND OLD.active = true THEN NEW.deactivated_at := now(); END IF;
  IF NEW.active = true THEN NEW.deactivated_at := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_deactivation BEFORE UPDATE ON staff FOR EACH ROW EXECUTE FUNCTION staff_deactivation_stamp();

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON staff, roles, role_levels, role_grants, role_limits, role_field_groups, role_record_rules, staff_roles, sod_conflicts
  TO co_main_office, co_main_worker, co_main_reporter;
GRANT INSERT, UPDATE ON staff, staff_roles TO co_main_office;
GRANT INSERT, UPDATE, DELETE ON roles, role_levels, role_grants, role_limits, role_field_groups, role_record_rules, sod_conflicts TO co_main_office;
