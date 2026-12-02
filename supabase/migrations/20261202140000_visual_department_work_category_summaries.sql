-- Project the same Visual categories as the detail RPC within the existing department list.
do $migration$
declare
  definition text := pg_get_functiondef('app.list_department_work(text)'::regprocedure);
  status_anchor constant text := $anchor$'status',r.status$anchor$;
begin
  if to_regprocedure('app.visual_workflow_for_request(public.work_requests)') is null
    or (length(definition)-length(replace(definition,status_anchor,''))) <> length(status_anchor)
    or strpos(definition, '''visualCategorySummaries''') > 0 then
    raise exception 'Unexpected Visual department work summary definition';
  end if;

  execute replace(definition,status_anchor,status_anchor || $field$,
    'visualCategorySummaries', case when r.owner='design' then (
      with headings as (
        select distinct on (id) id, position, label
        from (
          select substr(block.item->>'id',length('visual-request-section:')+1) as id, block.position,
            case when jsonb_typeof(block.item->'text')='string'
              then nullif(btrim(regexp_replace(block.item->>'text',' (작업 )?요청$','')),'') end as label
          from jsonb_array_elements(case when jsonb_typeof(r.data->'values'->'blocks')='array'
            then r.data->'values'->'blocks' else '[]'::jsonb end) with ordinality as block(item,position)
          where block.item->>'type'='text' and starts_with(block.item->>'id','visual-request-section:')
        ) heading
        order by id,position
      ), saved_categories as (
        select distinct on (category.item->>'id') category.item->>'id' as id, category.position,
          case when jsonb_typeof(category.item->'label')='string' then nullif(btrim(category.item->>'label'),'') end as label
        from jsonb_array_elements(case when jsonb_typeof(r.data->'values'->'visualRequest'->'categories')='array'
          then r.data->'values'->'visualRequest'->'categories' else '[]'::jsonb end) with ordinality as category(item,position)
        order by category.item->>'id',category.position
      ), middle_assignments as (
        select distinct on (assignment.item->>'categoryId') assignment.item->>'categoryId' as id, assignment.position,
          case when jsonb_typeof(assignment.item->'label')='string' then nullif(btrim(assignment.item->>'label'),'') end as label,
          case when jsonb_typeof(assignment.item->'assigneeId')='string' then nullif(assignment.item->>'assigneeId','') end as person_id
        from jsonb_array_elements(case when jsonb_typeof(r.data->'categoryAssignments')='array'
          then r.data->'categoryAssignments' else '[]'::jsonb end) with ordinality as assignment(item,position)
        order by assignment.item->>'categoryId',assignment.position
      ), steps as (
        select category.id,category.step
        from app.visual_workflow_for_request(r) as workflow(data)
        cross join lateral jsonb_each(case when jsonb_typeof(workflow.data->'categories')='object'
          then workflow.data->'categories' else '{}'::jsonb end) as category(id,step)
      ), category_ids as (
        select id from headings
        union select id from saved_categories
        union select id from middle_assignments
        union select id from steps
      )
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'categoryId',category.id,
        'categoryLabel',coalesce(saved.label,middle.label),
        'categoryFallbackLabel',heading.label,
        'state',case when steps.step->>'state' in ('assignment','working','middle_review','supervisor_review','requester_review',
          'supervisor_revision','middle_revision','confirmed') then steps.step->>'state' end,
        'workState',case when steps.step->>'workState' in ('queued','working','paused') then steps.step->>'workState' end,
        'revisionRequested',case when jsonb_typeof(steps.step->'revisionRequested')='boolean' then steps.step->'revisionRequested' end,
        'hasReviewRound',case when jsonb_typeof(steps.step->'roundId')='string'
          and nullif(steps.step->>'roundId','') is not null then true end,
        'workerId',case when jsonb_typeof(steps.step->'workerId')='string' then nullif(steps.step->>'workerId','') end,
        'middleManagerId',middle.person_id
      )) order by heading.position nulls last,saved.position nulls last,middle.position nulls last,category.id collate "C"), '[]'::jsonb)
      from category_ids category
      left join steps on steps.id=category.id
      left join headings heading on heading.id=category.id
      left join saved_categories saved on saved.id=category.id
      left join middle_assignments middle on middle.id=category.id
      where category.id ~ '^[a-zA-Z0-9_-]{1,64}$' and category.id <> 'main'
    ) end$field$);
end $migration$;
