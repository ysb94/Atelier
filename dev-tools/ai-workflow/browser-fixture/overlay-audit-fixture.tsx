import { useEffect, useRef, useState } from 'react'
import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { StudioImagePreview } from '@/features/design/StudioImagePreview'
import { HomeDayDialog } from '@/features/home/HomeDayDialog'
import { WarehouseFourSlotPrintPreview } from '@/features/logistics/WarehouseFourSlotPrintPreview'
import { HireDateScrollField } from '@/features/org/HireDateScrollField'
import { MyWorkDashboard } from '@/features/work-requests/MyWorkDashboard'
import type { StudioAsset } from '@/lib/design/styled-studio'
import '@/features/design/styled-studio.css'

const asset = { name: '검증.png', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1kAAAAASUVORK5CYII=' } as StudioAsset

export function OverlayAuditFixture() {
  const [home, setHome] = useState(false)
  const [print, setPrint] = useState(false)
  const [hireDate, setHireDate] = useState('2026-10-21')
  const [feedback, setFeedback] = useState<'loading' | 'error' | null>(null)
  const [errorKey, setErrorKey] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const nested = useRef<HTMLDialogElement>(null)
  const hireDateDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    Object.assign(window, { __overlayAudit: {
      home: () => setHome(true),
      show: () => dialog.current?.showModal(),
      nested: () => nested.current?.showModal(),
      closeNested: () => nested.current?.close(),
      close: () => dialog.current?.close(),
      feedback: (state: typeof feedback) => {
        if (state === 'error') setErrorKey(key => key + 1)
        setFeedback(state)
      },
    } })
    return () => { delete (window as any).__overlayAudit }
  }, [])
  return <section aria-label="겹침 점검 화면">
    <StudioImagePreview asset={asset} title="검증 이미지" disabled={false} selected={false} onSelect={() => {}} />
    <MyWorkDashboard initialRole="employee" />
    <button onClick={() => setPrint(true)}>검증 창고 인쇄 열기</button>
    <button onClick={() => hireDateDialog.current?.showModal()}>검증 직원 배치 열기</button>
    {print && <WarehouseFourSlotPrintPreview labels={['검증 라벨']} landscape={false}
      title="검증 창고 인쇄" unit="칸" printLabel="검증 인쇄" closeLabel="검증 인쇄 닫기" note="검증용 라벨"
      renderSheet={labels => <div>{labels.join(' ')}</div>} onClose={() => setPrint(false)} />}
    <dialog ref={hireDateDialog} aria-label="검증 직원 배치" className="m-auto h-[60vh] w-[500px] overflow-auto bg-card p-4">
      <div className="mx-auto mt-[15vh] w-[292px]">
        <HireDateScrollField label="검증 입사일" value={hireDate} min="2020-01-01" max="2026-11-30" onChange={setHireDate} />
      </div>
    </dialog>
    <WorkspaceFeedback loading={feedback === 'loading' && '검증 데이터를 불러오는 중…'}
      error={feedback === 'error' && '검증 데이터 조회 오류'} errorKey={errorKey}
      onRetry={() => setFeedback('loading')} />
    {home && <HomeDayDialog date="2026-10-21" events={[]} members={[]} examples={false} showTeam={false} onClose={() => setHome(false)} onMove={() => {}} />}
    <dialog ref={dialog} aria-label="입력 유지 점검" className="m-auto h-[80vh] w-[90vw] overflow-hidden bg-card p-4" style={{ transform: 'translateZ(0)' }}>
      <label>기존 모달 입력<input aria-label="기존 모달 입력" autoFocus defaultValue="기존 입력" /></label>
      <button onClick={() => dialog.current?.close()}>기존 모달 닫기</button>
      <dialog ref={nested} aria-label="중첩 모달 점검" className="m-auto h-[75vh] w-[85vw] overflow-hidden bg-card p-4"><input aria-label="중첩 입력" autoFocus defaultValue="중첩 입력" /></dialog>
    </dialog>
  </section>
}
