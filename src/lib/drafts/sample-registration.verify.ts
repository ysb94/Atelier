import assert from 'node:assert/strict'
import { emptyDraftInput, newColorRow } from './empty-draft'
import { attachSampleWorkOrderFile, normalizeSampleWorkOrders, sanitizeSampleWorkOrders, setLatestSampleWorkOrderShipped } from './sample-work-order'
import { receiveSample } from './sample-receipt'
import { normalizeColorSampleDone, normalizeColorSampleRounds, receiveColorSample, setColorSampleDone } from './draft-flow'
import { colorSampleLabel, finalSampleLabel, registerDraftSampleStage, sampleOrderLabel, sampleRegistrationLabel, updateDraftColorSample } from './sample-registration'

const attached = attachSampleWorkOrderFile([], {url:'data:file,first',name:'first.xlsx'}, '2026-10-20T01:00:00Z')
const shipped = setLatestSampleWorkOrderShipped(attached, true, '2026-10-21T01:00:00Z')
const orders = receiveSample(shipped, shipped[0]!.id, '중국', '2026-10-22T01:00:00Z')
const input = {...emptyDraftInput(),originCountry:'중국',nameKo:'등록 검증',sampleWorkOrders:orders}
const file = {url:'data:file,next',name:'next.xlsx'},at='2026-10-28T01:00:00Z'
const snapshot=JSON.stringify(input)
const next=registerDraftSampleStage(input,'next',file,'한국',at)
assert.equal(next.sampleWorkOrders.length,2)
assert.deepEqual(next.sampleWorkOrders[0],input.sampleWorkOrders[0])
assert.equal(next.sampleWorkOrders[1]!.shippedAt,at)
assert.equal(next.sampleWorkOrders[1]!.originCountry,'한국')
assert.equal(next.sampleWorkOrders[1]!.returnedAt,null)
assert.equal(next.sampleWorkOrders[1]!.receivedAt??null,null)
assert.equal(sampleOrderLabel(next.sampleWorkOrders[1]!),'2차 샘플')
assert.equal(next.sampleDone,false)
assert.equal(JSON.stringify(input),snapshot,'기존 기록 불변')
assert.throws(()=>registerDraftSampleStage(next,'next',file,'중국'),/실물 수령/,'대기 중인 다음 차수를 중복 등록하지 않음')
assert.throws(()=>registerDraftSampleStage(input,'final',{url:'',name:''},'중국'),/파일/)
assert.throws(()=>registerDraftSampleStage(input,'final',file,''),/샘플 진행처/)
const promotion=registerDraftSampleStage(input,'next',file,'PROMOTION [중국]',at)
assert.equal(promotion.sampleWorkOrders[1]!.originCountry,'PROMOTION [중국]')
assert.equal(promotion.sampleWorkOrders[0]!.originCountry,'중국')
const final=registerDraftSampleStage(input,'final',file,'중국',at)
const restored=normalizeSampleWorkOrders(JSON.parse(JSON.stringify(sanitizeSampleWorkOrders(final.sampleWorkOrders))))
assert.equal(restored[1]!.sampleStage,'final')
assert.equal(sampleOrderLabel(restored[1]!),'최종 샘플','재조회 후에도 최종 종류 유지')
assert.equal(finalSampleLabel(1),'최최종 샘플')
assert.equal(finalSampleLabel(2),'최최최종 샘플')
assert.equal(sampleRegistrationLabel('final', 4, 1),'최최종 샘플')
assert.equal(restored[1]!.passed,false,'최종 등록이 자동 합격 처리가 되지 않음')
assert.throws(()=>registerDraftSampleStage(input,'color',file,'중국'),/컬러 구성/)
const receivedInput={...input,colors:[{...newColorRow(),name:'블랙'},{...newColorRow(),name:'아이보리'}],specs:{...input.specs,colorsConfirmed:true}}
const color=registerDraftSampleStage(receivedInput,'color',file,'한국',at)
assert.equal(color.sampleWorkOrders[0]!.passed,false,'수령 후 판정 없이 컬러 단계 진행')
assert.equal(color.sampleDone,false,'다음 단계 등록이 기존 완료값을 바꾸지 않음')
assert.equal(color.sampleWorkOrders.length,1,'컬러 지시서를 대표 차수에 섞지 않음')
assert.equal(color.specs.colorSampleRounds!.length,1)
assert.equal(color.specs.colorSampleRounds![0]!.originCountry,'한국')
const promotionColor=registerDraftSampleStage(receivedInput,'color',file,'PROMOTION [중국]',at)
assert.equal(promotionColor.specs.colorSampleRounds![0]!.originCountry,'PROMOTION [중국]')
assert.equal(normalizeColorSampleRounds(JSON.parse(JSON.stringify(color.specs.colorSampleRounds)))[0]!.originCountry,'한국')
assert.deepEqual(color.colors.map(c=>c.name),receivedInput.colors.map(c=>c.name))
assert.ok(color.colors.every(c=>c.sampleWorkOrderUrl===file.url))
assert.throws(()=>registerDraftSampleStage(color,'color',file,'한국'),/진행 중인 컬러샘플/)
const returned={...color,specs:{...color.specs,colorSampleRounds:receiveColorSample(color.specs.colorSampleRounds!,color.specs.colorSampleRounds![0]!.id,'한국',at)}}
const editableColor=updateDraftColorSample(color,color.specs.colorSampleRounds![0]!.id,{file:{url:'file:updated',name:'new.pdf'},country:'중국'})
assert.equal(editableColor.colors[0]!.sampleWorkOrderUrl,'file:updated')
assert.equal(editableColor.specs.colorSampleRounds![0]!.originCountry,'중국')
assert.equal(color.specs.colorSampleRounds![0]!.url,file.url,'기존 파일 불변')
assert.throws(()=>updateDraftColorSample(returned,returned.specs.colorSampleRounds![0]!.id,{country:'중국'}),/미발송/)
const secondColor=registerDraftSampleStage(returned,'color',{url:'data:file,color2',name:'color2.xlsx'},'중국')
assert.equal(secondColor.specs.colorSampleRounds!.length,2)
assert.equal(secondColor.specs.colorSampleRounds![0]!.originCountry,'한국')
assert.equal(secondColor.specs.colorSampleRounds![1]!.originCountry,'중국')
assert.equal(sampleRegistrationLabel('color',3,1,2),'2차 컬러샘플','다음 컬러샘플은 저장된 차수에 연동')
assert.equal(colorSampleLabel(secondColor.specs.colorSampleRounds![1]!.round),'2차 컬러샘플')
assert.equal(secondColor.specs.colorSampleRounds![0]!.url,file.url,'다음 컬러 등록이 이전 파일을 덮어쓰지 않음')
const localFinal=registerDraftSampleStage(input,'final',{url:'data:file,final1',name:'final1.xlsx'},'한국',at)
const receivedFinal={...localFinal,sampleWorkOrders:receiveSample(localFinal.sampleWorkOrders,localFinal.sampleWorkOrders.at(-1)!.id,'한국')}
const finalAgain=registerDraftSampleStage(receivedFinal,'final',{url:'data:file,final2',name:'final2.xlsx'},'중국')
const reloadedFinals=normalizeSampleWorkOrders(JSON.parse(JSON.stringify(sanitizeSampleWorkOrders(finalAgain.sampleWorkOrders))))
assert.deepEqual(reloadedFinals.map(order=>sampleOrderLabel(order,reloadedFinals)),['1차 샘플','최종 샘플','최최종 샘플'])
assert.equal(reloadedFinals[1]!.url,'data:file,final1')
assert.equal(reloadedFinals[2]!.url,'data:file,final2')
const legacyInput={...receivedInput,sampleDone:true,sampleWorkOrders:orders.map(o=>({...o,receivedAt:null,passed:true,passedAt:at}))}
const legacyNext=registerDraftSampleStage(legacyInput,'next',file,'한국',at)
assert.equal(legacyNext.sampleDone,true,'과거 완료값 보존')
assert.deepEqual(legacyNext.sampleWorkOrders[0],legacyInput.sampleWorkOrders[0],'과거 기록 날짜와 판정값 보존')
assert.equal(legacyNext.sampleWorkOrders[1]!.passed,false)
assert.equal(registerDraftSampleStage(legacyInput,'color',file,'중국',at).specs.colorSampleRounds!.length,1,'과거 완료 기록도 진행 가능')
assert.throws(()=>registerDraftSampleStage({...receivedInput,sampleWorkOrders:shipped},'color',file,'중국'),/실물 수령/)
assert.equal(colorSampleLabel(0), '컬러 샘플')
const legacyColors = normalizeColorSampleRounds([{ id: 'color-sheet', round: 0, url: '', originCountry: '중국', legacyTransfer: { state: 'received', assigneeName: '담당자' } }])
const colorOnly = { ...receivedInput, sampleWorkOrders: [], specs: { ...receivedInput.specs, colorSampleRounds: legacyColors } }
assert.throws(() => registerDraftSampleStage(colorOnly, 'next', file, '중국'), /실물 수령/, '이관 컬러가 일반 차수의 수령 요건을 바꾸지 않음')
assert.throws(() => registerDraftSampleStage(colorOnly, 'color', { url: '', name: '' }, '중국'), /파일/, '새 컬러 작업지시서 파일은 필수')
assert.throws(() => registerDraftSampleStage({ ...colorOnly, colors: [] }, 'color', file, '중국'), /컬러 구성/, '기존 컬러 구성 확인 유지')
const fileAfterLegacy = registerDraftSampleStage(colorOnly, 'color', file, '한국', at)
const mergedColorRounds = normalizeColorSampleRounds(JSON.parse(JSON.stringify(fileAfterLegacy.specs.colorSampleRounds)))
assert.deepEqual(mergedColorRounds.map(round => round.round), [0, 1], '이관 기록 뒤 첫 실제 차수는 1부터')
assert.deepEqual(mergedColorRounds[0], legacyColors[0], '시트 이관 기록을 등록 후에도 유지')
assert.equal(mergedColorRounds[1]?.url, file.url)
assert.equal(mergedColorRounds[1]?.originCountry, '한국')
assert.equal(mergedColorRounds[1]?.legacyTransfer, undefined)
const continueRealColor = { ...fileAfterLegacy, specs: { ...fileAfterLegacy.specs, colorSampleRounds: receiveColorSample(mergedColorRounds, mergedColorRounds[1]!.id, '한국', at) } }
assert.deepEqual(registerDraftSampleStage(continueRealColor, 'color', file, '한국', at).specs.colorSampleRounds?.map(round => round.round), [0, 1, 2])
assert.throws(() => updateDraftColorSample(colorOnly, 'color-sheet', { file }), /미발송/, '이관 기록에 실제 파일을 덮어쓰지 않음')

