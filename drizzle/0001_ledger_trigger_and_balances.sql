-- The ledger is append-only: a database fact, not a promise. A correction is a new line.
CREATE FUNCTION forbid_ledger_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only';
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_change();
--> statement-breakpoint
-- sum(bigint) is numeric; cast back to bigint so the driver returns a number.
CREATE VIEW policy_balances AS
  SELECT policy_id, sum(amount_cents)::bigint AS balance_cents
  FROM ledger_entries
  GROUP BY policy_id;
