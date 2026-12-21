-- Reativar somente após validação do catálogo e da integridade das classificações.
begin;
grant execute on function public.export_technology_catalog(), public.export_curriculum_matrix_v2(uuid),
 public.preview_curriculum_matrix_v2(text,uuid,jsonb),
 public.confirm_curriculum_matrix_v2(text,uuid,jsonb,text,boolean,boolean)
 to authenticated;
commit;
