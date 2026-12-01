import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const readMigration = path => readFileSync('supabase/migrations/' + path, 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('only authenticated active management can book with zero balance, including confirmation of a published slot', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
    create table profiles(id uuid primary key, role text, is_active boolean);
    create table scheduled_lessons(id int primary key, student_id uuid, status text);
    grant select, insert, update on scheduled_lessons to authenticated, service_role;
    create function private.billing_sync(uuid) returns void language plpgsql as $$begin return;end$$;
    create function private.billing_snapshot(uuid) returns jsonb language sql as $$
      select jsonb_build_object('balance_blocked',true,'overdue_blocked',$1='${id(6)}'::uuid)
    $$;
    insert into profiles values ('${id(1)}','admin',true),('${id(2)}','professor',true),
      ('${id(3)}','student',true),('${id(4)}','admin',false);
    insert into scheduled_lessons values (1,null,'available');
  `);
  const billing = readMigration('20261015001101_add_student_billing_and_credits.sql');
  const roles = billing.slice(billing.indexOf('create function private.billing_require_admin()'), billing.indexOf('create function private.billing_sync('));
  const guards = billing.slice(billing.indexOf('create function private.billing_check_booking('), billing.indexOf('-- The existing self-service'));
  await db.exec(roles + guards);
  const calendar = readMigration('20261022204126_separate_calendar_import_from_booking.sql');
  await db.exec(calendar.slice(calendar.indexOf('create or replace function'), calendar.indexOf('create function public.import_google_calendar_lessons')));
  await db.exec(readMigration('20261130203308_allow_admin_booking_without_balance.sql'));

  const actor = async (role, user) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
    await db.exec(`set role ${role}`);
  };
  const preflight = student => db.query('select public.assert_admin_can_book_student($1)', [student]);
  const insert = student => db.query("insert into scheduled_lessons values(2,$1,'scheduled')", [student]);
  const confirm = student => db.query("update scheduled_lessons set status='scheduled',student_id=$1 where id=1", [student]);

  for (const who of [id(2), id(3), id(4)]) {
    await actor('authenticated', who);
    await assert.rejects(preflight(id(5)), /Somente a gestão/);
    await assert.rejects(insert(id(5)), /Saldo de aulas esgotado/);
    await assert.rejects(confirm(id(5)), /Saldo de aulas esgotado/);
  }
  await actor('anon');
  await assert.rejects(preflight(id(5)), /permission denied/);
  await actor('service_role', id(1));
  // Jobs and student booking keep the strict check, even with an admin ID on the connection.
  await assert.rejects(db.query('select public.assert_student_can_book($1)', [id(5)]), /Saldo/);
  await assert.rejects(confirm(id(5)), /Saldo/);

  await actor('authenticated', id(1));
  await assert.rejects(preflight(id(6)), /mais de 15 dias de atraso/);
  await assert.rejects(confirm(id(6)), /mais de 15 dias de atraso/);
  await preflight(id(5));
  await insert(id(5));
  await confirm(id(5));
  const saved = await db.query('select id, status, student_id from scheduled_lessons order by id');
  assert.deepEqual(saved.rows, [1, 2].map(i => ({id: i, status: 'scheduled', student_id: id(5)})));
});
