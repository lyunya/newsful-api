-- Accounts created with Google have no password.
ALTER TABLE newsful_users
    ALTER COLUMN password DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS google_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS newsful_users_google_id_uniq
    ON newsful_users (google_id);
