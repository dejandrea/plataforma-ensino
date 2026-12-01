begin;

create table private.individual_curriculum_release (
 student_id uuid not null, course_id uuid not null, enrolled_at timestamptz not null,
 mode text not null check (mode in ('free','controlled')),
 submodules uuid[] not null, blocked_modules uuid[] not null,
 revision bigint not null default 1,
 primary key(student_id,course_id,enrolled_at)
);
create table private.individual_curriculum_release_audit (
 id bigint generated always as identity primary key,
 student_id uuid not null, course_id uuid not null, enrolled_at timestamptz not null,
 actor uuid not null, changed_at timestamptz not null default now(),
 previous jsonb, current jsonb not null
);
alter table private.individual_curriculum_release enable row level security;
alter table private.individual_curriculum_release_audit enable row level security;
revoke all on private.individual_curriculum_release, private.individual_curriculum_release_audit from public,anon,authenticated;

create function private.default_individual_curriculum_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into private.individual_curriculum_release(student_id,course_id,enrolled_at,mode,submodules,blocked_modules)
 values(new.student_id,new.course_id,new.created_at,'free','{}','{}')
 on conflict do nothing;
 return null;
end
$$;
revoke all on function private.default_individual_curriculum_release() from public,anon,authenticated;
create trigger default_individual_curriculum_release after insert on public.student_courses
 for each row execute function private.default_individual_curriculum_release();

-- A missing override preserves the existing sequential progression.
create function private.individual_content_allowed(p_student uuid, p_submodule uuid, p_legacy boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
  select case r.mode when 'free' then true when 'controlled' then
    s.id = any(r.submodules) and not (m.id = any(r.blocked_modules))
    else p_legacy end
  from public.submodules s join public.modules m on m.id=s.module_id
  left join public.student_courses sc on sc.course_id=m.course_id and sc.student_id=p_student
  left join private.individual_curriculum_release r on (r.student_id,r.course_id,r.enrolled_at)=(sc.student_id,sc.course_id,sc.created_at)
  where s.id=p_submodule and s.is_active and m.is_active
 ),false);
$$;
revoke all on function private.individual_content_allowed(uuid,uuid,boolean) from public,anon,authenticated;

create function private.individual_lesson_read(p_lesson uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select private.learning_role() in ('admin','professor') or (
   private.learning_role()='student' and exists(
    select 1 from public.lessons l join public.submodules s on s.id=l.submodule_id
    join private.student_curriculum_status(auth.uid()) m on m.id=s.module_id
    where l.id=p_lesson and private.curriculum_lesson_available(auth.uid(),l.id)
      and private.individual_content_allowed(auth.uid(),s.id,m.is_unlocked)
   ));
$$;
revoke all on function private.individual_lesson_read(uuid) from public,anon,authenticated;
grant execute on function private.individual_lesson_read(uuid) to authenticated;

create table private.individual_curriculum_function_backups(signature text primary key, definition text not null);
alter table private.individual_curriculum_function_backups enable row level security;
revoke all on private.individual_curriculum_function_backups from public,anon,authenticated;

insert into private.individual_curriculum_function_backups
select 'lessons_unlocked_student_read', pg_get_expr(polqual,polrelid)
from pg_policy where polrelid='public.lessons'::regclass and polname='lessons_unlocked_student_read';

-- Replace only the learner RLS path. The restrictive guard also applies to any
-- additional permissive SELECT policies present in older installations.
drop policy lessons_unlocked_student_read on public.lessons;
create policy lessons_unlocked_student_read on public.lessons for select to authenticated
 using(private.learning_role()='student' and private.individual_lesson_read(id));
create policy lessons_individual_read_guard on public.lessons as restrictive for select to authenticated
 using(private.individual_lesson_read(id));
create policy lessons_individual_no_anon on public.lessons as restrictive for select to anon using(false);

do $patch$
declare item record; definition text;
begin
 for item in select * from (values
  ('private.learning_require_student_lesson(uuid)', 'and m.is_unlocked',
   'and private.individual_content_allowed(auth.uid(),s.id,m.is_unlocked)'),
  ('private.learning_can_read_activity(uuid)', 'and m.is_unlocked',
   'and private.individual_content_allowed(auth.uid(),s.id,m.is_unlocked)'),
  ('public.validate_student_progress_access()', 'and status.is_unlocked',
   'and private.individual_content_allowed(new.student_id,s.id,status.is_unlocked)')
 ) p(signature, needle, replacement) loop
  definition:=pg_get_functiondef(item.signature::regprocedure);
  if strpos(definition,item.needle)=0 then
   raise exception 'Definição incompatível para %', item.signature;
  end if;
  insert into private.individual_curriculum_function_backups values (item.signature,definition);
  definition:=replace(definition,item.needle,item.replacement);
  if item.signature='public.validate_student_progress_access()' then
   definition:=replace(definition,'SET search_path', 'SECURITY DEFINER' || chr(10) || ' SET search_path');
  end if;
  execute definition;
 end loop;
end $patch$;

create policy lesson_activities_individual_read_guard on public.lesson_activities as restrictive
 for select to authenticated using(private.learning_can_read_activity(id));
create policy lesson_activities_individual_no_anon on public.lesson_activities as restrictive for select to anon using(false);

-- Only metadata reaches the roadmap, even when a lesson is locked or a draft.
create function private.my_individual_roadmap() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'submodule_id',s.id,
   'publication_status',l.publication_status,'curriculum_number',l.curriculum_number,
   'type',case when private.individual_content_allowed(auth.uid(),s.id,m.is_unlocked) and l.publication_status='published'
     then case when l.meet_link is not null then 'meet' when l.video_url is not null then 'video' else 'pdf' end
     else 'pdf' end,
   'access',case when l.publication_status='planned' then 'planned'
     when private.individual_content_allowed(auth.uid(),s.id,m.is_unlocked) then 'allowed'
     when r.mode='controlled' then 'waiting' else 'sequence' end)
   order by l.order_index,l.id),'[]')
 from private.student_curriculum_status(auth.uid()) m
 join public.submodules s on s.module_id=m.id and s.is_active
 join public.lessons l on l.submodule_id=s.id
 left join public.student_courses sc on sc.student_id=auth.uid() and sc.course_id=m.course_id
 left join private.individual_curriculum_release r on (r.student_id,r.course_id,r.enrolled_at)=(sc.student_id,sc.course_id,sc.created_at)
 where private.learning_role()='student' and private.curriculum_lesson_in_version(auth.uid(),l.id)
