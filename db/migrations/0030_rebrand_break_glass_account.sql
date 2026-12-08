-- Rebrand (ARTEX -> UMBRA): migration 0029 seeds the break-glass operator
-- account as 'ARTEX'. The product is now UMBRA and auth.go authenticates the
-- break-glass user as 'UMBRA' (const umbraUsername), so the seeded row that
-- approvals and role bindings point to must match the code. Published migration
-- 0029 is frozen (its checksum must not change), so this forward migration
-- converges fresh and existing databases on a single 'UMBRA' row.
--
-- It must be idempotent, because the migration runner re-applies 0029 and 0030
-- together whenever their schema_migrations rows are cleared, and 0029 re-inserts
-- 'ARTEX' whenever no 'artex' row exists (its ON CONFLICT keys on
-- lower(username)='artex', which this migration renames away). So: first drop an
-- 'artex' break-glass row that 0029 re-seeded once a 'umbra' one already exists,
-- then rename the original 'artex' row when no 'umbra' exists yet. Either order
-- of runs leaves exactly one break-glass 'UMBRA' row, password untouched.
DELETE FROM users
WHERE lower(username) = 'artex'
  AND source = 'local'
  AND is_break_glass = TRUE
  AND EXISTS (
      SELECT 1 FROM users u2
      WHERE lower(u2.username) = 'umbra' AND u2.is_break_glass
  );

UPDATE users
SET username = 'UMBRA', display_name = 'UMBRA', updated_at = now()
WHERE lower(username) = 'artex'
  AND source = 'local'
  AND is_break_glass = TRUE
  AND NOT EXISTS (
      SELECT 1 FROM users u2 WHERE lower(u2.username) = 'umbra'
  );
