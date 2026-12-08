import type { Sql } from './sql'

/**
 * Schema migrations, applied in order. The list only grows: never edit one
 * that is already deployed, add a new one at the end.
 */
export const MIGRATIONS: readonly string[] = [
  // 1 · Households, their people, sessions and tasks.
  // pgcrypto: crypt(), gen_salt() and gen_random_bytes() let the owner reset a
  // password or move someone out of a household from psql (README recipes).
  `CREATE EXTENSION IF NOT EXISTS pgcrypto;

   CREATE TABLE households (
     id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
     move_date    date,
     context      text NOT NULL DEFAULT '' CHECK (char_length(context) <= 4000),
     timezone     text NOT NULL CHECK (timezone <> ''),
     invite_code  text NOT NULL UNIQUE CHECK (invite_code ~ '^[A-Za-z0-9_-]{16}$'),
     next_number  integer NOT NULL DEFAULT 1 CHECK (next_number >= 1),
     revision     bigint NOT NULL DEFAULT 0,
     created_at   timestamptz NOT NULL DEFAULT now()
   );

   -- The email is the user name. Every account is in one household.
   CREATE TABLE users (
     id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     email          text NOT NULL UNIQUE
                    CHECK (email <> '' AND email = lower(btrim(email))
                           AND char_length(email) <= 254),
     password_hash  text NOT NULL CHECK (password_hash LIKE '$2_$%'),
     name           text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
     household_id   uuid NOT NULL REFERENCES households (id),
     joined_at      timestamptz NOT NULL DEFAULT now(),
     created_at     timestamptz NOT NULL DEFAULT now(),
     last_login_at  timestamptz
   );
   CREATE INDEX users_by_household ON users (household_id, joined_at);

   CREATE TABLE sessions (
     token_hash  text PRIMARY KEY,
     user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     created_at  timestamptz NOT NULL DEFAULT now(),
     expires_at  timestamptz NOT NULL
   );
   CREATE INDEX sessions_by_user ON sessions (user_id);
   CREATE INDEX sessions_by_expiry ON sessions (expires_at);

   -- At most 5 labels, each of 1 to 24 characters.
   CREATE FUNCTION labels_ok(labels text[]) RETURNS boolean
   LANGUAGE sql IMMUTABLE AS $$
     SELECT cardinality(labels) <= 5 AND NOT EXISTS (
       SELECT 1 FROM unnest(labels) AS label
       WHERE label IS NULL OR char_length(label) NOT BETWEEN 1 AND 24
     )
   $$;

   -- The number (#12) comes from households.next_number and is never reused.
   -- The ids come from the client, so a retry does not add twice. A deleted
   -- task keeps its row (deleted_at) until the daily cleanup, for «Deshacer».
   CREATE TABLE tasks (
     id            uuid PRIMARY KEY,
     household_id  uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
     number        integer NOT NULL CHECK (number >= 1),
     title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
     title_key     text NOT NULL CHECK (title_key <> ''),
     notes         text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
     topic         text NOT NULL CHECK (topic IN ('legal', 'money', 'health', 'pets', 'selling',
                                                  'shipping', 'travel', 'home', 'shopping', 'other')),
     due_date      date,
     important     boolean NOT NULL DEFAULT false,
     labels        text[] NOT NULL DEFAULT '{}' CHECK (labels_ok(labels)),
     done_at       timestamptz,
     done_by       uuid REFERENCES users (id) ON DELETE SET NULL,
     created_by    uuid REFERENCES users (id) ON DELETE SET NULL,
     created_at    timestamptz NOT NULL DEFAULT now(),
     updated_at    timestamptz NOT NULL DEFAULT now(),
     deleted_at    timestamptz,
     UNIQUE (household_id, number),
     CHECK (done_at IS NOT NULL OR done_by IS NULL)
   );
   -- A title is pending only once per household.
   CREATE UNIQUE INDEX tasks_pending_title ON tasks (household_id, title_key)
     WHERE done_at IS NULL AND deleted_at IS NULL;
   CREATE INDEX tasks_deleted ON tasks (deleted_at) WHERE deleted_at IS NOT NULL;

   -- Changing a password (also the owner, from psql) ends every open session.
   CREATE FUNCTION on_password_changed() RETURNS trigger
   LANGUAGE plpgsql AS $$
   BEGIN
     DELETE FROM sessions WHERE user_id = NEW.id;
     RETURN NEW;
   END;
   $$;

   CREATE TRIGGER users_password_changed
     AFTER UPDATE OF password_hash ON users
     FOR EACH ROW
     WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash)
     EXECUTE FUNCTION on_password_changed();

   -- When an account is deleted or moves to another household, the one it
   -- leaves is deleted (with its tasks) if nobody is left; otherwise its
   -- revision goes up, so the others see who is there.
   CREATE FUNCTION on_user_left_household() RETURNS trigger
   LANGUAGE plpgsql AS $$
   BEGIN
     IF TG_OP = 'UPDATE' AND OLD.household_id IS NOT DISTINCT FROM NEW.household_id THEN
       RETURN NULL;
     END IF;
     IF EXISTS (SELECT 1 FROM users WHERE household_id = OLD.household_id) THEN
       UPDATE households SET revision = revision + 1 WHERE id = OLD.household_id;
     ELSE
       DELETE FROM households WHERE id = OLD.household_id;
     END IF;
     RETURN NULL;
   END;
   $$;

   CREATE TRIGGER users_left_household
     AFTER DELETE OR UPDATE OF household_id ON users
     FOR EACH ROW
     EXECUTE FUNCTION on_user_left_household();`,

  // 2 · Personal tokens (mpat_…), for the tools that let you set a header,
  // such as Claude Code: only their SHA-256 is kept. Changing a password
  // revokes them too.
  `CREATE TABLE personal_tokens (
     id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
     token_hash    text NOT NULL UNIQUE,
     created_at    timestamptz NOT NULL DEFAULT now(),
     last_used_at  timestamptz
   );
   CREATE INDEX personal_tokens_by_user ON personal_tokens (user_id, created_at);

   CREATE OR REPLACE FUNCTION on_password_changed() RETURNS trigger
   LANGUAGE plpgsql AS $$
   BEGIN
     DELETE FROM sessions WHERE user_id = NEW.id;
     DELETE FROM personal_tokens WHERE user_id = NEW.id;
     RETURN NEW;
   END;
   $$;`,

  // 3 · OAuth 2.1, for connecting Claude: the clients that registered, the
  // codes of «Permitir» (60 s, single use) and the access and refresh tokens.
  // Only SHA-256 hashes of the credentials are kept. A used code and a rotated
  // refresh token stay until they expire: presenting one again revokes the
  // whole grant. Changing a password removes the account's codes and tokens.
  `CREATE TABLE oauth_clients (
     client_id                   text PRIMARY KEY,
     client_name                 text CHECK (char_length(client_name) BETWEEN 1 AND 100),
     redirect_uris               jsonb NOT NULL CHECK (jsonb_typeof(redirect_uris) = 'array'),
     token_endpoint_auth_method  text NOT NULL
                                 CHECK (token_endpoint_auth_method IN
                                   ('none', 'client_secret_post', 'client_secret_basic')),
     secret_hash                 text,
     created_at                  timestamptz NOT NULL DEFAULT now(),
     CHECK ((token_endpoint_auth_method = 'none') = (secret_hash IS NULL))
   );

   CREATE TABLE oauth_codes (
     code_hash       text PRIMARY KEY,
     client_id       text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
     user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     redirect_uri    text NOT NULL,
     code_challenge  text NOT NULL,
     scope           text NOT NULL,
     resource        text,
     expires_at      timestamptz NOT NULL,
     used_at         timestamptz
   );
   CREATE INDEX oauth_codes_by_grant ON oauth_codes (user_id, client_id);
   CREATE INDEX oauth_codes_by_expiry ON oauth_codes (expires_at);

   CREATE TABLE oauth_tokens (
     token_hash    text PRIMARY KEY,
     kind          text NOT NULL CHECK (kind IN ('access', 'refresh')),
     client_id     text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
     user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     scope         text NOT NULL,
     expires_at    timestamptz NOT NULL,
     revoked_at    timestamptz,
     rotated_at    timestamptz CHECK (rotated_at IS NULL OR kind = 'refresh'),
     created_at    timestamptz NOT NULL DEFAULT now(),
     last_used_at  timestamptz
   );
   CREATE INDEX oauth_tokens_by_grant ON oauth_tokens (user_id, client_id);
   CREATE INDEX oauth_tokens_by_expiry ON oauth_tokens (expires_at);

   CREATE OR REPLACE FUNCTION on_password_changed() RETURNS trigger
   LANGUAGE plpgsql AS $$
   BEGIN
     DELETE FROM sessions WHERE user_id = NEW.id;
     DELETE FROM personal_tokens WHERE user_id = NEW.id;
     DELETE FROM oauth_codes WHERE user_id = NEW.id;
     DELETE FROM oauth_tokens WHERE user_id = NEW.id;
     RETURN NEW;
   END;
   $$;`,

  // 4 · When each OAuth client got its first «Permitir». Registration is open,
  // so one that never got it goes a week after it registered.
  `ALTER TABLE oauth_clients ADD COLUMN approved_at timestamptz;
   UPDATE oauth_clients c SET approved_at = c.created_at
    WHERE EXISTS (SELECT 1 FROM oauth_codes WHERE client_id = c.client_id)
       OR EXISTS (SELECT 1 FROM oauth_tokens WHERE client_id = c.client_id);`,
]

// Any constant works: it only has to be the same in every copy of the app.
const MIGRATION_LOCK = 61_120_734

/**
 * Brings the schema up to date in one transaction. The advisory lock makes a
 * second container (during a deployment both can be up) wait for the first.
 * Returns how many migrations it applied.
 */
export async function migrate(sql: Sql): Promise<number> {
  return sql.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK])
    await tx.exec(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version     integer PRIMARY KEY,
         applied_at  timestamptz NOT NULL DEFAULT now()
       )`,
    )
    const [row] = await tx.query<{ version: number | null }>(
      'SELECT max(version) AS version FROM schema_migrations',
    )
    const current = row?.version ?? 0
    for (let version = current; version < MIGRATIONS.length; version++) {
      await tx.exec(MIGRATIONS[version] as string)
      await tx.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version + 1])
    }
    return Math.max(0, MIGRATIONS.length - current)
  })
}
