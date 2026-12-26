import { readFileSync, readdirSync } from 'fs'
import { resolve } from 'path'

const migrations = resolve(__dirname, '../../..', 'packages/db/src/migrations')

/** Drops and rebuilds the nearbook schema from the real migrations. Isolated localhost test databases only. */
export async function rebuildSchema(rows: (query: string) => Promise<unknown>) {
  // PostGIS and Supabase helpers are not in the plain image; the stand-ins only let the migrations load.
  await rows(`DROP SCHEMA IF EXISTS nearbook CASCADE; DROP SCHEMA IF EXISTS auth CASCADE;
    CREATE SCHEMA nearbook; CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid, email text, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    DROP EXTENSION IF EXISTS pgcrypto; CREATE EXTENSION pgcrypto SCHEMA nearbook;
    CREATE OR REPLACE FUNCTION public.gen_random_bytes(integer) RETURNS bytea LANGUAGE sql AS 'SELECT nearbook.gen_random_bytes($1)';
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    DROP DOMAIN IF EXISTS geography; CREATE DOMAIN geography AS point;
    DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`)
  for (const file of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort())
    await rows(readFileSync(resolve(migrations, file), 'utf8')
      .replace(/CREATE SCHEMA "nearbook";/, '').replaceAll('"geography(Point, 4326)"', 'geography')
      .replace(/USING gin \("title"\)/g, 'USING gin ("title" gin_trgm_ops)'))
  // schema.ts (and Kakao sign-in) allow a missing email; the first migration predates that.
  await rows(`ALTER TABLE nearbook.users ALTER COLUMN email DROP NOT NULL;
    INSERT INTO nearbook.libraries (id, name, address, region, lat, lng, location)
    VALUES (1, '시험 도서관', '주소', '서울', 37, 127, '(127,37)')`)
}
