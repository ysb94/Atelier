-- Keep the existing approval, result sharing and final completion transaction.
do $migration$
declare
  change_definition text := pg_get_functiondef('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)'::regprocedure);
  list_definition text := pg_get_functiondef('app.list_department_work(text)'::regprocedure);
  requester_review_anchor constant text := $anchor$next_state := 'requester_review';$anchor$;
  list_status_anchor constant text := $anchor$'status',r.status$anchor$;
begin
  if (length(change_definition)-length(replace(change_definition,requester_review_anchor,''))) <> length(requester_review_anchor)
    or strpos(change_definition, 'if p_action=''supervisor_approve'' then') = 0
    or (length(list_definition)-length(replace(list_definition,list_status_anchor,''))) <> length(list_status_anchor)
    or strpos(list_definition, '''visualCategoryStates''') > 0 then
    raise exception 'Unexpected Visual approval or department work list definition';
  end if;

  execute replace(change_definition,requester_review_anchor,
    $branch$next_state := case when r.requester_id=actor then 'confirmed' else 'requester_review' end;$branch$);
  execute replace(list_definition,list_status_anchor,list_status_anchor || $field$,
    'visualCategoryStates', case when r.owner='design' then (
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'state',category.step->>'state',
        'workState',case when category.step->>'workState' in ('queued','working','paused') then category.step->>'workState' end,
        'revisionRequested',case when jsonb_typeof(category.step->'revisionRequested')='boolean' then category.step->'revisionRequested' end,
        'hasReviewRound',case when jsonb_typeof(category.step->'roundId')='string'
          and nullif(category.step->>'roundId','') is not null then true end
      )) order by category.id), '[]'::jsonb)
      from jsonb_each(case when jsonb_typeof(r.data->'visualCategoryWorkflow'->'categories')='object'
        then r.data->'visualCategoryWorkflow'->'categories' else '{}'::jsonb end) as category(id,step)
      where category.step->>'state' in ('assignment','working','middle_review','supervisor_review','requester_review',
        'supervisor_revision','middle_revision','confirmed')
    ) end$field$);
end $migration$;
