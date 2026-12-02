-- Extend worker assignment without granting another supervisor's review permissions.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$if actor is distinct from middle or state not in ('assignment','working') then$old$,
      $new$if (actor is distinct from middle and not coalesce(actor=any(supervisors),false))
          or not coalesce(state in ('assignment','working'),false) then$new$, 1),
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$해당 분류의 중간 관리자만 작업자를 배정할 수 있습니다.$old$,
      $new$Visual 총괄 관리자 또는 해당 분류의 중간 관리자만 작업자를 배정할 수 있습니다.$new$, 1),
    ('app.get_visual_workflow_review(uuid,text)',
      $old$view_role text;$old$,
      $new$view_role text;
  can_assign_worker boolean;$new$, 1),
    ('app.get_visual_workflow_review(uuid,text)',
      $old$if view_role is null or not coalesce((r.data->'visualCategoryWorkflow'->'categories') ? p_category,false) then$old$,
      $new$can_assign_worker := coalesce(
    actor=any(app.visual_workflow_active_supervisors(r.company_id))
    and r.status not in ('completed','cancelled','rejected')
    and (r.kind='request' or projected is null)
    and r.data->'visualCategoryWorkflow'->'categories'->p_category->>'state' in ('assignment','working')
    and (app.work_request_read(r.id) or app.department_work_read(r.id)), false);
  if view_role is null and can_assign_worker then
    return jsonb_build_object('role','assignment','result',null,'entries','[]'::jsonb,'assignments','[]'::jsonb,
      'canAssignWorker',true);
  end if;
  if view_role is null or not coalesce((r.data->'visualCategoryWorkflow'->'categories') ? p_category,false) then$new$, 1),
    ('app.get_visual_workflow_review(uuid,text)',
      $old$'reviewRounds',true$old$,
      $new$'reviewRounds',true,'canAssignWorker',can_assign_worker$new$, 3)
  ) as patches(signature,old_text,new_text,expected)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_text,''))) / length(patch.old_text) <> patch.expected then
      raise exception 'Unexpected Visual workflow definition for %', patch.signature;
    end if;
    execute replace(definition,patch.old_text,patch.new_text);
  end loop;
end $migration$;
