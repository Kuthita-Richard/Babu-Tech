-- The importer must give the back office a customer's verified contact details, but the worker role may not read the accounts table.
-- This function answers for exactly one account at a time, and only for an account that has a committed submission waiting.
CREATE FUNCTION account_contact(p_account uuid) RETURNS TABLE (email text, phone text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT a.email, a.phone FROM accounts a
    WHERE a.id = p_account AND a.status = 'active'
      AND EXISTS (SELECT 1 FROM submissions s WHERE s.account_id = a.id AND s.state IN ('committed', 'imported')) $$;
REVOKE ALL ON FUNCTION account_contact(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_contact(uuid) TO co_front_worker;
