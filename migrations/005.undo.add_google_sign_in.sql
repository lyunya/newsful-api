-- Leaves password nullable: accounts created with Google have none.
DROP INDEX IF EXISTS newsful_users_google_id_uniq;
ALTER TABLE newsful_users DROP COLUMN IF EXISTS google_id;
