-- Contenção reversível. Usar com a interface v1. Preserva vínculos e auditoria.
begin;
revoke execute on function public.export_technology_catalog(), public.export_curriculum_matrix_v2(uuid),
 public.preview_curriculum_matrix_v2(text,uuid,jsonb),
 public.confirm_curriculum_matrix_v2(text,uuid,jsonb,text,boolean,boolean)
 from authenticated;
commit;
