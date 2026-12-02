-- A stale client revision is an HTTP conflict, not an engine serialization failure.
do $patch$
declare
  signature text;
  definition text;
  old_count integer;
  new_count integer;
  old_guard constant text := $old$raise exception '다른 직원이 수정했습니다. 다시 조회해 주세요.' using errcode='40001';$old$;
  new_guard constant text := replace(old_guard, '''40001''', '''PT409''');
begin
  foreach signature in array array[
    'app.china_work_order(uuid,text,text,text,uuid,timestamptz)',
    'app.apply_legacy_sample_work_order(uuid,text,text,text,uuid,timestamptz)'
  ] loop
    definition := pg_get_functiondef(signature::regprocedure);
    old_count := (length(definition) - length(replace(definition, old_guard, ''))) / length(old_guard);
    new_count := (length(definition) - length(replace(definition, new_guard, ''))) / length(new_guard);
    if old_count = 1 and new_count = 0 then
      execute replace(definition, old_guard, new_guard);
    elsif old_count is distinct from 0 or new_count is distinct from 1 then
      raise exception 'Review the China work revision guard in % before applying this migration', signature;
    end if;
  end loop;
end
$patch$;
