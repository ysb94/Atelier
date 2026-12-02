-- Report application-level edit conflicts as HTTP 409 through PostgREST.
-- PostgreSQL's 40001 is reserved for engine serialization failures.
do $patch$
declare
  target record;
  definition text;
  replacement text;
  anchor integer;
begin
  for target in select * from (values
    ('public.correct_warehouse_stock_row(uuid,uuid,uuid,timestamp with time zone,jsonb)', $old$raise exception '수정 가능한 재고가 바뀌었습니다. 새로고침 후 다시 확인해주세요.' using errcode = '40001';$old$),
    ('public.save_product_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb)', $old$raise exception '다른 직원이 기획안을 수정했습니다. 다시 조회해 주세요.' using errcode='40001';$old$),
    ('public.save_warehouse_stock_work(uuid,uuid,uuid,timestamp with time zone,text,jsonb)', $old$raise exception '재고가 바뀌었습니다. 목록을 다시 불러온 뒤 확인해주세요.' using errcode = '40001';$old$)
  ) as targets(signature, old_line)
  loop
    definition := pg_get_functiondef(target.signature::regprocedure);
    replacement := replace(target.old_line, '''40001''', '''PT409''');
    anchor := strpos(definition, target.old_line);
    if anchor=0 or strpos(substr(definition, anchor+length(target.old_line)), target.old_line)>0 then
      raise exception 'Review the edit conflict in % before applying this migration', target.signature;
    end if;
    execute replace(definition, target.old_line, replacement);
  end loop;
end
$patch$;