const navy = receivedInput.colors[0]!.id
const ivory = receivedInput.colors[1]!.id
const firstColorId = returned.specs.colorSampleRounds![0]!.id
const partiallyChecked = { ...returned, specs: { ...returned.specs, colorSampleDone: { [firstColorId]: [navy, 'removed-color'] } } }
const nextColorRequest = registerDraftSampleStage(partiallyChecked, 'color', file, '한국', at)
const nextColorId = nextColorRequest.specs.colorSampleRounds!.at(-1)!.id
assert.deepEqual(nextColorRequest.specs.colorSampleDone?.[firstColorId], [navy, 'removed-color'], '이전 회차 표시 기록 유지')
assert.deepEqual(nextColorRequest.specs.colorSampleDone?.[nextColorId], [navy], '기존 완료색만 다음 회차에 전달')
assert.ok(!nextColorRequest.specs.colorSampleDone?.[nextColorId]?.includes(ivory))
const receivedNextColor = { ...nextColorRequest, specs: { ...nextColorRequest.specs,
  colorSampleRounds: receiveColorSample(nextColorRequest.specs.colorSampleRounds!, nextColorId, '한국', at),
  colorSampleDone: setColorSampleDone(nextColorRequest.specs.colorSampleDone, nextColorId, navy, false) } }
