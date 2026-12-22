-- Separate release from curriculum matrix v2. No catalog seed here.
begin;
set local lock_timeout='5s';
alter table public.technologies add column mastery_enabled boolean not null default true;
-- Existing rows stay enabled. New writers must opt into mastery.
alter table public.technologies alter column mastery_enabled set default false;
grant update(mastery_enabled) on public.technologies to authenticated;

create table private.technology_mastery_history (
 id uuid primary key default gen_random_uuid(),
 technology_id uuid not null references public.technologies(id),
 changed_at timestamptz not null default clock_timestamp(),
 actor uuid, previous boolean, enabled boolean not null
);
create index technology_mastery_history_technology on private.technology_mastery_history(technology_id,changed_at);
alter table private.technology_mastery_history enable row level security;
revoke all on private.technology_mastery_history from public,anon,authenticated,service_role;

create or replace function private.register_technology_medals() returns trigger
language plpgsql security definer set search_path='' as $$
declare tier text; label text; previous_label text; dependency text;
begin
 if tg_op='INSERT' or old.mastery_enabled is distinct from new.mastery_enabled then
  if tg_op='UPDATE' and not new.mastery_enabled then
   if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'Reabra a edição em READ COMMITTED.' using errcode='25001';
   end if;
   select title into dependency from public.missions
    where is_active and new.id=any(technology_ids) order by id limit 1;
   if found then
    raise exception 'Revise ou desative a missão ativa “%” antes de desabilitar a maestria.',dependency using errcode='23514';
   end if;
  end if;
  insert into private.technology_mastery_history(technology_id,actor,previous,enabled)
    values(new.id,auth.uid(),case when tg_op='UPDATE' then old.mastery_enabled end,new.mastery_enabled);
 end if;
 if not new.mastery_enabled then return new; end if;
 foreach tier in array array['bronze','silver','gold'] loop
  label:=to_jsonb(new)->>(tier||'_title');
  if nullif(btrim(label),'') is null then raise exception 'Preencha os três títulos de medalha.' using errcode='23514';end if;
  previous_label:=case when tg_op='UPDATE' then to_jsonb(old)->>(tier||'_title') end;
  insert into public.achievement_definitions(code,title,description,icon)
   values('mastery:'||new.slug||':'||tier,label,'Maestria em '||new.name,
    case tier when 'bronze' then '🥉' when 'silver' then '🥈' else '🥇' end)
   on conflict(code) do update set title=excluded.title
   where tg_op='UPDATE' and label is distinct from previous_label;
 end loop;
 return new;
end $$;
drop trigger register_technology_medals on public.technologies;
create trigger register_technology_medals after insert or update of mastery_enabled,bronze_title,silver_title,gold_title
 on public.technologies for each row execute function private.register_technology_medals();

-- FOR SHARE serializes mission activation/reward with an administrator toggling a row.
create function private.require_reward_masteries(ids uuid[]) returns void
language plpgsql security definer set search_path='' as $$
declare actual int;
begin
 perform id from public.technologies where id=any(ids) and mastery_enabled order by id for share;
 get diagnostics actual=row_count;
 if actual=0 or actual<>cardinality(ids) then
  raise exception 'Escolha apenas tecnologias com maestria habilitada e sem repetição.' using errcode='23514';
 end if;
end $$;

create function private.check_mission_masteries() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='missions' then
  if new.is_active or tg_op='INSERT' or new.technology_ids is distinct from old.technology_ids then
   perform private.require_reward_masteries(new.technology_ids);
  end if;
 elsif new.status='approved' then
  perform private.require_reward_masteries(new.approved_technologies);
 end if;
 return new;
end $$;
create trigger check_mission_masteries before insert or update on public.missions
 for each row execute function private.check_mission_masteries();
-- Validate the final snapshot populated by validate_submission, before commit.
create trigger check_submission_masteries after insert or update of status,approved_technologies,xp_awarded
 on public.mission_submissions for each row execute function private.check_mission_masteries();
revoke all on function private.require_reward_masteries(uuid[]),private.check_mission_masteries(),
 private.register_technology_medals() from public,anon,authenticated,service_role;