$$;

create function private.individual_release_state(p_student uuid, p_course uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 enrollment public.student_courses;
 config private.individual_curriculum_release;
 tree jsonb;
begin
 if not coalesce(private.learning_manages_student(p_student),false) then
  raise exception 'Matrícula indisponível para este usuário.' using errcode='42501';
 end if;
 select * into enrollment from public.student_courses where student_id=p_student and course_id=p_course;
 if not found then raise exception 'Matrícula indisponível.' using errcode='42501'; end if;
 select * into config from private.individual_curriculum_release
 where (student_id,course_id,enrolled_at)=(p_student,p_course,enrollment.created_at);
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'children',coalesce((
   select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,
     'published',counts.published,'planned',counts.planned,'completed',counts.completed,
     'publishedIds',coalesce(counts.published_ids,'{}'),
     'accessible',private.individual_content_allowed(p_student,s.id,coalesce(status.is_unlocked,false))) order by s.order_index,s.id)
   from public.submodules s cross join lateral (
     select count(*) filter(where l.publication_status='published') published,
       count(*) filter(where l.publication_status='planned') planned,
       count(sp.completed_at) completed,
       array_agg(l.id order by l.id) filter(where l.publication_status='published') published_ids
     from public.lessons l left join public.student_progress sp on sp.lesson_id=l.id and sp.student_id=p_student
     where l.submodule_id=s.id and private.curriculum_lesson_in_version(p_student,l.id)
   ) counts where s.module_id=m.id and s.is_active
  ),'[]')) order by m.order_index,m.id),'[]') into tree
 from public.modules m left join private.student_curriculum_status(p_student) status on status.id=m.id
 where m.course_id=p_course and m.is_active;
 return jsonb_build_object('mode',coalesce(config.mode,'free'),'legacy',config.revision is null,
  'submodules',coalesce(config.submodules,'{}'),'blockedModules',coalesce(config.blocked_modules,'{}'),
  'modules',tree,'token',encode(sha256(convert_to(jsonb_build_array(enrollment.created_at,config.revision,tree)::text,'UTF8')),'hex'));
end
$$;

