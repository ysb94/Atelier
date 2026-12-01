-- Keep the installed function and ACL intact. Replies may target any visible comment.
do $patch$
declare
  definition text := replace(pg_get_functiondef('app.save_visual_work_category_content(uuid,text,uuid,text,uuid,jsonb,boolean,boolean)'::regprocedure), chr(13), '');
  parent_check constant text := replace($old$
      and parent.reply_to is null and parent.published_at is not null and parent.audience<>'result'
      and app.visual_work_category_content_visible(request,parent);$old$, chr(13), '');
  nested_check constant text := replace($new$
      and parent.id<>p_id and parent.published_at is not null and parent.audience<>'result'
      and app.visual_work_category_content_visible(request,parent);$new$, chr(13), '');
  anchor integer := strpos(definition,parent_check);
begin
  if anchor=0 or strpos(substr(definition,anchor+length(parent_check)),parent_check)>0 then
    raise exception 'Visual 댓글의 부모 검사 정의를 확인해 주세요.';
  end if;
  execute replace(definition,parent_check,nested_check);
end $patch$;
