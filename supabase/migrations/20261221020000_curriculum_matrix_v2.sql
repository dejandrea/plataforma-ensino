begin;
set local lock_timeout = '5s';

-- No row = unclassified. A row with zero links = intentionally empty.
-- Exactly one FK supplies the identity. No UPDATE on a published content row.
create table private.curriculum_classifications (
 course_id uuid references public.courses on delete cascade,
 module_id uuid references public.modules on delete cascade,
 submodule_id uuid references public.submodules on delete cascade,
 lesson_id uuid references public.lessons on delete cascade,
 check (num_nonnulls(course_id,module_id,submodule_id,lesson_id)=1),
 depth int generated always as (case when course_id is not null then 0 when module_id is not null then 1
   when submodule_id is not null then 2 else 3 end) stored,
 content_id uuid generated always as (coalesce(course_id,module_id,submodule_id,lesson_id)) stored,
 primary key(depth,content_id)
);
-- The generated PK supports lookups by (depth, content_id), but not FK cascades.
create index curriculum_classification_course on private.curriculum_classifications(course_id) where course_id is not null;
create index curriculum_classification_module on private.curriculum_classifications(module_id) where module_id is not null;
create index curriculum_classification_submodule on private.curriculum_classifications(submodule_id) where submodule_id is not null;
create index curriculum_classification_lesson on private.curriculum_classifications(lesson_id) where lesson_id is not null;
create table private.curriculum_technologies (
 depth int not null, content_id uuid not null,
 technology_id uuid not null references public.technologies(id) on delete restrict,
 primary key(depth,content_id,technology_id),
 foreign key(depth,content_id) references private.curriculum_classifications on delete cascade
);
create index curriculum_by_technology on private.curriculum_technologies(technology_id,depth,content_id);
create table private.curriculum_technology_history (
 id uuid primary key default gen_random_uuid(), changed_at timestamptz not null default now(),
 actor uuid not null, depth int not null, content_id uuid not null,
 previous jsonb, selection jsonb not null
);
alter table private.curriculum_classifications enable row level security;
alter table private.curriculum_technologies enable row level security;
alter table private.curriculum_technology_history enable row level security;
revoke all on private.curriculum_classifications,private.curriculum_technologies,
 private.curriculum_technology_history from public,anon,authenticated,service_role;

