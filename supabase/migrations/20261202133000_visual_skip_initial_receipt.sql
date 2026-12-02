-- New publications begin at category assignment. Existing receipt records keep their original lifecycle.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.publish_visual_category_work(uuid,bigint,jsonb,uuid)',
      $old$jsonb_build_object('categories',categories,'receiptVersion',r.revision+1)$old$,
      $new$jsonb_build_object('categories',categories,'receiptVersion',r.revision+1,'receiptRequired',false)$new$),
    ('app.visual_workflow_targets(public.work_requests)',
      $old$where data->>'receivedAt' is null$old$,
      $new$where data->>'receivedAt' is null and data->'receiptRequired' is distinct from 'false'::jsonb$new$),
    ('app.list_department_work(text)',
      $old$'visualReceiptPending', case when r.owner='design' and r.status in ('requested', 'reviewing') then ($old$,
      $new$'visualReceiptPending', case
      when r.owner='design' and r.data->'visualCategoryWorkflow'->'receiptRequired'='false'::jsonb then false
      when r.owner='design' and r.status in ('requested', 'reviewing') then ($new$),
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$if not reviewing_supervisor or flow->>'receivedAt' is not null then$old$,
      $new$if not reviewing_supervisor or flow->>'receivedAt' is not null or flow->'receiptRequired'='false'::jsonb then$new$),
    ('app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
      $old$flow := flow || jsonb_build_object('approverId',actor,'receivedAt',coalesce(flow->'receivedAt',to_jsonb(now_at)));$old$,
      $new$flow := flow || jsonb_build_object('approverId',actor);
        if flow->'receiptRequired' is distinct from 'false'::jsonb then
          flow := flow || jsonb_build_object('receivedAt',coalesce(flow->'receivedAt',to_jsonb(now_at)));
        end if;$new$)
  ) as patches(signature,old_text,new_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_text,''))) <> length(patch.old_text) then
      raise exception 'Unexpected Visual receipt definition for %', patch.signature;
    end if;
    execute replace(definition,patch.old_text,patch.new_text);
  end loop;
end $migration$;
