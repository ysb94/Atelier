-- Extend the existing Visual workflow without making internal work an external request.
do $migration$
declare
  patch record;
  definition text;
  old_value text;
  new_value text;
begin
  for patch in select * from (values
    ('app.apply_work_request_categories()',
      $old$if new.kind='internal' then new.data:=jsonb_set(new.data,'{categoryAssignments}','[]'::jsonb); return new; end if;$old$,
      $new$if new.kind='internal' then
    if new.owner<>'design' then
      new.data:=jsonb_set(new.data,'{categoryAssignments}','[]'::jsonb);
      return new;
    end if;
    if not (new.data ? 'visualCategoryWorkflow' or new.data ? '_publishingVisualInternal') then
      -- Older clients may send the same form through ordinary self-assigned work.
      if not (new.data ? 'categoryAssignments') then
        new.data:=jsonb_set(new.data,'{categoryAssignments}','[]'::jsonb);
      end if;
      return new;
    end if;
    if old.data ? 'visualCategoryWorkflow' and old.data->'values' is distinct from new.data->'values'
      and (select array_agg(c.item->>'id' order by c.item->>'id')
        from jsonb_array_elements(old.data->'values'->'visualRequest'->'categories') c(item))
        is distinct from (select array_agg(c.item->>'id' order by c.item->>'id')
        from jsonb_array_elements(new.data->'values'->'visualRequest'->'categories') c(item)) then
      raise exception '등록된 Visual 자체 업무의 분류는 변경할 수 없습니다.' using errcode='22023';
    end if;
    -- Backfill leaves the original participant ACL and update timestamp intact.
    if new.updated_at=old.updated_at and old.status=new.status
      and new.data-'categoryAssignments'=old.data-'categoryAssignments' then
      return new;
    end if;
  end if;$new$),
    ('app.apply_work_request_categories()',
      $old$or (new.kind='request' and new.status in ($old$,
      $new$or ((new.kind='request' or new.data ? 'visualCategoryWorkflow') and new.status in ($new$),
    ('app.publish_visual_category_work(uuid,bigint,jsonb,uuid)',
      $old$and requester_id=auth.uid() and owner='design' and kind='request' for update;$old$,
      $new$and requester_id=auth.uid() and owner='design'
    and (kind='request' or app.department_work_allowed('design')) for update;$new$),
    ('app.publish_visual_category_work(uuid,bigint,jsonb,uuid)',
      $old$  perform app.save_work_request(p_id,p_revision,p_patch,p_command);$old$,
      $new$  if r.kind='internal' then
    if jsonb_typeof(p_patch->'values'->'visualRequest'->'categories') is distinct from 'array'
      or p_patch->'values'->'visualRequest'->'categories'='[]'::jsonb
      or p_patch-array['values','status','brandId']<>'{}'::jsonb then
      raise exception '등록할 Visual 업무 분류를 선택해 주세요.' using errcode='22023';
    end if;
    update public.work_requests set data=data||'{"_publishingVisualInternal":true}'::jsonb where id=p_id;
  end if;
  perform app.save_work_request(p_id,p_revision,p_patch,p_command);$new$),
    ('app.publish_visual_category_work(uuid,bigint,jsonb,uuid)',
      $old$set data=jsonb_set(data,'{visualCategoryWorkflow}',$old$,
      $new$set data=jsonb_set(data-'_publishingVisualInternal','{visualCategoryWorkflow}',$new$),
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$and owner='design' and kind='request'$old$,
      $new$and owner='design' and (kind='request' or data ? 'visualCategoryWorkflow')$new$),
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$    flow := jsonb_set(flow,array['categories',p_category],step);$old$,
      $new$    step := step - 'workStateNoticeVersion';
    if p_action='assign_worker' then
      step := (step - 'revisionRequested') || '{"workState":"queued"}'::jsonb;
    elsif p_action in ('middle_return','middle_forward') and next_state='working' then
      step := step || '{"revisionRequested":true,"workState":"queued"}'::jsonb;
    elsif p_action='submit' then
      step := step - 'revisionRequested' - 'workState';
    end if;
    flow := jsonb_set(flow,array['categories',p_category],step);$new$),
    ('app.visual_workflow_targets(public.work_requests)',
      $old$lead.supervisors,a.value->>'assigneeId' as middle$old$,
      $new$lead.supervisors,case when c.value->>'state'='assignment'
        and a.value->>'defaultManagerBackfillStepVersion'=c.value->>'version' then null
        else a.value->>'assigneeId' end as middle$new$),
    ('app.visual_workflow_targets(public.work_requests)',
      $old$      (step->>'version')::bigint
    from categories$old$,
      $new$      (case when step->>'state'='working' then coalesce(step->>'workStateNoticeVersion',step->>'version')
        else step->>'version' end)::bigint
    from categories$new$),
    ('app.sync_visual_workflow_notices()',
      $old$  with wanted as materialized$old$,
      $new$  if new.owner='design' and new.kind='internal' and new.updated_at=old.updated_at
    and old.status=new.status and new.data-'categoryAssignments'=old.data-'categoryAssignments' then
    return new;
  end if;
  with wanted as materialized$new$),
    ('app.save_work_request(uuid,bigint,jsonb,uuid)',
      $old$ patch:=p_patch; next_status:=coalesce(patch->>'status',r.status);$old$,
      $new$ patch:=p_patch; next_status:=coalesce(patch->>'status',r.status);
 if r.kind='internal' and r.data ? 'visualCategoryWorkflow'
   and (next_status<>r.status or patch ?| array['assignee','collaborators','completionResult']) then
   raise exception 'Visual 자체 업무의 진행과 배정은 분류별로 처리해 주세요.' using errcode='42501';
 end if;$new$),
    ('app.save_work_request(uuid,bigint,jsonb,uuid)',
      $old$and p_patch-'values'='{}'::jsonb)))$old$,
      $new$and p_patch-'values'='{}'::jsonb)
    or (r.kind='internal' and r.data ? 'visualCategoryWorkflow'
      and r.status in ('inProgress','waiting','completionConfirm') and p_patch-array['values','brandId']='{}'::jsonb)))$new$),
    ('app.save_work_request(uuid,bigint,jsonb,uuid)',
      $old$or (managing and r.brand_id is null)) then raise exception '브랜드를 변경할 수 없습니다.';$old$,
      $new$or (managing and r.brand_id is null)
    or (own and r.kind='internal' and r.data ? 'visualCategoryWorkflow'
      and r.status in ('inProgress','waiting','completionConfirm'))) then raise exception '브랜드를 변경할 수 없습니다.';$new$),
    ('app.delete_work_request(uuid,bigint)',
      $old$or (r.status not in ('draft','requested')$old$,
      $new$or (r.kind='internal' and r.data ? 'visualCategoryWorkflow')
    or (r.status not in ('draft','requested')$new$),
    ('app.change_visual_work_final_approval(uuid,bigint,text,text,uuid)',
      $old$  select supervisor_ids into v_ids$old$,
      $new$  if r.kind='internal' and r.data ? 'visualCategoryWorkflow' then
    raise exception 'Visual 자체 업무의 승인은 분류별로 처리해 주세요.' using errcode='42501';
  end if;
  select supervisor_ids into v_ids$new$),
    ('app.assign_work_request_category(uuid,text,uuid,bigint)',
      $old$then a||jsonb_build_object('assigneeId'$old$,
      $new$then (a-'defaultManagerBackfillStepVersion')||jsonb_build_object('assigneeId'$new$)
  ) changes(signature, old_value, new_value)
  loop
    definition := replace(pg_get_functiondef(patch.signature::regprocedure), chr(13), '');
    old_value := replace(patch.old_value, chr(13), '');
    new_value := replace(patch.new_value, chr(13), '');
    if strpos(definition,old_value)=0 or
      strpos(substr(definition,strpos(definition,old_value)+length(old_value)),old_value)>0 then
      raise exception 'Review Visual lifecycle migration boundary for %',patch.signature using detail=old_value;
    end if;
    execute replace(definition,old_value,new_value);
  end loop;
end $migration$;

-- Body edits retain the published categories and follow the existing content notice contract.
create trigger notify_visual_internal_work_content_edit after update of data on public.work_requests
for each row when (old.owner='design' and old.kind='internal' and old.data ? 'visualCategoryWorkflow'
  and old.status=new.status and old.status not in ('draft','completed','rejected','cancelled')
  and old.data->'values' is distinct from new.data->'values')
execute function app.notify_sent_visual_request_edit();

create function app.set_visual_category_work_state(
  p_request uuid,p_category text,p_work_state text,p_version integer,p_command uuid
) returns bigint
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  r public.work_requests;
  step jsonb;
  current_state text;
  supervisors uuid[];
  supervisor uuid;
begin
  select * into r from public.work_requests where id=p_request and company_id=app.permission_company_id()
    and owner='design' and data ? 'visualCategoryWorkflow' for update;
  if not found or not app.department_work_read(r.id) or not exists (
    select from public.profiles p where p.id=actor and p.company_id=r.company_id and p.status='active'
      and p.department_id=app.work_department('design')
  ) then
    raise exception 'Visual 분류 작업 상태를 변경할 권한이 없습니다.' using errcode='42501';
  end if;

  step := r.data->'visualCategoryWorkflow'->'categories'->p_category;
  perform 1 from public.work_request_settings where company_id=r.company_id and owner='design' for share;
  supervisors := app.visual_workflow_active_supervisors(r.company_id);
  supervisor := app.visual_work_final_approver(r.data->'visualCategoryWorkflow',supervisors);
  if step is null or not (
    actor::text=coalesce(step->>'workerId','')
    or exists (select from jsonb_array_elements(r.data->'categoryAssignments') a
      where a->>'categoryId'=p_category and a->>'assigneeId'=actor::text)
    or (actor=any(supervisors) and (supervisor is null or actor=supervisor))
  ) then
    raise exception '해당 분류의 작업자 또는 관리자만 상태를 변경할 수 있습니다.' using errcode='42501';
  end if;
  if exists(select from public.work_request_commands where actor_id=actor and command_id=p_command and request_id=r.id) then
    return r.revision;
  end if;
  if p_command is null or p_work_state is null or p_work_state not in ('working','paused') then
    raise exception '변경할 작업 상태를 확인해 주세요.' using errcode='22023';
  end if;
  if r.status in ('draft','completed','cancelled','rejected') or step->>'state' is distinct from 'working'
    or (step->>'version')::bigint is distinct from p_version::bigint
    or nullif(step->>'workerId','') is null then
    raise exception '분류 작업 상태가 바뀌었습니다. 다시 조회해 주세요.' using errcode='40001';
  end if;
  current_state := coalesce(step->>'workState','working');
  if not ((current_state in ('queued','paused') and p_work_state='working')
    or (current_state='working' and p_work_state='paused')) then
    raise exception '현재 단계에서는 해당 작업 상태로 바꿀 수 없습니다.' using errcode='40001';
  end if;
  -- Step version gates concurrent edits. Keep the worker notice's original version until a workflow action.
  step := step || jsonb_build_object('workState',p_work_state,'version',r.revision+1,
    'workStateNoticeVersion',coalesce(step->'workStateNoticeVersion',step->'version'));
  update public.work_requests
    set data=jsonb_set(data,array['visualCategoryWorkflow','categories',p_category],step),
      revision=revision+1,updated_at=clock_timestamp()
    where id=r.id returning revision into r.revision;
  insert into public.work_request_commands(actor_id,command_id,request_id) values(actor,p_command,r.id);
  return r.revision;
end $$;

create function public.set_visual_category_work_state(
  p_request uuid,p_category text,p_work_state text,p_version integer,p_command uuid
) returns bigint
language sql security invoker set search_path='' as $$
  select app.set_visual_category_work_state(p_request,p_category,p_work_state,p_version,p_command)
$$;

revoke all on function app.set_visual_category_work_state(uuid,text,text,integer,uuid),
  public.set_visual_category_work_state(uuid,text,text,integer,uuid) from public,anon;
grant execute on function app.set_visual_category_work_state(uuid,text,text,integer,uuid),
  public.set_visual_category_work_state(uuid,text,text,integer,uuid) to authenticated;

-- Operationally separate from schema installation. Inspect candidates before calling the writer.
create function app.visual_internal_middle_manager_backfill_candidates(
  p_include_terminal boolean default false,p_request uuid default null
) returns table(request_id uuid,category_id text,assignee_id uuid,label text,form_fields jsonb)
language sql stable set search_path='' as $$
  select r.id,c.value->>'id',person.id,c.value->>'label',c.value->'fields'
  from public.work_requests r
  join public.work_request_settings s on s.company_id=r.company_id and s.owner=r.owner
  cross join lateral jsonb_array_elements(s.categories) c
  join public.profiles person on person.id::text=c.value->>'assigneeId'
    and person.company_id=r.company_id and person.status='active'
    and person.department_id=app.work_department('design')
  -- This administrative repair runs without a JWT and is scoped to the Atelier company.
  where r.company_id='e0000000-0000-4000-8000-000000000001'::uuid
    and r.owner='design' and r.kind='internal' and r.status<>'draft'
    and coalesce(r.data->>'deleted','false')<>'true'
    and (p_request is null or r.id=p_request)
    and (p_include_terminal or r.status not in ('completed','cancelled','rejected'))
    and c.value->>'enabled'='true'
    and (
      exists (select from jsonb_array_elements(case
        when jsonb_typeof(r.data->'values'->'visualRequest'->'categories')='array'
        then r.data->'values'->'visualRequest'->'categories' else '[]'::jsonb end) selected
        where selected->>'id'=c.value->>'id')
      or exists (select from jsonb_array_elements(coalesce(r.data->'categoryAssignments','[]')) a
        where a->>'categoryId'=c.value->>'id')
      or coalesce((r.data->'visualCategoryWorkflow'->'categories') ? (c.value->>'id'),false)
      or (r.data->'values'->'visualRequest'->'categories' is null and exists (
        select from jsonb_array_elements(coalesce(r.data->'values'->'blocks','[]')) block
        where block->>'type'='text' and block->>'id'='visual-request-section:'||(c.value->>'id')
      ))
    )
    and not exists (select from jsonb_array_elements(coalesce(r.data->'categoryAssignments','[]')) a
      where a->>'categoryId'=c.value->>'id' and nullif(btrim(a->>'assigneeId'),'') is not null)
$$;

create function app.backfill_visual_internal_middle_managers(p_include_terminal boolean default false)
returns table(request_id uuid,category_id text,assignee_id uuid)
language plpgsql set search_path='' as $$
declare
  r public.work_requests;
  candidate record;
  assignments jsonb;
  new_assignment jsonb;
  position bigint;
  changes integer;
begin
  for r in select w.* from public.work_requests w
    where w.id in (select c.request_id from app.visual_internal_middle_manager_backfill_candidates(p_include_terminal) c)
    order by w.id for update
  loop
    assignments := coalesce(r.data->'categoryAssignments','[]');
    changes := 0;
    for candidate in select * from app.visual_internal_middle_manager_backfill_candidates(p_include_terminal,r.id)
      order by 2
    loop
      select ord-1 into position from jsonb_array_elements(assignments) with ordinality a(value,ord)
        where a.value->>'categoryId'=candidate.category_id order by ord limit 1;
      new_assignment := jsonb_build_object('assigneeId',candidate.assignee_id);
      if r.status not in ('completed','cancelled','rejected')
        and r.data->'visualCategoryWorkflow'->'categories'->candidate.category_id->>'state'='assignment' then
        new_assignment := new_assignment || jsonb_build_object('defaultManagerBackfillStepVersion',
          r.data->'visualCategoryWorkflow'->'categories'->candidate.category_id->'version');
      end if;
      if position is null then
        assignments := assignments || jsonb_build_array(jsonb_build_object('categoryId',candidate.category_id,
          'label',candidate.label,'formFields',candidate.form_fields,'assignedBy','','assignedAt','') || new_assignment);
      else
        assignments := jsonb_set(assignments,array[position::text],(assignments->position::int)||new_assignment);
      end if;
      changes := changes+1;
      request_id := r.id;
      category_id := candidate.category_id;
      assignee_id := candidate.assignee_id;
      return next;
    end loop;
    if changes>0 then
      update public.work_requests set data=jsonb_set(data,'{categoryAssignments}',assignments),
        revision=revision+case when r.status in ('completed','cancelled','rejected') then 0 else 1 end
      where id=r.id;
    end if;
  end loop;
end $$;

revoke all on function app.visual_internal_middle_manager_backfill_candidates(boolean,uuid),
  app.backfill_visual_internal_middle_managers(boolean) from public,anon,authenticated;

notify pgrst,'reload schema';