create function private.save_individual_release(p_student uuid,p_course uuid,p_mode text,
 p_submodules uuid[],p_blocked_modules uuid[],p_token text,p_confirm_reduction boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 enrollment public.student_courses;
 previous jsonb;
 next_config jsonb;
 current_state jsonb;
begin
 if not coalesce(private.learning_manages_student(p_student),false) then
  raise exception 'Matrícula indisponível para este usuário.' using errcode='42501';
 end if;
 perform set_config('lock_timeout','5s',true);
 lock table public.modules, public.submodules, public.lessons in share mode;
 select * into enrollment from public.student_courses where student_id=p_student and course_id=p_course for update;
 if not found then raise exception 'Matrícula indisponível.' using errcode='42501'; end if;
 current_state:=private.individual_release_state(p_student,p_course);
 if p_token is distinct from current_state->>'token' then
  raise exception 'A matrícula ou a prévia mudou. Recarregue a liberação.' using errcode='PT409';
 end if;
 if p_mode is null or p_mode not in ('free','controlled') or p_submodules is null or p_blocked_modules is null
  or cardinality(p_submodules)>5000 or cardinality(p_blocked_modules)>5000
  or exists(select 1 from unnest(p_submodules) x(id) where not exists(
   select 1 from public.submodules s join public.modules m on m.id=s.module_id where s.id=x.id and m.course_id=p_course))
  or exists(select 1 from unnest(p_blocked_modules) x(id) where not exists(
   select 1 from public.modules m where m.id=x.id and m.course_id=p_course)) then
  raise exception 'Modo ou hierarquia curricular inválida.' using errcode='22023';
 end if;
 if p_mode='controlled' and p_confirm_reduction is distinct from true and (
  current_state->>'mode'<>'controlled' or exists(
   select 1 from jsonb_array_elements(current_state->'modules') m
   cross join lateral jsonb_array_elements(m->'children') s
   where s->'accessible'='true' and (s->>'published')::int>0
   and ((m->>'id')::uuid=any(p_blocked_modules) or not ((s->>'id')::uuid=any(p_submodules)))
 )) then raise exception 'Revise e confirme a restrição de acesso.' using errcode='22023'; end if;

 select to_jsonb(r) into previous from private.individual_curriculum_release r
 where (r.student_id,r.course_id,r.enrolled_at)=(p_student,p_course,enrollment.created_at);
 p_submodules:=array(select distinct id from unnest(p_submodules) id order by id);
 p_blocked_modules:=array(select distinct id from unnest(p_blocked_modules) id order by id);
 insert into private.individual_curriculum_release as r
 (student_id,course_id,enrolled_at,mode,submodules,blocked_modules)
 values(p_student,p_course,enrollment.created_at,p_mode,p_submodules,p_blocked_modules)
 on conflict(student_id,course_id,enrolled_at) do update
 set mode=excluded.mode,submodules=excluded.submodules,blocked_modules=excluded.blocked_modules,revision=r.revision+1
 where (r.mode,r.submodules,r.blocked_modules) is distinct from (excluded.mode,excluded.submodules,excluded.blocked_modules)
 returning to_jsonb(r) into next_config;
 if next_config is not null then
  insert into private.individual_curriculum_release_audit(student_id,course_id,enrolled_at,actor,previous,current)
  values(p_student,p_course,enrollment.created_at,auth.uid(),previous,next_config);
 end if;
 return private.individual_release_state(p_student,p_course);
end
$$;

create function public.my_individual_roadmap() returns jsonb
language sql stable security invoker set search_path='' as $$select private.my_individual_roadmap()$$;
create function public.individual_release_state(p_student uuid,p_course uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select private.individual_release_state(p_student,p_course)$$;
create function public.save_individual_release(p_student uuid,p_course uuid,p_mode text,
 p_submodules uuid[],p_blocked_modules uuid[],p_token text,p_confirm_reduction boolean) returns jsonb
language sql security invoker set search_path='' as $$
 select private.save_individual_release(p_student,p_course,p_mode,p_submodules,p_blocked_modules,p_token,p_confirm_reduction)
$$;

revoke all on function public.my_individual_roadmap(),private.my_individual_roadmap(),
 public.individual_release_state(uuid,uuid),private.individual_release_state(uuid,uuid),
 public.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean),
 private.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean) from public,anon,authenticated;
grant execute on function public.my_individual_roadmap(),private.my_individual_roadmap(),
 public.individual_release_state(uuid,uuid),private.individual_release_state(uuid,uuid),
 public.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean),
 private.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean) to authenticated;

commit;
