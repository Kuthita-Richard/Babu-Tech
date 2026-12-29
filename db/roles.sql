-- Group roles that carry privileges. Safe to run again. Services connect as login users that are members of one of
-- these (created at provisioning with a password from the secrets manager), so privileges are never tied to a person
-- or a password. Each database's migrations grant to these names.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY[
    'co_audit_writer',   -- adds audit rows; reads only the current head
    'co_audit_reader',   -- reads the audit log
    'co_audit_verifier', -- reads the audit log, adds signed checkpoints
    'co_main_office',    -- the back office API
    'co_main_worker',    -- importer and posting worker
    'co_main_reporter',  -- read-only reporting
    'co_front_customer', -- the customer API
    'co_front_worker'    -- the Front side of the importer and projector
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END
$$;