create function private.curriculum_matrix_schema_v2() returns jsonb
language sql immutable set search_path='' as $$
 select $schema${"$schema":"http://json-schema.org/draft-07/schema#","title":"Matriz curricular Bitaria v2","type":"object","additionalProperties":false,"required":["schemaVersion","course"],"properties":{"schemaVersion":{"const":2},"course":{"type":"object","required":["title"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"title":{"type":"string","maxLength":300,"pattern":"[^\\s]"},"description":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"totalHours":{"oneOf":[{"type":"integer","minimum":0,"maximum":100000},{"type":"null"}]},"modules":{"type":"array","maxItems":1000,"items":{"type":"object","required":["title"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"title":{"type":"string","maxLength":300,"pattern":"[^\\s]"},"description":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"orderIndex":{"oneOf":[{"type":"number","minimum":-1000000,"maximum":1000000},{"type":"null"}]},"durationMinutes":{"oneOf":[{"type":"integer","minimum":0,"maximum":1440},{"type":"null"}]},"submodules":{"type":"array","maxItems":1000,"items":{"type":"object","required":["title"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"title":{"type":"string","maxLength":300,"pattern":"[^\\s]"},"description":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"orderIndex":{"oneOf":[{"type":"number","minimum":-1000000,"maximum":1000000},{"type":"null"}]},"durationMinutes":{"oneOf":[{"type":"integer","minimum":0,"maximum":1440},{"type":"null"}]},"lessons":{"type":"array","maxItems":1000,"items":{"type":"object","required":["title"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"title":{"type":"string","maxLength":300,"pattern":"[^\\s]"},"description":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"orderIndex":{"oneOf":[{"type":"integer","minimum":-1000000,"maximum":1000000},{"type":"null"}]},"durationMinutes":{"oneOf":[{"type":"integer","minimum":0,"maximum":1440},{"type":"null"}]},"curriculumNumber":{"oneOf":[{"type":"integer","minimum":0,"maximum":999},{"type":"null"}]},"objectives":{"oneOf":[{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":2000,"pattern":"[^\\s]"}},{"type":"null"}]},"lessonKey":{"oneOf":[{"type":"string","pattern":"^[a-z][a-z0-9-]{0,63}$"},{"type":"null"}]},"technologies":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^\\S(?:[\\s\\S]*\\S)?$"}}}}},"technologies":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^\\S(?:[\\s\\S]*\\S)?$"}}}}},"technologies":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^\\S(?:[\\s\\S]*\\S)?$"}}}}},"technologies":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^\\S(?:[\\s\\S]*\\S)?$"}}}}}}$schema$::jsonb;
$$;

create function public.export_technology_catalog() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.web_presentation_admin();
 -- The catalog currently has no inactive state.
 return jsonb_build_object('exportedAt',now(),'technologies',coalesce((
  select jsonb_agg(jsonb_build_object('id',id,'name',name,'slug',slug,'available',true) order by slug collate "C")
  from public.technologies),'[]'::jsonb));
end $$;

create function private.curriculum_classified_rows(p_course uuid)
returns table(depth int,id uuid,parent uuid,fields jsonb)
language sql stable set search_path='' as $$
 select r.depth,r.id,r.parent,r.fields || case when c.content_id is null then '{}'::jsonb
 else jsonb_build_object('technologies',coalesce((
  select jsonb_agg(t.slug order by t.slug collate "C") from private.curriculum_technologies l
  join public.technologies t on t.id=l.technology_id
  where l.depth=c.depth and l.content_id=c.content_id),'[]'::jsonb)) end
 from private.curriculum_matrix_rows(p_course) r
 left join private.curriculum_classifications c on c.depth=r.depth and c.content_id=r.id;
$$;

create function public.export_curriculum_matrix_v2(p_course uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare items jsonb; doc jsonb;
begin
 perform private.web_presentation_admin();
 select jsonb_agg(to_jsonb(r)) into items from private.curriculum_classified_rows(p_course) r;
 if items is null then raise exception 'Curso inexistente.'; end if;
 if jsonb_array_length(items)>1000 then raise exception 'O curso excede 1.000 registros.'; end if;
 doc:=jsonb_build_object('schemaVersion',2,'course',private.curriculum_matrix_tree(items,0,null)->0);
 if octet_length(doc::text)>1000000 then raise exception 'O curso excede 1 MB.';end if;
 perform private.curriculum_matrix_validate(private.curriculum_matrix_schema_v2(),doc,'matriz');
 return doc;
end $$;

-- Project only the four legal technology locations out of the v1 input.
-- The original planner still owns every structural and editorial decision.
create function private.curriculum_matrix_plan_v2(p_mode text,p_course uuid,p_document jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 doc jsonb; requested jsonb:='{}'; catalog jsonb; existing jsonb; reserved jsonb; resolved jsonb:='{}';
 base jsonb; item record; row_data jsonb; result jsonb:='[]'; problems jsonb; totals jsonb;
 path text; old_set jsonb; new_set jsonb; supplied jsonb; source text; errors text[];
 added jsonb; removed jsonb; kept jsonb; removals boolean:=false; level_no int;
begin
 if p_document->'schemaVersion' is distinct from '2'::jsonb or octet_length(p_document::text)>1000000 then
  raise exception 'Envie uma matriz schemaVersion 2 de até 1 MB.' using errcode='22023';
 end if;
 doc:=jsonb_set(p_document,'{schemaVersion}','1');
 for item in
  with recursive nodes(d,loc,parts,body) as (
   select 0,'course'::text,array['course'],p_document->'course'
   union all
   select n.d+1,n.loc||'.'||k||'['||(x.ordinality-1)||']',n.parts||array[k,(x.ordinality-1)::text],x.value
   from nodes n
   cross join lateral (select (array['modules','submodules','lessons'])[n.d+1] k) keys
   cross join lateral jsonb_array_elements(case when jsonb_typeof(n.body->k)='array' then n.body->k else '[]'::jsonb end) with ordinality x
  ) select * from nodes where jsonb_typeof(body)='object' and body ? 'technologies' limit 1001
 loop
  requested:=requested||jsonb_build_object(item.loc,item.body->'technologies');
  doc:=doc #- (item.parts||array['technologies']);
 end loop;
 base:=private.curriculum_matrix_plan(p_mode,p_course,doc);
 problems:=base->'conflicts';
 select coalesce(jsonb_object_agg(slug,id),'{}') into catalog from public.technologies;
 select coalesce(jsonb_object_agg(depth||':'||id,fields->'technologies'),'{}') into existing
 from private.curriculum_classified_rows(p_course) where fields ? 'technologies';

 -- Metadata edits respect active editorial reservations, independent of publication or progress.
 select coalesce(jsonb_object_agg(r.depth||':'||r.id,true),'{}') into reserved
 from public.lessons l join public.submodules s on s.id=l.submodule_id
 join public.modules m on m.id=s.module_id
 cross join lateral (values(0,m.course_id),(1,m.id),(2,s.id),(3,l.id)) r(depth,id)
 where m.course_id=p_course and (
  exists(select 1 from private.editorial_drafts d where d.lesson_id=l.id and d.status='draft')
  or exists(select 1 from private.lesson_package_operations op where op.lesson_id=l.id and op.status<>'published')
 );

 for row_data in select value from jsonb_array_elements(base->'rows') loop
  path:=row_data->>'path';
  level_no:=(row_data->>'depth')::int;
  old_set:=existing->(level_no||':'||(row_data->>'id'));
  supplied:=requested->path;
  errors:='{}';
  if supplied is not null then
   if jsonb_typeof(supplied)<>'array' then
    errors:=array[path||'.technologies deve ser uma lista de slugs.'];
   else
    with candidates as (
     select value,ordinality,row_number() over(partition by value order by ordinality) occurrence
     from jsonb_array_elements(supplied) with ordinality
    ), checked as (
     select *,case
      when jsonb_typeof(value)<>'string' or (value#>>'{}') !~ '^\S(.*\S)?$' then 'slug inválido'
      when occurrence>1 then 'slug repetido'
      when not (catalog ? (value#>>'{}')) then 'tecnologia desconhecida'
     end reason from candidates
    )
    select coalesce(array_agg(format('%s.technologies[%s] · %s · %s',path,ordinality-1,reason,left(value::text,120))
      order by ordinality) filter(where reason is not null),'{}'),
     coalesce(jsonb_agg(value order by (value#>>'{}') collate "C"),'[]')
    into errors,supplied from checked;
   end if;
  end if;
  new_set:=old_set;
  source:='preserved';
  if cardinality(errors)>0 then
   problems:=problems||to_jsonb(errors);
   row_data:=row_data||jsonb_build_object('action','conflict','issue',array_to_string(errors,' · '));
  elsif row_data->>'action'<>'conflict' then
   if supplied is not null and (old_set is null or p_mode='update') then
    new_set:=supplied;
    source:='explicit';
   elsif supplied is null and row_data->>'action'='create' and level_no>0 then
    new_set:=nullif(resolved->(row_data->>'parent'),'null'::jsonb);
    source:='inherited';
   elsif supplied is not null and supplied is distinct from old_set then
    row_data:=row_data||jsonb_build_object('preserved',coalesce(row_data->'preserved','[]')||'["technologies"]'::jsonb);
   end if;
  end if;
  if new_set is distinct from old_set and reserved ? (level_no||':'||(row_data->>'id')) then
   problems:=problems||jsonb_build_array(path||' · Há rascunho editorial ou pacote reservado nesta estrutura.');
   row_data:=row_data||jsonb_build_object('action','conflict','issue',problems->-1);
   new_set:=old_set;
   source:='preserved';
  end if;
  resolved:=resolved||jsonb_build_object(path,new_set);
  select coalesce(jsonb_agg(value order by value) filter(where not coalesce(old_set ? value,false)),'[]'),
         coalesce(jsonb_agg(value order by value) filter(where old_set ? value),'[]')
   into added,kept from jsonb_array_elements_text(new_set);
  select coalesce(jsonb_agg(value order by value) filter(where not coalesce(new_set ? value,false)),'[]')
   into removed from jsonb_array_elements_text(old_set);
  removals:=removals or removed<>'[]'::jsonb;
  if new_set is distinct from old_set and row_data->>'action'='unchanged' then
   row_data:=row_data||jsonb_build_object('action',p_mode);
  end if;
  result:=result||jsonb_build_array(row_data||jsonb_build_object('technology',jsonb_build_object(
   'before',old_set,'after',new_set,'source',source,'added',added,'removed',removed,'kept',kept)));
 end loop;
 select jsonb_object_agg(action,n) into totals from (
  select value->>'action' action,count(*) n from jsonb_array_elements(result) group by 1
 ) counts;
 return base||jsonb_build_object('rows',result,'counts',totals,'conflicts',problems,'hasRemovals',removals,
  'baseDocument',doc,'baseToken',base->'token',
  'token',encode(sha256(convert_to(jsonb_build_array(base->'token',p_document,catalog,result)::text,'UTF8')),'hex'));
end $$;

create function public.preview_curriculum_matrix_v2(p_mode text,p_course uuid,p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.web_presentation_admin();
 return private.curriculum_matrix_plan_v2(p_mode,p_course,p_document)-'baseDocument'-'baseToken';
end $$;

create function public.confirm_curriculum_matrix_v2(p_mode text,p_course uuid,p_document jsonb,
 p_token text,p_confirmed boolean,p_confirm_removals boolean)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
 plan jsonb; receipt jsonb; entry record; changes jsonb; level_no int; target uuid; result jsonb:='[]';
begin
 perform private.web_presentation_admin();
 if p_confirmed is distinct from true or p_token is null then raise exception 'Confirme a prévia.'; end if;
 -- Replanning after waiting for locks needs a fresh snapshot. Under REPEATABLE
 -- READ even the locked plan could still reflect an earlier selection.
 if current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'Confirme em uma nova transação READ COMMITTED e gere uma nova prévia.' using errcode='25001';
 end if;
 perform private.editorial_lock();
 lock table public.student_courses in share row exclusive mode;
 perform 1 from public.profiles where id=auth.uid() for share;
 perform private.web_presentation_admin();
 lock table public.technologies in share mode;
 lock table private.curriculum_classifications,private.curriculum_technologies in share row exclusive mode;
 plan:=private.curriculum_matrix_plan_v2(p_mode,p_course,p_document);
 if plan->>'token' is distinct from p_token then raise exception 'Gere uma nova prévia.' using errcode='40001'; end if;
 if plan->'conflicts'<>'[]' then raise exception 'Resolva os conflitos da prévia.'; end if;
 if (plan->>'hasRemovals')::boolean and (p_mode<>'update' or p_confirm_removals is distinct from true) then
  raise exception 'Confirme as remoções de tecnologias na prévia.';
 end if;
 receipt:=public.confirm_curriculum_matrix(p_mode,p_course,plan->'baseDocument',plan->>'baseToken',true);
 for entry in
  select p.value proposed,r.value actual from jsonb_array_elements(plan->'rows') with ordinality p
  join jsonb_array_elements(receipt->'rows') with ordinality r using(ordinality) order by p.ordinality
 loop
  if entry.proposed->>'path' is distinct from entry.actual->>'path' then raise exception 'Prévia inconsistente.';end if;
  changes:=entry.proposed->'technology';
  target:=(entry.actual->>'id')::uuid;
  level_no:=(entry.actual->>'depth')::int;
  if changes->'before' is distinct from changes->'after' then
   insert into private.curriculum_classifications(course_id,module_id,submodule_id,lesson_id)
    values(case when level_no=0 then target end,case when level_no=1 then target end,
           case when level_no=2 then target end,case when level_no=3 then target end)
    on conflict do nothing;
   delete from private.curriculum_technologies l using public.technologies t
    where l.depth=level_no and l.content_id=target and l.technology_id=t.id and changes->'removed' ? t.slug;
   insert into private.curriculum_technologies(depth,content_id,technology_id)
    select level_no,target,t.id from public.technologies t where changes->'added' ? t.slug;
   insert into private.curriculum_technology_history(actor,depth,content_id,previous,selection)
    values(auth.uid(),level_no,target,changes->'before',changes->'after');
  end if;
  result:=result||jsonb_build_array(entry.proposed||jsonb_build_object('id',target,'title',entry.actual->'title'));
 end loop;
 return (plan-'token'-'baseToken'-'baseDocument')||jsonb_build_object(
  'courseId',receipt->'courseId','courseTitle',receipt->'courseTitle','rows',result);
end $$;

revoke all on function private.curriculum_matrix_schema_v2(),private.curriculum_classified_rows(uuid),
 private.curriculum_matrix_plan_v2(text,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.export_technology_catalog(),public.export_curriculum_matrix_v2(uuid),
 public.preview_curriculum_matrix_v2(text,uuid,jsonb),public.confirm_curriculum_matrix_v2(text,uuid,jsonb,text,boolean,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.export_technology_catalog(),public.export_curriculum_matrix_v2(uuid),
 public.preview_curriculum_matrix_v2(text,uuid,jsonb),public.confirm_curriculum_matrix_v2(text,uuid,jsonb,text,boolean,boolean)
 to authenticated;
commit;
