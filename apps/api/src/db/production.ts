import type { DatabaseConnection } from './client';
import { runMigrations } from './client';

const GENERATED_PASSWORD = /^[a-f0-9]{48,}$/i;

export async function verifyProductionDatabaseRole({ sql }: DatabaseConnection): Promise<void> {
  const [role] = await sql<{ restricted: boolean }[]>`
    select rolname = 'itd_api'
       and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
       and not has_any_column_privilege(current_user, 'public.users', 'INSERT')
       and not has_schema_privilege(current_user, 'public', 'CREATE')
       and not exists (select 1 from pg_auth_members where member = runtime_role.oid)
       and (select relowner from pg_class where oid = 'public.users'::regclass) <> runtime_role.oid
       as restricted
    from pg_roles runtime_role where rolname = current_user
  `;
  if (!role?.restricted) throw new Error('Production API requires the restricted itd_api database role');
}

export async function prepareProductionDatabase(database: DatabaseConnection, adminUrl: string): Promise<void> {
  const admin = new URL(adminUrl);
  const password = process.env.API_DATABASE_PASSWORD;
  if (!password || !GENERATED_PASSWORD.test(password) || !GENERATED_PASSWORD.test(admin.password)) {
    throw new Error('Generate distinct admin and API database passwords using at least 24 random bytes in hex');
  }
  if (password === admin.password || admin.username === 'itd_api') {
    throw new Error('Production migrations require separate admin and API database credentials');
  }

  await database.sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(704301224)`;
    await runMigrations(database.db);
    await tx`select set_config('itd.api_password', ${password}, true)`;
    await tx`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'itd_api') THEN
          CREATE ROLE itd_api;
        END IF;
        EXECUTE format(
          'ALTER ROLE itd_api WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
          current_setting('itd.api_password')
        );
      END $$
    `;
    await tx`revoke create on schema public from public`;
    await tx`grant usage on schema public to itd_api`;
    await tx`revoke all privileges on all tables in schema public from itd_api`;
    await tx`
      grant select, insert, update, delete on
        assets, character_revisions, characters, map_explored, map_marks, map_tokens, map_triggers, party_combatants, party_combats, party_heroes,
        party_maps, party_members, party_messages, party_npcs, party_rolls, parties, refresh_tokens, user_presence
      to itd_api
    `;
    await tx`grant select, update (display_name, password_hash, change_counter, updated_at) on users to itd_api`;
    const [permissions] = await tx<{ canCreateUser: boolean; canCreateTable: boolean; hasMembership: boolean }[]>`
      select has_any_column_privilege('itd_api', 'public.users', 'INSERT') as "canCreateUser",
             has_schema_privilege('itd_api', 'public', 'CREATE') as "canCreateTable",
             exists (select 1 from pg_auth_members where member = 'itd_api'::regrole) as "hasMembership"
    `;
    if (permissions?.canCreateUser || permissions?.canCreateTable || permissions?.hasMembership) {
      throw new Error('Remove elevated permissions and role memberships from itd_api before deployment');
    }
  });
}