const afterReviewRequest = registerDraftSampleStage(receivedNextColor, 'color', file, '한국', at)
const afterReviewId = afterReviewRequest.specs.colorSampleRounds!.at(-1)!.id
const afterReloadDone = normalizeColorSampleDone(JSON.parse(JSON.stringify(afterReviewRequest.specs.colorSampleDone)))
assert.deepEqual(afterReloadDone[nextColorId], [], '재검수로 모두 해제한 회차는 명시적 빈 목록 유지')
assert.deepEqual(afterReloadDone[afterReviewId], [], '이전의 오래된 완료색을 재요청할 때 복원하지 않음')
assert.deepEqual(afterReloadDone[firstColorId], [navy, 'removed-color'], '최신 회차 해제가 과거 표시를 지우지 않음')
for (const round of [2, 3]) {
  const transferred = normalizeSampleWorkOrders([{ id: `old-${round}`, round, legacyTransfer: { state: 'received', assigneeName: '담당자' } }])
  const transferInput = { ...input, sampleWorkOrders: transferred }
  assert.throws(() => registerDraftSampleStage(transferInput, 'next', { url: '', name: '' }, '중국', at), /파일/)
  const registered = registerDraftSampleStage(transferInput, 'next', file, '중국', at)
  const persisted = normalizeSampleWorkOrders(JSON.parse(JSON.stringify(sanitizeSampleWorkOrders(registered.sampleWorkOrders))))
  assert.deepEqual(persisted.map(order => order.round), [round, round + 1])
  assert.deepEqual(persisted[0]!.legacyTransfer, transferred[0]!.legacyTransfer)
  assert.equal(persisted[0]!.receivedAt, null)
  assert.equal(persisted[0]!.passed, false)
  assert.equal(persisted[1]!.url, file.url)
  assert.equal(persisted[1]!.legacyTransfer, undefined)
}
console.log('sample-registration: 차수·최종·컬러 분리, 저장·재조회, 국가·기존 기록 보존, 미수령·중복·무파일 차단 통과')
