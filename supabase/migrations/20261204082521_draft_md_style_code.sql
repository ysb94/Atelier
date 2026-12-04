-- Keep option validation, permissions, the parent lock, and revision handling in the existing RPC.
do $migration$
declare
  definition text := replace(
    pg_get_functiondef('app.save_draft_team_work(uuid,text,jsonb,boolean,uuid)'::regprocedure), E'\r\n', E'\n'
  );
  declaration_anchor text := '  current_revision uuid;';
  fields_anchor text := $anchor$(p_payload - fields) <> '{}'::jsonb$anchor$;
  options_anchor text := $anchor$  else
    option_type := p_payload->'type';$anchor$;
  revision_anchor text := $anchor$  select revision into current_revision from public.draft_team_work where draft_id = p_draft_id and section = p_section;$anchor$;
  upsert_anchor text := '  return query insert into public.draft_team_work(draft_id, section, payload, confirmed)';
begin
  if strpos(definition, declaration_anchor) = 0 or strpos(definition, fields_anchor) = 0
    or strpos(definition, options_anchor) = 0 or strpos(definition, revision_anchor) = 0
    or strpos(definition, upsert_anchor) = 0 then
    raise exception 'Unexpected draft team save definition';
  end if;

  definition := replace(definition, declaration_anchor, declaration_anchor || E'\n  current_style_code jsonb;');
  definition := replace(definition, fields_anchor, $fields$(p_payload - fields -
    case when p_section = 'md-options' then array['styleCode'] else array[]::text[] end) <> '{}'::jsonb$fields$);
  definition := replace(definition, options_anchor, $options$  else
    if p_payload ? 'styleCode' and (jsonb_typeof(p_payload->'styleCode') <> 'string'
      or length(p_payload->>'styleCode') > 80) then
      raise exception '스타일 코드를 확인해 주세요.' using errcode = '22023';
    end if;
    option_type := p_payload->'type';$options$);
  definition := replace(definition, revision_anchor, $revision$  select revision, payload->'styleCode' into current_revision, current_style_code
    from public.draft_team_work where draft_id = p_draft_id and section = p_section;$revision$);
  definition := replace(definition, upsert_anchor, $preserve$  -- An older client omits this key. Read the saved value under the same parent lock as the revision.
  if p_section = 'md-options' and not (p_payload ? 'styleCode') and current_style_code is not null then
    p_payload := p_payload || jsonb_build_object('styleCode', current_style_code);
    if octet_length(p_payload::text) > 131072 then
      raise exception '저장할 항목의 형식이나 용량을 확인해 주세요.' using errcode = '22023';
    end if;
  end if;
$preserve$ || upsert_anchor);
  execute definition;
end
$migration$;