-- Keep historical splits intact. Only enabled rows participate in recalculation.
create or replace function private.sync_student_pre_learning_masteries(p_student_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.profiles where id=p_student_id and role='student' for update;
 if not found then return; end if;
 -- Hold a consistent status for the reset, rebuild and badge eligibility steps.
 perform id from public.technologies where id in (
  select technology_id from public.student_technology_progress where student_id=p_student_id
  union select unnest(approved_technologies) from public.mission_submissions
   where student_id=p_student_id and status='approved'
  union select technology_id from public.student_achievements where student_id=p_student_id and technology_id is not null
 ) order by id for share;
 update public.student_technology_progress p set xp=0,completed_missions=0,final_project_approved=false
 where student_id=p_student_id and exists(select 1 from public.technologies t where t.id=p.technology_id and t.mastery_enabled);
 insert into public.student_technology_progress(student_id,technology_id,xp,completed_missions,final_project_approved)
 select p_student_id,t.id,sum(s.xp_awarded::numeric/cardinality(s.approved_technologies)),count(*),bool_or(s.approved_final_project)
 from public.mission_submissions s cross join lateral unnest(s.approved_technologies) t(id)
 where s.student_id=p_student_id and s.status='approved'
 and exists(select 1 from public.technologies tech where tech.id=t.id and tech.mastery_enabled) group by t.id
 on conflict(student_id,technology_id) do update set xp=excluded.xp,completed_missions=excluded.completed_missions,final_project_approved=excluded.final_project_approved;
 update public.student_achievements a set active=false where student_id=p_student_id
 and not exists(select 1 from public.technologies t where not t.mastery_enabled
  and (t.id=a.technology_id or a.code in ('mastery:'||t.slug||':bronze','mastery:'||t.slug||':silver','mastery:'||t.slug||':gold')));
 with stats as (
 select count(*) total,count(*) filter(where approved_category='debugging') bugs,
 count(*) filter(where approved_category='logic') logic,count(*) filter(where approved_category='project') projects
 from public.mission_submissions where student_id=p_student_id and status='approved'
 ), days as (
 select distinct(submitted_at at time zone 'America/Bahia')::date as activity_date
 from public.mission_submissions where student_id=p_student_id and status='approved'
 ), streaks as(select activity_date,activity_date-(row_number() over(order by activity_date))::integer grp from days), eligible as (
 select 'first_code' code,null::uuid tech from stats where total>=1
 union all select 'bug_hunter',null from stats where bugs>=5
 union all select 'logic_mind',null from stats where logic>=10
 union all select 'creator',null from stats where projects>=1
 union all select 'on_fire',null where exists(select 1 from streaks group by grp having count(*)>=3)
 union all select 'bitaria_legend',null from public.profiles where id=p_student_id and level>=10
 union select distinct unnest(approved_achievements),null::uuid from public.mission_submissions where student_id=p_student_id and status='approved'
 union all select 'mastery:'||t.slug||':'||r.tier,t.id from public.student_technology_progress p
 join public.technologies t on t.id=p.technology_id and t.mastery_enabled cross join public.mastery_rules r
 where p.student_id=p_student_id and p.xp>=r.min_xp and p.completed_missions>=r.min_missions
 and(not r.requires_project or p.final_project_approved)
 ) insert into public.student_achievements(student_id,code,technology_id)
 select p_student_id,code,tech from eligible on conflict(student_id,code) do update set active=true;
end $$;
revoke all on function private.sync_student_pre_learning_masteries(uuid) from public,anon,authenticated,service_role;

-- Student only, no arbitrary student_id, no access to the private curriculum tree.
-- Both releases can be installed independently.
create function public.my_curriculum_mastery_ids() returns uuid[]
language plpgsql stable security definer set search_path='' as $$
declare result uuid[];
begin
 if auth.uid() is null or private.learning_role() is distinct from 'student' then
  raise exception 'Apenas alunos ativos.' using errcode='42501';
 end if;
 if to_regclass('private.curriculum_technologies') is null then return '{}'::uuid[]; end if;
 execute $query$
  select array_agg(distinct link.technology_id)
  from public.student_courses sc
  cross join lateral private.curriculum_matrix_rows(sc.course_id) node
  join private.curriculum_technologies link on link.depth=node.depth and link.content_id=node.id
  join public.technologies t on t.id=link.technology_id and t.mastery_enabled
  where sc.student_id=$1
 $query$ into result using auth.uid();
 return coalesce(result,'{}'::uuid[]);
end $$;
revoke all on function public.my_curriculum_mastery_ids() from public,anon,authenticated,service_role;
grant execute on function public.my_curriculum_mastery_ids() to authenticated;
commit;
