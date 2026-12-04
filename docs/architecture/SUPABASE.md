# Supabase 데이터 아키텍처 원칙

## 기획안 MD 스타일 코드와 신규 SKU 생산 단가

- 2026-12-04 통합 배포에서 `20261204070000_draft_issued_style_prices.sql`과 `20261204082521_draft_md_style_code.sql`을 공유 Atelier DB에 적용했다. 서버 이력은 각각 `20261204090905`, `20261204090914`다.
- 신규 SKU의 단가는 컬러 UUID와 확정 PRICE를 사용한다. 재확정은 기존 SKU 단가를 보존한다. MD 스타일 코드는 옵션 행에 저장하며 구버전의 옵션 저장과 새 화면의 명시적인 코드 지우기를 지원한다.
- 두 기능의 격리 DB 검증을 통과했다. 운영 적용 후 기존 함수의 권한과 보안 설정이 일치하고 신규 내부 단가 필드 함수는 인증 역할에서 직접 실행할 수 없는 것을 확인했다.

## 브랜드 추가 및 표시 순서 담당 권한

- 2026-12-04 사용자 승인 후 `20261204073957_brand_creation_order_permission.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261204074146`이다. 회사 범위의 `brand.create_order`를 지정받은 활성 직원은 같은 회사의 브랜드를 추가하고 순서를 저장할 수 있다. 기존 브랜드 생성·수정·삭제 정책은 유지한다.
- 화면은 로그인 계정의 지정 권한을 조회한다. 공유 DB에서 지정 계정 세 곳으로 추가와 순서 저장을 각각 확인하고 시험 변경을 롤백했다. 기존 관리자 권한이 없는 계정의 브랜드 삭제는 차단됐으며 기존 브랜드 데이터와 권한 정책은 적용 전후 일치했다.

## 중국 출고 납품서 기기 간 동기화

- 2026-12-04 사용자 승인 후 `20261204063500_china_shipment_documents.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261204064049`다. 개인 납품서 원본은 회사·실제 로그인 계정·파일 UUID로 구분한다. 활성 중국 업무 역할은 자신의 목록·상세·저장 RPC를 사용하고, 비로그인과 직접 테이블 접근은 차단한다.
- 초안·합포장과 SD 이력을 리비전과 함께 원자적으로 저장한다. 두 기기가 동시에 저장하면 오래된 리비전을 `PT409`로 거절한다. 격리 DB에서 최초 저장, 발행·정정·제외·확정과 경쟁 요청을 검증했다. 기존 브라우저 문서는 같은 계정으로 원본 브라우저에서 열 때 동일 파일의 서버 기록이 없는 경우 이동한다.
- 공유 DB 적용 직후 새 테이블의 문서는 0건이었다. 기존 중국 업무 권한 판정 함수는 적용 전후 정의가 일치했다. 실제 활성 중국 업무 계정의 인증 역할로 목록 조회와 타 회사 차단을 확인했다. 웹에서는 개발 화면과 `test`의 출고 파일에서 이 저장 경로를 사용한다.

## 재고·기획안 저장 충돌 시 Data API 재시도

- 2026-12-02 사용자 승인 후 공유 DB에 `20261202035808_pt409_save_conflicts.sql`을 적용했다. 재고 작업 저장, 재고 행 수정, 기획안 저장의 오래된 버전 검사는 HTTP 409에 대응하는 `PT409`를 반환한다. 같은 안내 문구와 저장·검증 흐름을 사용한다.
- 격리 DB에서 운영 함수 정의로 세 충돌을 직접 실행했다. 오류 코드 외 함수 정의, 권한, 소유자, 보안 설정, 테스트 데이터가 일치했다. 운영에서 같은 세 함수의 적용 전후 정의와 권한을 대조했다. 기존 함수 원본은 `docs/backups/pt409-save-conflicts-before-20261202.json`에 보관한다.
- 적용 직후 기존 재시도 연결 7개는 이미 사라져 있었다. 같은 Postgres 부팅 세션에서 새 대상 `40001` 로그와 별도 연결 종료가 0건이었다. 12:58:33~12:59:58 KST 전체 롤백은 1건 증가했다. 조치 전 CPU는 약 96%, 13:00 대시보드 표시값은 15.66%였다. 컴퓨트는 Medium이다. [Supabase의 40001 재시도 문제](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)

## 회사 부서와 업무 파트

- 2026-11-30 승인 후 `20261130061045_member_department_assignment_batch.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261130061228`이다. 멤버 배치 편집의 저장 함수는 호출자 권한과 기존 직원 정책으로 소속 변경을 한 트랜잭션에 저장한다. 실제 인증 역할로 존재하지 않는 직원 저장이 차단되는 것을 확인했으며, 성공 및 충돌 시 전체 롤백은 격리 DB에서 검증했다. 적용 전후 프로필·부서·프로필 정책이 일치한다.
- 2026-11-30 승인 후 `20261130053821_department_work_parts.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261130054241`이다. 기획팀 BAG·APPAREL의 조직 표시 정보를 기존 부서 행에 추가했다.
- 업무 파트 저장은 같은 회사의 조직 관리자로 제한한다. 부서 원본의 사용 상태는 기존 부서 관리자 권한으로 바꾼다. 실제 인증 관리자 역할로 파트 추가와 기존 BAG의 표시명 변경을 검증한 뒤 롤백했다. 적용 전후 부서 기본값, 직원 소속, 부서 승인자 연결, 기존 부서 정책을 대조했다. 운영 화면 배포는 별도다.

## My home 내 업무 통합 목록

- 2026-11-30 사용자 승인 후 `20261126115127_my_home_related_work.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261130040428`이다. 개인 카드와 4개 부서의 피드백 대기·본인이 지시한 업무를 기존 권한으로 읽는 내부 조회와 공개 invoker 함수만 추가했다. 일반 직원의 조회와 비활성·익명 차단, 기존 관련 함수·표 권한·RLS 보존을 확인했다. 기준·상세 연결·검증은 [내 업무 통합 목록](MY_HOME_RELATED_WORK.md)을 따른다.

## 회의·업무 알림 조회 최적화

- 2026-11-26 사용자 승인 후 `20261126062000_meeting_notice_context.sql`과 `20261126063000_reuse_holiday_notice_audiences.sql`을 공유 Atelier DB에 `20261126063414`로 적용했다. 회의 알림 조회는 인증 직원의 기존 초대·회차 권한을 따른다. 주말근무 알림은 같은 조회 안에서 직원·수신 역할별 권한 판정을 재사용한다.
- 일반 직원 7명과 비활성 직원 1명의 인증 역할로 회의 초대·읽음·참석 상태·시작 일정과 업무 알림 응답을 적용 전후 대조했다. 두 신규 함수의 인증 실행 권한과 익명 차단, 기존 함수의 실행 권한을 확인했다. 롤백에 사용할 원본 주말근무 함수는 `docs/backups/meeting-work-notice-read-optimization-pre-20261126.sql`에 보관했다. 이번 적용은 공유 DB에 한정된다.

## 중국 출고 ALL PRODUCT 기존 품번 이관

- 2026-12-03 사용자 승인 후 `20261202151000_china_outbound_purchase_products.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261202154158`이다. 회사·브랜드별 출고 품목 저장과 중국 업무 역할의 목록·사진 조회만 활성화했다. 신규 발주 전송은 아래 12월 4일 적용 기록을 따른다.
- E&J의 기존 관리표에서 품번 1,257개를 이관했다. 마스마룰즈 1,163개는 전체 상품과 일치했고, 보야통 94개는 원래 품번을 유지해 확인 대기로 표시했다. 중국명과 컬러명을 이어 저장한 123개와 빈값 1,134개가 원본과 일치했다.
- 실제 인증 역할에서 품번 1,257개와 중국어 이름 123개를 조회했다. 비로그인 및 직접 테이블 읽기·쓰기는 차단했다. 이관으로 생성된 전송 기록은 0개였으며, 기존 전체 상품·기획안·수량 확정 기록의 건수와 대조용 해시가 적용 전후 같았다.

## 중국 출고 ALL PRODUCT 공장 및 상품 입력값

- 2026-12-03 사용자 승인 후 `20261202160500_china_outbound_purchase_settings.sql`과 `20261202160600_china_outbound_initial_factories.sql`을 공유 Atelier DB에 한 번에 적용했다. 서버 적용 번호는 `20261202162026`이다. E&J의 초기 공장 광저우 가방, 광저우 지갑, 이우, 선배, 로우를 등록했다.
- 실제 인증 중국 업무 권한으로 공장 추가·수정·삭제, 품번의 중국어 이름·박스 수량 두 칸·복수 공장 지정, 저장 후 재조회를 확인했다. 사용 중인 공장 삭제와 오래된 버전 덮어쓰기도 차단했다. 검증용 변경은 롤백했다.
- 기존 품번 1,257개와 중국어 이름 123개, 신규 발주 전송 이력의 적용 전후 건수와 대조용 해시가 일치했다. 새 품목 설정과 공장 연결은 빈 상태로 시작한다. 추가된 저장 함수는 인증된 중국 업무 역할과 회사·브랜드 범위에서 사용한다. 신규 발주 전송의 별도 적용 내역은 아래에 기록했다.

## 중국 신규 발주 수량 확정 및 전송

- 2026-12-04 사용자 승인 후 `20261202152000_china_outbound_purchase_send.sql`을 공유 Atelier DB에 적용했다. 서버 이력 번호는 `20261204091849`다.
- 실제 기획안 편집자가 최신 중국팀 단가를 확정하고 **확정 및 전송**을 선택하면 수량 확정, 컬러별 SKU와 사내 상품 데이터 등록, 중국 출고작업 ALL PRODUCT 연결이 한 트랜잭션에서 처리된다. 기존 회사·브랜드·기획안 편집 권한과 확정 리비전을 확인한다.
- 격리 DB에서 신규 상품 생성과 단가 저장, 출고 목록 연결, 중복 요청, 권한 분리, 중간 오류 롤백을 검증했다. 공유 DB에서는 출고 품목 1,257개와 대조용 해시, 신규 발주 이력 0건, 기존 권한 및 SKU 발급 함수가 적용 전후 일치했다.
- **확정 및 전송** 버튼은 기존 개발 빌드에서 제공한다.

## 중국팀 샘플 작업지시서 묶음

- 1차·추가·최종·컬러샘플의 작업지시서 한 건에 AI·PDF·이미지 등 파일을 합쳐 10GB까지 첨부한다. 회차별로 비공개 `sample-work-orders` 버킷에 저장하고 기획안에는 묶음 참조만 둔다. 작업지시서 버킷과 프로젝트 공통 업로드 상한은 10,000,000,000바이트 이상이어야 한다.
- 첨부는 청크 단위로 SHA-256을 계산하고 TUS로 이어 올린다. 등록은 서버의 파일 크기와 해당 회차의 저장 경로를 검사하고 기존 샘플 회차 저장과 함께 묶음 버전을 확정한다. 전체 받기는 크기와 SHA-256을 검사하며 ZIP을 만든다. 100 MiB를 넘는 묶음은 저장 경로 선택 기능을 지원하는 브라우저에서 ZIP64 스트림을 파일에 저장한다. 그 기능이 없는 브라우저에서는 첨부를 각각 다운로드한 뒤 받기를 확인한다. 이름이 겹치면 ZIP 안의 이름에 번호를 붙인다.
- 기존 묶음 흐름은 총괄과 담당자 각각의 전체 묶음 받기를 기록한다. 미리보기와 개별 다운로드는 별도 읽기 동작이다.
- `20261125100000_sample_work_order_packs.sql`을 2026-11-25 사용자 승인 후 공유 Atelier DB에 적용했다. Supabase 적용 이력에는 `20261125084630`으로 기록됐다. 기존 단일 첨부와 받기 기록은 그대로 조회할 수 있고, 묶음 수령에는 최신 버전 전용 API를 사용한다.
- 적용 전 `docs/backups/sample-work-order-packs-pre-20261125.xlsx`에 관련 기획안 기록과 함수·권한을 백업했다. 적용 전후 기획안 샘플 기록과 기존 Storage 정책이 일치했고, 비공개 버킷과 인증 전용 RPC 권한을 확인했다. 배정·발송·수정본 재수령은 `node scripts/verify-china-assigned-work-orders.mjs`로 격리 검증한다.
- `20261125100001_sample_work_order_attachment_capacity.sql`의 버킷 10GB와 등록 검증을 2026-11-25 사용자 승인 후 공유 DB에 적용했다. Supabase 적용 이력은 `20261125093746`이다. 적용 전후 기존 작업지시서, 첨부 12개, Storage 정책과 다른 버킷 설정이 일치했다. 프로젝트 공통 상한과 사이트 배포는 별도로 확인한다. 브라우저 검증은 `node scripts/verify-sample-work-order-capacity-browser.mjs`를 사용한다.
- `20261130064720_china_sample_workflow.sql`은 첫 회차에서 정한 담당자를 같은 기획안의 후속 샘플과 컬러샘플에 이어서 지정한다. 담당자를 바꾸면 발송 전 회차와 이후 회차를 넘기고 발송한 회차의 담당자는 보존한다. 담당자가 더 이상 배정 대상이 아니면 지시서를 관리자 배정 대기로 보낸다.
- 같은 회차에 수정본이 올라오면 묶음 이력을 보관하고 새 파일 버전의 관리자 확인과 담당자 받기를 시작한다. 관리자는 발송·수령 후에도 해당 버전을 확인할 수 있다. 담당자는 최신 파일을 받으면 제작 및 발송을 진행한다. 알림은 수신자와 이벤트별로 읽음을, 버전별로 처리 시각을 기록한다. 기획안은 진행 상태를, 중국팀 관리자는 진행 상태와 관리자 미확인을 조회한다.

## 내 업무 피드백 알림

- `20261125065330_personal_work_feedback_notifications.sql`을 2026-11-25 승인 후 공유 DB에 `20261125065439`로 적용했다. 새 제출 API는 수신자 본인만 볼 수 있는 알림을 한 건 생성하고, 기존 제출 API는 채팅으로 알린다. 읽음과 승인·수정 요청 결과는 별도로 보관한다. 퇴사 인계 이후의 작업 권한과 기존 업무·채팅 기록, 기존 함수 실행 권한을 적용 전후 대조했다.

## 직원 퇴사 처리

- `20261125032510_employee_departure_handover_inbox.sql`은 남은 인계가 있는 퇴사 건을 종합 알림과 `My home → 승인할 신청`에 연결한다. 기존 통합 승인자 중 근태·야근 담당을 우선하고, 주 승인자가 퇴사했거나 비활성이면 활성 대체 승인자를 사용한다. 수신자가 없으면 운영지원의 인계 화면에 미지정 상태가 표시된다.
- 같은 서버 읽음 기록을 공유하며, 후임을 정한 항목만 저장한다. 승인 설정과 부서 업무는 각 기능의 지정 권한을 확인한다. 수신자에게 지정 권한이 없으면 후임 추천을 저장하고 지정 권한자가 확인할 때까지 처리 필요 상태를 유지한다. 후임 미정 항목과 이전 인계 이력은 저장 후에도 조회할 수 있다.

- 2026-11-25 사용자 승인 후 `20261125023152_employee_departure.sql`을 공유 Atelier DB에 적용했다. 원격 마이그레이션 번호는 `20261125030145`다. 운영지원의 퇴사 확정은 기존 직원 계정 관리와 권한 지정 관리 권한을 모두 확인한다. Auth의 본인 로그인 세션과 OAuth·비밀번호 인증 이력을 서버에서 대조한다. 부서 승인 담당을 옮길 때는 기존 조직 편집 권한도 확인한다.
- 확정 시 명부 퇴사일, 프로필 정지, 지정 권한·브랜드 멤버십·이전 역량·특수 담당 회수, Auth 로그인 금지와 전체 세션 종료를 같은 트랜잭션에서 처리한다. 동일한 Supabase Auth 사용자를 공유하는 앱의 세션도 종료 대상이다. 이미 열린 Atelier 화면은 본인만 읽을 수 있는 퇴사 신호를 받으면 로그인 화면으로 돌아간다. 과거 출퇴근, 완료 업무와 권한 변경 이력은 보존한다.
- 진행 중 내 업무, 보낸 작업 요청, 부서별 작업 요청 배정과 Visual 담당 설정, 부서 승인 담당에 각각 후임자를 선택할 수 있다. 후임 미정으로 확정한 건은 `퇴사 → 인계 관리`에서 마무리한다. 퇴사자가 진행 중이던 업무 타이머는 확정 시 종료한다. 완료된 카드는 원래 관계를 유지하고, 진행 중 개인 카드의 등록자도 보존한다. 중국팀 작업지시서와 회의 주최, 기획안 소유권은 각 기능에서 관리한다.
- 적용 전후 Auth 필드와 세션·갱신 토큰 구조, 기존 내 업무 함수의 소유자·실행 권한, 새 함수의 인증 범위와 퇴사 신호 RLS를 확인했다. 퇴사 처리·신호는 0건이며 기존 기능 권한과 승인자 지정은 일치했다. 같은 시기에 별도 신규 가입 승인·명부 업데이트가 있었다. 증거는 `docs/backups/employee-departure-20261125-pre-apply.json`과 `docs/backups/employee-departure-20261125-verification.json`에 보관했다. `npm run verify:employee-departure`는 격리 환경에서 세션 회수, 권한, 승계, 재시도, 오류 롤백을 확인한다.

- 2026-11-20 사용자 승인 후 연차 안내 본인 확인의 전환 오판 수정안 `20261120090000_leave_notice_self_session.sql`을 **공유 DB에 적용했다**. 서버 적용 번호는 `20261119173749`다. 기존에는 같은 직원을 대상으로 종료되지 않은 전환 감사 기록이 하나라도 있으면 직원 본인의 별도 Google 로그인도 차단했다. 기존 기본·추가/생일 안내 기록 함수 2개에서 현재 `session_id`의 소유자와 Auth 서버의 AMR(`oauth`/`password`)을 확인하도록 바꿨다. 관리자 직원 전환의 magic link/OTP 세션은 감사 종료 후에도 대리 확인할 수 없으며 사용자 메타데이터·브라우저 전환 표시를 서버 판단 근거로 쓰지 않는다. 현재 사이트의 로그인 방식은 Google OAuth와 개발자 비밀번호이며, 다른 로그인 방식을 추가할 때는 본인 확인 기준도 함께 검토한다.
- 이 수정은 기존 안내·확인 시각·전환 감사·직원·잔여·정책·실행 권한을 일괄 변경하지 않는다. 선행 열람과 최초 확인 세션/시각 보존을 유지하며, 기존 서버 함수 본문이 준비한 기준과 다르면 적용을 중단한다. `npm run verify:leave-notice-self-session`은 격리 DB에서 기존 오류, 본인/대리 세션 분리, 타인·타사·비활성·익명·위조 메타데이터 차단과 안내 화면의 확인/재시도·미리보기 제한을 검증한다. 실사용자의 확인을 대신 기록하지 않으며 사이트 배포는 별도다.
- 적용 전후 함수 원본·검증 자료는 Git 제외 대상인 `docs/backups/leave-notice-self-session-apply-before-20261120.json`과 `leave-notice-self-session-verification-20261120.json`에 보관했다. 설치한 본문 2개가 준비안과 일치하며 공개 래퍼·소유자·실행 권한·RLS는 동일하다. 실제 Auth의 본인 OAuth·전환 OTP·타인/없는/잘못된 세션을 인증 역할로 대조한 36건의 서버 판정 검증이 통과했다. 존재하지 않는 안내 ID를 사용하고 검증 트랜잭션은 롤백해 직원의 읽음·열람·본인 확인을 대신 남기지 않았다. 직원·명부·연차 부여·안내·감사 기록 해시가 일치하고 신규 보안 진단 항목도 없었다. 기존 미종료 전환 2건과 본인 미확인 안내는 유지했다. test·main 화면은 배포하지 않았다.

- 2026-11-16 사용자 승인 후 `20261116062854_warehouse_popular_locations.sql`을 공유 DB에 적용했다. 같은 브랜드의 물류 권한으로 인기상품 자리번호 목록을 공유하고, 버전이 오래된 수정은 차단한다. 상품 목록은 현재 창고 재고에서 조회한다.
- 2026-11-19 사용자 승인 후 `20261119020309_warehouse_popular_product_list.sql`을 공유 DB에 적용했다. 같은 설정 행의 `product_entries`에 인기상품을 저장하며 자리와 상품 목록은 같은 버전을 사용한다. 실제 인증 역할로 같은 브랜드 직원 두 명의 저장·재조회, 오래된 버전 차단, 기존 자리 전용 화면의 상품 목록 보존과 권한 없는 계정·익명 접근 차단을 검증하고 시험 변경을 롤백했다. 기존 자리 데이터·정책·자리 정리 함수와 보안 진단 항목을 적용 전후 대조했다. 화면은 입력한 자리의 재고 조회를 재사용해 M번호 또는 정확한 상품명으로 배치 여부를 비교하고, 조회 중이거나 실패하면 미배치 확정을 보류한다.
- 인기상품 화면은 창고 정리의 저장된 월별 출고 자료에서 하루 출고 박스 수 내림차순 상위 20행을 자동으로 표시한다. 두 화면의 출고 기준 월을 공유하며 기본은 한국시간 기준 전월이다. 같은 계산식(월 출고 수량 ÷ 월 일수 ÷ 현재 박스창고·출고창고의 해당 상품 최대 박스당 수량)을 사용하고 박스당 수량이 없는 행은 순위에서 제외한다. 계산용 재고는 상품명·박스당 수량·구역만 조회하고 두 화면이 조회 캐시를 공유한다.
- 상위 상품은 M번호·상품명·하루 박스 수·첫 번째 창고 위치로 표시한다. 위치는 해당 M번호만 묶음 조회하고 기존 사용 우선순위·입고일 정렬을 따른다. 상품명이 여러 SKU와 겹치거나 M번호가 없으면 확인 필요로 남기고 배치 집계에서 제외한다. 수량 0은 현재 위치에서 제외한다. 자리번호 저장은 기존 설정과 버전 검사를 유지하며 과거 수동 상품 목록을 덮어쓰지 않는다. 이 화면 변경에 새 DB 구조·권한 변경은 없다.
- 창고 정리의 `M번호 없는 상품` 탭은 현재 재고 세트의 박스창고·빈 M번호 행을 서버에서 제한해 조회한다. 원본 M번호가 있는 미연결 상품, 소진 재고와 가상 빈 자리는 제외하고 수량 미확인 행은 보존한다. 같은 상품도 위치마다 별도 행으로 상품명·위치·박스·낱개·총 수량·입고일을 표시하며 검색과 페이지 나누기를 지원한다. 탭을 열 때만 기존 브랜드·물류 조회 권한으로 읽으며 DB 구조나 권한을 추가하지 않는다.

- 2026-11-19 사용자 승인 후 `20261119083748_warehouse_room_list_folder_delete.sql`을 공유 DB에 적용했다. 물류·브랜드 조회 권한이 있는 등록자만 폴더를 삭제할 수 있다. 로컬 방별리스트에서 상품 3개를 담은 검증 폴더를 등록한 뒤 수정 옆 삭제 버튼으로 지웠다. 화면의 날짜별 총수량이 2,323개에서 2,320개로 돌아왔고, 공유 DB 재조회에서 테스트 폴더가 없으며 기존 폴더 43건과 조회·등록·수정 정책이 적용 전과 동일함을 확인했다.

- 2026-11-11 사용자 승인 후 방별리스트 폴더 수정 설정을 공유 DB에 적용했다. 로컬 파일은 `20261111082704_warehouse_room_list_folder_edit.sql`, 공유 DB 적용 번호는 `20261111083348`이다. 기존 물류·브랜드 조회 권한을 가진 등록자가 제목과 상품 목록을 수정할 수 있다. 이전 버전에서 저장하면 충돌로 처리한다. 실제 인증 역할로 등록·수정·재조회, 다른 계정의 수정 차단, 이전 버전과 잘못된 목록의 저장 차단을 확인하고 검증을 롤백했다. 적용 전후 기존 폴더 5개의 제목·상품·등록 정보가 일치했다. 운영 화면 배포는 별도다.

- 2026-11-11 사용자 승인 후 방별리스트 전용 저장소 `20261111054232_warehouse_room_list_folders`를 공유 DB에 적용했다. 기존 물류·브랜드 조회 권한으로 폴더를 조회·등록하며 등록자와 시각은 서버에서 기록한다. 로컬 화면에서 실제 공유 DB에 검증 폴더 두 개를 등록하고, 새로고침 후 함께 열어 공통 상품의 수량 3개와 7개가 10개로 합산되는 것을 확인했다. 검증 폴더 두 개는 정리했다. 기존 업무 데이터와 운영 화면 배포는 적용 범위에 포함하지 않았다.

- 2026-11-10 사용자 승인 후 `20261110092909_workforce_guard_alias_fix.sql`을 공유 DB에 적용했다. 추가 연차 안내와 근무 확인의 관리 대상 조회에서 PL/pgSQL 변수와 테이블 별칭이 충돌하던 부분만 수정했다. 두 함수의 나머지 본문·실행 권한·소유자·설정을 보존했고 직원·연차·출퇴근 기록을 직접 변경하지 않았다. 재현·저장/알림 통합·퇴근 확인 회귀 검증과 복구 방법은 [근태·추가 연차 이름 충돌 수정](WORKFORCE_GUARD_ALIAS_FIX.md)을 따른다. 이 수정은 서버 함수이므로 별도 화면 배포 없이 운영 사이트에 적용된다.

- 2026-11-10 박스 개별 라벨의 공용 발급·재출력을 위해 `20261110062508_warehouse_box_label_registry.sql`을 공유 DB에 적용했다. 번호 고유 제약과 요청별 중복 처리 방지, 회사·브랜드 조회 경계, 저장 확인 후 인쇄를 사용한다. 기존 업무 자료를 변경하지 않으며 운영 화면 배포는 별도 단계다. 사용 흐름·권한·검증은 [박스 라벨 발급 기록](BOX_LABEL_REGISTRY.md)을 따른다.

- 2026-11-10 승인 반반차의 지각 오판 수정 요청에 따라 `20261110024519_quarter_leave_arrival.sql`을 공유 DB에 적용했다. `attendance_arrival_start_for_date`는 정규 출근 기준부터 이어지는 승인 반반차와 회사 점심시간을 제외한 **지각 판단 전용** 기준이다. 정규 근무·퇴근·야근 계산의 `attendance_start_for_date`는 유지한다. `get_my_workday_basis`에는 `arrival_start_time`과 지원 여부만 추가하고, 누적 지각 조회·사유서 제출은 새 기준을 사용한다. 기존 함수 실행 권한을 보존하며 새 내부 함수는 직접 호출을 허용하지 않는다.
- 이정아의 11월 10일 실제 출근 10:46, 승인 휴가 09:00–11:00을 변경하지 않고 서버 판정이 지각 아님임을 확인했다. 적용 전 함수·해당 원본 백업은 개발 전용 `docs/backups/quarter-arrival-20261110/`에 보관하고 커밋하지 않는다. 로컬 화면도 반반차 기준을 사용하며 운영 화면 배포는 별도 승인 단계다. `npm run verify:quarter-arrival`은 메모리 DB와 순수 함수로 승인/취소/오후 휴가/점심/날짜/권한/11:06 실제 지각/퇴근 기준 보존을 검증하며 운영 자료를 시험 수정하지 않는다.
- 2026-11-18 사용자 승인 후 `20261118111222_offsite_and_half_leave_arrival.sql`을 공유 DB에 적용했다. 근무 시작을 포함하는 승인 오전 반차와 이어지는 점심·반반차를 지각 기준에 반영하고, 외근지 자동 출근은 유효 출처 `offsite`로 식별한다. 사무실 직접 출근과 승인 정정 출근은 해당 날짜의 지각 기준을 적용한다. 사유서 제출과 누적 조회는 유효 출근을 사용하며, 상단 버튼은 오늘 근무일에 귀속된 출근만 검사한다. 실제 직원 권한으로 두 사례의 기준을 확인하고, 원본 출퇴근·신청·사유서 및 함수 권한이 유지되는지 확인했다. `npm run verify:quarter-arrival`에서 5분 유예·오후 외근·정정 우선순위를 검증한다.
- 연차·공가 중 출근 기록은 평소 기준으로 계산한다. 결근 관리의 `covered`는 대기 신청과 부분 휴가도 하루 전체를 제외하므로 남은 근무 시간 누락을 구분하지 못한다.
- 2026-11-18 사용자 승인 후 근태 보정 `20261118114126_attendance_incident_adjustments.sql`, 지각 이의신청 `20261118114135_late_arrival_appeals.sql` 순서로 공유 DB에 적용했다. 본인의 오늘 지각 기록에는 하루 한 건을 접수한다. 같은 회사 운영지원팀이 신청 사유와 당시 판정을 확인하고 지각 제외 또는 판정 유지를 처리한다. 지각 제외는 근태 보정에 기록하고 출퇴근 원본과 사유서는 보존한다. 종합 알림과 My home은 읽음 기록을 공유하며, 알림을 읽은 뒤에도 처리 대기를 유지한다. 실제 인증 역할로 수동 보정과 복구, 신청·중복 차단·열람·지각 제외·직원 결과 알림을 검증하고 검증용 변경은 롤백했다. `npm run verify:late-arrival-appeals`로 권한과 처리 흐름을 재검증할 수 있다.
- 2026-11-18 사용자 승인 후 `20261118114458_attendance_incident_confirmations.sql`을 공유 DB에 적용했다. 운영지원의 지각·결근 목록 확인은 회사·직원·날짜·종류별로 저장한다. 확인한 건은 기본 목록에서 숨기며 **확인된 기록 포함**을 켜면 다시 표시한다. 사유서의 인사 확인은 별도로 유지한다. 운영 DB에서 저장과 재조회를 검증하고 시험 변경을 롤백했으며, 브라우저에서 목록과 필터 동작을 확인했다.

- 2026-12-02 사용자 승인 후 `20261202033029_attendance_incident_operations_access.sql`을 공유 Atelier DB에 적용했다. 서버 적용 번호는 `20261202033956`이다. 회사 `org.manage` 지정자와 E&J 활성 운영지원팀 재직 직원이 지각·결근 보정과 확인을 처리할 수 있다. 부서 소속으로 새로 열리는 조회·저장 범위는 같은 회사의 활성 본사 근태 대상이다. 운영지원 직원의 실제 DB 인증 역할과 모의 본사 근태 기록을 사용해 최초 보정, 보정 사유와 버전 재조회, 지각 제외 재저장, 확인 및 처리자 기록을 검증했다. 모의 계정·출퇴근·보정·확인 데이터를 롤백하고 잔존 여부를 확인했다. 공개 RPC 서명·소유자·실행 권한과 테이블 정책을 적용 전후 대조했다.

- 2026-11-09 Visual 분류의 수정 횟수는 총괄 수정 뒤 작업자가 다시 정해지면 아래 줄에서 새로 센다. `20261109185100_visual_feedback_cycles`로 기존 합계는 유지하고 구간만 `feedbackCycles`에 남긴다. 기존 업무 행은 다음 처리 때 구간이 생긴다.

- 2026-11-09 사용자 승인 후 Visual 업무의 분류별 댓글을 `20261109052445_visual_work_category_comments.sql`로 공유 DB에 적용했다. 배너와 광고 소재의 분리 저장·조회와 권한을 실제 인증 역할에서 검증하고 가상 자료를 롤백했다. 적용 전 백업과 검증 범위는 [Visual 업무 상세](VISUAL_WORK_DETAIL.md)를 따른다.

- 2026-11-09 사용자 승인 후 기획안 단가요청과 중국팀 회신을 `20261109044448_draft_price_requests.sql`로 공유 DB에 적용했다. 기획안 수정 가능 계정만 요청할 수 있고, 중국 업무 관리자만 대기 목록과 요청 당시 컬러 사진을 보고 위안화로 회신한다. 기획 화면은 현재 요청과 최근 회신을 표시하며 활성 화면은 30초 주기로 갱신한다. 운영 사이트 배포는 별도 단계다.
- 2026-11-18 사용자 승인 후 `20261118053639_china_draft_price_request_history.sql`을 공유 DB에 적용했다. `china_history` 범위는 중국 업무 관리자에게 같은 회사의 전체 차수와 이전 회신 단가를 반환한다. 기존 `china`와 `planning` 범위는 대기 건과 최근 회신을 반환한다. 중국 업무 화면은 같은 컬러 UUID에 연결된 현재 사진을 기존 기획안 갱신으로 표시한다. 원래 컬러를 조회할 수 없을 때 요청 당시 첨부를 별도로 불러온다.
- 2026-11-24 사용자 승인 후 기획안 PRICE 회사 공용 제조국·제조처 목록을 `20261124102710_draft_price_destinations.sql`과 `20261124102721_manage_draft_price_destinations.sql`로 공유 DB에 적용했다. 같은 회사의 활성 직원이 조회할 수 있으며, 변경은 기획안 편집 권한을 확인한다. 목록에서 삭제한 항목의 기존 단가 기록은 보존한다. 실제 인증 역할로 추가, 이름 수정, 동료 조회, 이전 버전 저장 차단과 삭제를 검증한 뒤 전부 롤백했다. 적용 전 스냅샷은 `docs/backups/draft-price-destinations-pre-20261124.xlsx`에 있다.
- 2026-11-18 사용자 승인 후 기획안 INFORMATION의 개인 임시 저장을 `20261118062623_draft_information_temporary.sql`로 공유 DB에 적용했다. 저장한 직원이 기존 기획안 수정 권한을 유지할 때만 임시 입력을 조회·수정할 수 있다. 확정하면 기존 기획안 저장 함수의 버전 확인을 거친 뒤, 같은 트랜잭션에서 확정에 사용한 임시 저장 버전만 정리한다. 기획안 공통 스펙과 컬러별 Size·Fabric은 기존 `product_drafts.specs`에 확정한다. 공유 DB에서 기존 직원 권한으로 저장·타인 조회 차단·확정을 검증하고 검증 자료를 롤백했다.
- 2026-11-18 사용자 승인 후 기획안 컬러 전용 저장을 `20261118071459_save_draft_colors.sql`로 공유 DB에 적용했다. 새 RPC는 기획안 수정 권한과 저장 버전을 확인하고 컬러 목록과 바뀐 사진 선택을 반영한다. 공유 DB에서 흰색 추가, 기존 첨부 보존, 수정 권한이 없는 직원의 저장 차단을 검증하고 시험 데이터를 롤백했다.
- 2026-11-24 사용자 승인 후 `20261124130417_draft_bilingual_color_names.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261124133535`다. 컬러 영문·한글명은 같은 컬러 UUID에 저장하며 기존 편집 화면에서 전체 기획안을 저장해도 남아 있는 컬러의 이름은 보존한다. 기존 컬러 저장의 권한·버전 확인을 재사용한다. 익명 실행 차단과 기존 저장 함수의 권한 보존을 공유 DB에서 확인했다.
- 운영 DB의 실제 권한으로 요청, 컬러별 회신, 기획안 재조회, 대기 건수 증가와 회신 후 감소를 검증했다. 시험 기획안·컬러·단가요청은 모두 롤백했다. 기존 기획안·컬러·계정·부서 관리 원본과 관련 권한·정책·함수의 보존을 DB 내부에서 비교했다. 새 비공개 표는 RPC로만 접근하며, [RLS 정책 없음 안내](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)는 직접 접근을 차단하는 구성을 반영한다.

- 2026-11-24 사용자 승인 후 `20261124135402_draft_folder_opening_date_and_order_confirmation.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261124140358`이다. 출시 폴더의 오픈 예정일과 확정 상태는 기존 `seasons` 수정 권한으로 관리한다. 새 발주 수량 확정 RPC는 상품명, 컬러, 단가, 같은 브랜드의 폴더와 확정된 오픈 예정일을 확인한다. 실제 인증 역할로 날짜 임시 저장과 확정, 미완료 조건 차단, 발주 수량 확정을 검증한 뒤 검증 자료를 롤백했다. 기존 폴더·발주 수량 기록, 폴더 정책·권한과 기존 저장 함수는 적용 전후 일치했다.

- 2026-11-25 사용자 승인 후 `20261125082958_draft_folder_order.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261125084444`다. 브랜드당 순서를 한 행에 저장하며, 같은 회사의 해당 브랜드 조회 권한으로 읽는다. 변경은 기존 출시 폴더 수정 권한과 저장 버전을 검사하는 RPC로 처리하고, 열린 화면은 같은 브랜드의 변경을 구독한다. 실제 인증 역할로 저장, 별도 직원 조회, 조회 전용 계정의 수정 차단, 이전 버전과 다른 목록 차단을 검증한 뒤 테스트 자료를 롤백했다. 적용 전후 기존 폴더·기획안 자료와 권한을 비교했다. 사이트 배포는 별도다.

- 2026-11-26 사용자 승인 후 `20261126075355_draft_folder_row_order.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261126080557`이다. 폴더 내부의 기획안 순서는 `draft_folder_row_orders`에 저장하고, 기존 브랜드 폴더 순서와 기획안 본문은 각 원본을 사용한다. 실제 인증 역할로 순서 저장, 동료 조회, 읽기 전용 계정 수정 차단, 이전 버전 충돌을 검증한 뒤 시험 저장을 롤백했다. Realtime 구독과 테이블 직접 쓰기 차단을 확인했다. 사전 백업은 `docs/backups/draft-folder-row-order-pre-20261126.xlsx`다.

- 2026-11-26 사용자 승인 후 `20261126081745_draft_planning_collaboration.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261126083927`이다. 같은 회사의 재직 기획부서원은 동료의 기획안을 수정할 수 있고, 삭제는 작성자와 지정 운영 계정이 할 수 있다. 공유 DB의 인증 역할로 기획부서 동료·작성자·중국팀의 수정 및 삭제 권한 판정과 익명 함수 실행 차단을 확인했다. 폴더 이동·작업지시서 등록 및 발송·중국팀 조회의 저장 검증은 격리 DB에서 했다.

- 2026-11-26 사용자 승인 후 `20261126083207_draft_color_capacity.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261126084328`이다. 기존 두 컬러 저장 RPC의 최대 개수를 9개에서 100개로 늘렸다. 적용 전후 함수 정의와 실행 권한을 비교해 상한과 안내 문구 외의 차이가 없음을 확인했다. 격리 DB에서 60개·100개 저장과 101개 거부를 검증하고 브라우저에서 100개 편집 후 다시 열어 순서를 확인했다.

- 2026-11-06 자재요청 조르기 알림을 받을 직원을 `material_nudge_recipients`에 둔다. 기획 업무 권한만 조회·저장하고, 재직 직원 10명까지 지정한다. 공유 DB에 알림 저장과 발송·조회·읽음 API를 적용했다. 적용 버전과 검증은 [자재요청 저장과 권한](MATERIAL_REQUEST_WORKFLOW.md)을 따른다.

- 2026-11-06 중국팀 작업자 화면의 샘플 차수에 경과일을 표시한다. 공유 DB의 `app.get_my_china_work_orders()` 응답에 기존 지시서 발송일만 추가했다(원격 `20261106102131_china_assigned_order_elapsed_days`). 배정된 5회차의 날짜와 기존 조회 범위를 검증했다. 기존 기록과 권한은 바꾸지 않았으며 test/main 화면 배포는 하지 않았다.

- 2026-11-06 배정받은 직원이 작업 지시서 받기를 누르면 그 회차의 확인 시각만 남긴다. 끝난 회차도 다시 받을 수 있고, 다른 직원 회차와 담당자 화면의 받기 기록은 바꾸지 않는다. `20261106130000_china_assignee_receipt`와 `20261106131500_china_assignee_receipt_closed`를 공유 DB에 적용했다. test/main 화면 배포는 하지 않았다.

- 2026-11-24 사용자 승인 후 `20261124121357_require_china_work_order_receipt_before_shipping.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261124133530`다. 샘플과 컬러샘플 발송에 현재 배정 직원의 해당 회차 받기 기록을 요구한다. 담당자가 바뀐 진행 중 회차는 새 담당자가 다시 받아야 한다. 공유 DB 함수와 기존 조회·파일 받기 RPC 및 함수 실행 권한을 확인했다. 발송과 재배정은 격리 DB에서 검증했다.

- 2026-11-06 중국 업무 직원용 조회·파일 받기 API와 발송 권한 검사를 공유 DB에 적용했다(원격 `20261106032732_china_assigned_work_orders`). 조성국 계정의 배정 회차 3건과 파일 조회, 지정 운영 담당자 역할, 익명 접근 차단을 확인했다. 실제 발송은 로컬 테스트에서 검증했다. test/main 화면 배포는 하지 않았다.

- 2026-11-06 외부 협력사 부서는 본사와 소통하는 재직 직원을 최대 3명까지 지정한다. `20261106111000_external_partner_contacts`를 공유 DB에 적용했다. 기존 부서 설정 행은 없었고 계정·권한·근태 원본은 바꾸지 않았다.

- 2026-11-06 PL-0006·PL-0007의 기능 구현 전 중국 시험 회차를 삭제했다. 기획안 행과 PL-0007의 한국 샘플은 남겼고, PL-0008은 변경하지 않았다. 복원용 스냅샷은 `docs/backups/pl-0006-0007-china-before-20261106`.

- 2026-11-05 중국 업무의 발송 하기는 기획안 회차에 발송일을 남긴다. 샘플 회차는 기존 발송 처리를 쓰고, 컬러샘플 회차는 `20261105133000_china_color_work_ship`로 같은 회차의 발송일만 기록한다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 중국 업무의 업무 배정은 선택한 담당자에게 그 기획안의 샘플·컬러 회차 전체를 넘긴다. `20261105132000_china_work_order_handoff`로 배정 기록만 추가하고, 기획안 저장이 그 기록을 빼도 유지한다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 중국 업무에서 진행 중 회차의 작업 지시서를 받으면 그 시각을 남긴다. 컬러샘플은 `20261105120200_china_color_work_file_check`로 같은 함수에 받기 시각만 추가하고, 기획안 저장이 그 시각을 빼도 유지한다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 중국 업무의 담당자 지정은 위 탭에 추가한 중국팀 직원으로 진행 중 회차에 저장한다. 샘플 회차는 기존 배정 함수를 쓰고, 컬러샘플 회차는 `20261105115300_china_color_work_assignee`로 같은 함수에 담당자만 남긴다. 기획안 저장이 그 필드를 빼도 기존 담당자는 유지한다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 다음 달 담당 부서 출근시간 지정 알림은 [ATTENDANCE_START_REMINDERS.md](ATTENDANCE_START_REMINDERS.md)를 따른다. 승인 후 공유 DB에 `20261105104214_attendance_start_reminders`를 적용했다. 활성 계정 39개의 조회 범위·접근 차단 79건·읽음 11건, 기존 9개 표·정책·권한·함수·cron 보존을 검증하고 임시 알림을 모두 롤백했다. test/main 사이트 배포는 하지 않았다.

- 가입 승인 시각에 따른 본사 근태 집계 시작일은 [ATTENDANCE_ENROLLMENT.md](ATTENDANCE_ENROLLMENT.md)를 따른다. 사용자 승인 후 운영 DB에 `20261105094711_attendance_approval_tracking_start`를 적용하고 실제 직원의 다음 근무일 집계와 기존 5개 원본 표·정책·권한 보존을 검증했다. 입사일은 유지하며 최초 승인 기준을 별도 보관한다. main 화면 배포는 별도 단계다.

- 2026-11-05 부서·팀별 본사 관리 / 현장 자체관리 / 외부 협력사 구분은 [WORKFORCE_MANAGEMENT.md](WORKFORCE_MANAGEMENT.md)를 따른다. 사용자 승인 후 공유 DB에 `20261105121136_department_workforce_management`를 적용했다. 활성 직원 39계정·알림 조회 78건·접근 차단 77건과 임시 설정 저장 후 전체 롤백을 검증하고 기존 9개 업무 표·정책·권한·cron을 보존했다. 개인별 예외와 별도 물류 원장 DB는 적용하지 않았다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 운영지원부서 가입 승인·거절의 검사 순서는 [OPERATIONS_ACCESS_APPROVAL.md](OPERATIONS_ACCESS_APPROVAL.md)를 따른다. 사용자 승인 후 원격 `20261105070234_operations_access_approval_guard_order`와 `20261105070802_operations_access_approval_department_guard`를 적용했다. 실제 운영지원 계정과 가상 직원의 인증 역할 검증·전체 가상 기록 롤백, 기존 프로필·정책·권한 보존과 같은 회사의 활성 부서 검사를 확인했다. 기존 직원 정지·관리자 지정 권한은 추가하지 않았다.

- 2026-11-05 중국팀 작업지시서 담당자 탭은 `china_work_assignees`에 둔다. 재직 중인 중국팀 직원만 추가하고 순번만 바꾸며, 기존 지시서 배정·확인·발송 함수는 그대로다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 My Schedule의 같은 부서 확정 연차·외근·공가 공유는 [DEPARTMENT_ABSENCE_SCHEDULE.md](DEPARTMENT_ABSENCE_SCHEDULE.md)를 따른다. 승인 후 공유 DB에 `20261105060910_department_absence_schedule`을 적용했다. 실제 활성 직원 38계정의 최소 조회 범위와 3개 접근 차단, 기존 9개 표·정책·권한·연차/출퇴근/승인 함수 보존을 검증했다. test/main 사이트 배포는 하지 않았다.

- 2026-11-05 신청 시작~실제 퇴근의 자동 야근 연결은 [OVERTIME_CHECKOUT_LINK.md](OVERTIME_CHECKOUT_LINK.md)를 따른다. 사용자 승인 후 원격 `20261105031646_overtime_checkout_link`를 적용했다. 기존 8개 업무 표 원본·정책·관련 권한·기존 view를 보존하고 활성 직원 37계정의 실제 인증 역할 조회 및 접근 차단을 검증했다. 별도 시간·휴게 입력 UI를 제거했으며 test/main 사이트 배포는 하지 않았다.

- 2026-11-04 주말·공휴일 근무는 [HOLIDAY_WORK.md](HOLIDAY_WORK.md)를 따른다. 사용자 승인 후 공유 DB에 `20261104092829_holiday_work_settlement`을 적용했다. 주말 포함 외근의 건 전체 후처리와 실제 부서 확인·수당·보상휴가를 검증했고, 기존 15개 표 원본·잔액·권한·읽음을 보존했다. 가상 직원 5명과 검증 기록은 모두 롤백했으며 서면합의 기준은 비어 있어 실제 보상휴가 지급은 잠겨 있다. main 화면 배포는 별도 단계다.

- 2026-11-04 상품 개수·창고 재고·공통 알림의 추가 최적화는 [PRODUCT_NOTIFICATION_READ_OPTIMIZATION.md](PRODUCT_NOTIFICATION_READ_OPTIMIZATION.md)를 따른다. 진행 중 동일 조회 공유와 상품 재고 표시의 필요한 열만 조회하는 경로를 구현했다. 사용자 승인 후 새 상품 개수 집계 함수 1개를 원격 `20261104092102`로 적용하고 기존 데이터·정책·권한 보존, 일반 직원·관리자 개수 일치와 익명 차단을 검증했다. 기존 정확한 COUNT fallback을 유지하며 test/main 사이트 배포는 하지 않았다.

- 2026-11-04 로그인·공통 알림·숨겨진 My Schedule·연차 반복 조회 최적화와 504 대응은 [READ_LOADING_OPTIMIZATION.md](READ_LOADING_OPTIMIZATION.md)를 따른다. 초기 코드 `05e5128`에 이어 인증·조회 제한시간, 실패 반복 억제와 대기 진단을 보완했다. 사용자 재시작 후 승인된 함수 4개를 원격 `20261104071756`로 적용하고 기존 13개 업무 표·권한·RLS 보존 및 일반 직원 조회를 검증했다. 별도 승인된 Micro 1GB 변경 완료와 실제 로그인 회복을 확인했다. 메모리 commitment/실제 RAM, 남은 swap 활동과 느린 재고·상품 개수 조회는 문서의 읽기 전용 조사 결과를 따른다. test/main 사이트 배포는 별도 승인 대상이다.

- 2026-11-04 밤샘 외근 다음 날 연차는 [OVERNIGHT_ANNUAL.md](OVERNIGHT_ANNUAL.md)를 따른다. 사용자 승인 후 `20261104041501_overnight_offsite_annual_overlap.sql`을 공유 DB에 적용했다. 가상 직원 8명으로 양쪽 등록 순서·출근 기준 경계·당일 변경·1일 차감을 실제 인증 역할에서 검증하고 모두 롤백했다. 기존 원본·정책·권한과 보안 점검 결과를 보존했다.

- 2026-11-04 단체 외근은 [OFFSITE_GROUPS.md](OFFSITE_GROUPS.md)를 따른다. 사용자 승인 후 공유 DB에 `20261104033803_offsite_group_registration.sql`을 적용했고 기존 원본·정책·실행 권한 보존과 REST 익명 차단을 확인했다. 추가 명시 승인 후 가상 직원 4명으로 등록·개인 처리·알림을 실제 인증 역할에서 검증하고 모두 롤백했다. 참여자 알림의 프로필 조회 권한 문제는 `20261104034900_offsite_group_member_notifications.sql`로 수정·적용했으며 기존 프로필 정책을 유지했다.

- 2026-11-03 신규 직원 등록·서류 관리 실저장 연결은 [EMPLOYEE_ONBOARDING.md](EMPLOYEE_ONBOARDING.md)를 따른다. 로컬 검증과 사용자 승인 후 공유 DB 적용·원본 보존·실제 저장소 연결 검증을 완료했다. 사이트 배포는 하지 않았다.

- 2026-11-03 외근일 당일 출근 기준 변경은 [OFFSITE_WORKDAY_START.md](OFFSITE_WORKDAY_START.md)에 정리했다. 사용자 승인 후 공유 DB에 `20261103105053_offsite_workday_start_override.sql`을 적용했고, 기존 원본·권한 보존과 실제 인증 역할의 지정·취소·지각·다음 날 원복을 롤백 검증했다. 운영 화면 배포는 포함하지 않는다.

이 문서는 Atelier 사내 상품 운영 시스템의 Supabase 기준 문서다.
Supabase, PostgreSQL, Auth, Storage, RLS, MCP 또는 데이터 이전 작업 전 반드시 읽는다.

## 확정한 방향

- Supabase Organization은 특정 브랜드나 개인이 아니라 회사가 소유한다.
- Organization 이름은 법인 또는 변하지 않는 회사 영문명을 사용한다.
- 프로젝트는 브랜드가 아니라 환경별로 나눈다. Free 플랜 동안에는 예외로
  `Atelier` 하나만 쓰고, 새 프로젝트를 만들지 않는다.
- 하나의 운영 프로젝트에서 여러 브랜드를 `brand_id`로 구분한다.
- 브랜드별 프로젝트 분리는 법적 격리, 매각, 독립 운영 등이 실제로 필요해질 때 수행한다.
- **IndexedDB는 더 이상 업무 데이터 저장소가 아니다.** 업무 원본은 Supabase다.
  브라우저 UI 설정(사이드바 접힘, 탭 상태 등)만 `localStorage`에 남긴다.
  예전 브라우저 IndexedDB 데이터는 앱이 열지 않으며, 화면과 다른 브라우저에 영향을 주지 않는다.

## 현재 운영 상태

- Organization: `E&J` (Free 플랜)
- Project: `Atelier` (ref `pmzgdqvtzwfwqmvhzcyo`, region `ap-northeast-2`, PostgreSQL 17)
- 이 프로젝트를 운영 DB로 본다. 새 테이블도 여기에 만든다. 프로젝트를 추가로 만들지 않는다.
- Free 플랜이라 환경별 프로젝트는 쓰지 않는다. 잘못 만든 staging 프로젝트는
  삭제했으며 앱·MCP·적재는 `Atelier`만 사용한다.
- 앱 연결은 `VITE_SUPABASE_URL`과 `VITE_SUPABASE_PUBLISHABLE_KEY`를 `.env.local`에 두고
  `src/lib/supabase/client.ts`에서 읽는다. 연결 확인은 `npm run check:supabase`로 한다.
- 현재 운영 브랜드는 **ATELIER 하나**다.
  - `atelier`: `b0000000-0000-4000-8000-000000000001`

## 이전 진행 상황

업무 데이터 원본은 Supabase로 옮겼다. 앱은 IndexedDB 업무 경로를 쓰지 않는다.

| 데이터 | 현재 위치 |
| --- | --- |
| 회사, 브랜드, 팀(조직도), 프로필, 브랜드 멤버 | Supabase |
| 출시 기획(`seasons`), 내부 상품 카테고리(`product_categories`) + M번호 연결(`style_categories`), 브랜드 항목(`brand_fields` + `brand_field_options`), 상품(`styles`) | Supabase |
| 기획안(`product_drafts` + `draft_colors` + `draft_options`) | Supabase |
| 코드·출고업체(`product_codes`, `product_code_components`, `code_usage_targets`, `code_usage_target_folders`, `code_usage_target_aliases`, `code_usage_assignments`, `usage_code_columns`) | Supabase |
| 사방넷 상품·M번호 연결(`sabangnet_products` + `sabangnet_product_styles`) | Supabase |
| 사방넷 코드별 온라인 쇼핑몰 URL(`sabangnet_mall_urls`) | Supabase |
| 거래처 코드 헤더(`partner_barcode_fields`). `product_codes.kind='partner'`는 업체마다 같은 바코드 문자열을 허용 | Supabase |
| 바코드 출고 작업·등록 업체(`bulk_outbound_jobs` + `bulk_outbound_job_lines` + `bulk_outbound_job_files` + `bulk_outbound_partner_configs`) | Supabase |
| 바코드 출고 데이터입력 등록 이력(`barcode_data_entry_runs`) | Supabase |
| 바코드 출고 공용 엑셀 양식·바코드 화면 표시 업체(`bulk_outbound_template_fields` + `barcode_partner_display_settings` + `barcode_partner_display_targets`) | Supabase |
| 운영 현황 출고 원장(`outbound_shipments`). 재고 차감과 분리 | Supabase |
| 송장 품목명 변환 기준(`invoice_name_rules`) | Supabase |
| 송장 품목명 exact 기준(`invoice_product_name_maps`) | Supabase |
| 송장 품목명 제외 기준(`invoice_product_name_exclusions`) | Supabase |
| 송장 출고상태 예발·단종(`invoice_preorder_holds` + `invoice_preorder_hold_extensions` + `invoice_discontinued_styles`) | Supabase |
| 송장 품목명 태그 역할 사전(`invoice_product_name_tag_roles`) | Supabase |
| 송장 내품명·출고구성 기준(`invoice_option_maps` + `invoice_option_map_components`) | Supabase |
| 송장 내품명 공통·본품별·조회 키 규칙(`invoice_item_name_rules` + `invoice_item_name_rule_components`) | Supabase |
| 송장 내품명 부속품 사전(`invoice_accessory_rules`) | Supabase |
| 송장 기준정보 포장 규격 간단값(`invoice_packing_size_maps`) | Supabase |
| 송장 피킹표 동선 사전(`invoice_picking_route_presets`) | Supabase |
| 연습 창고 세트·자리·미식별 재고·박스 ID·이력·출고 자리 등록(`warehouses` + `warehouse_locations` + `warehouse_inventory_sets` + `warehouse_stock_positions` + `warehouse_boxes` + `warehouse_stock_movements` + `warehouse_box_movements` + `warehouse_registered_slots`) | Supabase |
| 화문 선적 화물·SKU별 입고 명세·창고정리용 인쇄본(`cargo_inbound_shipments` + `cargo_inbound_lines` + `cargo_inbound_tidy_rows`) | Supabase |
| 송장 사은품 증정 요청 건(`invoice_prefix_requests` + `invoice_prefix_items` + `invoice_prefix_item_products`, 앱 모델명 Gift) | Supabase |
| 송장 사은품 선착순 한도·배정 원장(`invoice_prefix_requests` 한도 필드 + `invoice_gift_quotas` + `invoice_gift_allocations`) | Supabase |
| 송장 사은품 원본행 치환 매핑(`invoice_gift_source_maps` + `invoice_gift_source_map_products` + `invoice_gift_source_allocations`) | Supabase |
| 송장 작업 지시(`invoice_work_instructions` + `invoice_work_instruction_items`) | Supabase |
| 송장 출고 작업 이력·사이트 집계·백업 주문 키(`invoice_work_runs` + `invoice_work_site_summaries` + `invoice_work_run_order_keys`) | Supabase |
| Masma Finder 전용 사용자·Works·입고·자리이동·라벨·첨부 | Supabase. 재고 수량만 Firebase `products.onhand` 프록시 |
| 브랜드 AI 설정·사용량(`ai_feature_routes` + `ai_usage_logs` + `ai_model_pricing`) | Supabase |
| 품목명·내품명 확정 사례(`ai_recommendation_feedback` + `ai_item_name_recommendation_feedback`) | Supabase |

- 상품·출시 기획·기획안·코드·출고업체는 **0건으로 시작**한다. 자동 목업 시드를 넣지 않는다.
- `brand_fields`만 품번·상품명 등 실행에 필요한 시스템 항목 구조를 브랜드별로 깐다.
  목업 상품 값은 넣지 않는다.
- 브랜드 카드의 SKU 수는 `styles` COUNT로 `src/lib/api/index.ts`가 붙인다.
- 앱 저장소는 `src/lib/supabase/*.ts`다. 공개 API 이름은 `src/lib/api/index.ts`에 유지한다.
- 원자 작업 RPC: `save_product_draft`, `promote_product_draft`,
  `import_sabangnet_mall_urls`,
  `save_product_code_with_components`,
  `save_sabangnet_product`, `create_sabangnet_products_bulk`,
  `set_style_categories`, `apply_sabangnet_style_categories`,
  `replace_partner_barcode_fields`,
  `replace_partner_codes`, `save_bulk_outbound_job`,   `replace_bulk_outbound_backup`,
  `save_barcode_data_entry_run`, `delete_barcode_data_entry_run`,
  `replace_barcode_data_entry_shipments`,
  `replace_invoice_outbound_shipments`,
  `backup_invoice_outbound_work`,
  `lookup_invoice_backed_up_order_keys`,
  `delete_bulk_outbound_job`,
  `save_brand_field_options`,
  `save_invoice_packing_size_maps`,   `save_outbound_partner_with_aliases`,
  `save_outbound_partner_unit_with_aliases`, `save_outbound_partner_unit_atomic`, `add_outbound_partner_alias`,
  `delete_outbound_partner_unit`, `outbound_partner_unit_link_labels`,
  `record_invoice_work_completion`,
  `record_invoice_work_backup`,
  `update_invoice_work_run`,
  `delete_invoice_work_run`,
  `import_warehouse_inventory_set`, `apply_warehouse_stock_action`,
  `restore_warehouse_inventory_set`, `replace_warehouse_inventory_snapshot`,
  `create_warehouse_box`, `update_warehouse_box`, `move_warehouse_box`,
  `complete_warehouse_box_outbound`,
  `search_warehouse_finder_rows`, `list_warehouse_finder_inbounds`.
  화문 입고 원자 등록은 `save_cargo_inbound`를 사용한다. 잘못 올린 선적은
  `cargo_inbound_shipments` 삭제로 지우고, 품목 행과 창고정리용 목록
  (`cargo_inbound_tidy_rows`)은 `ON DELETE CASCADE`로 같이 지운다.
  창고정리용 인쇄본 저장은 `save_cargo_inbound_tidy_rows`, 창고자리 입력과 함께 완료할 때는
  `save_cargo_inbound_tidy_slots`를 사용한다. 상세 화면의 직접 완료는 기존 수정 권한으로
  `cargo_inbound_shipments`에 완료 시각과 `창고자리 입력 생략`을 기록한다.
  창고정리용 목록은 첫 인쇄 또는 엑셀 다운로드 내용 그대로 `cargo_inbound_tidy_rows`에
  고정한다. 다시 열거나 다시 인쇄해도 그 목록을 쓰고, 바꿀 때는 현재 재고로 다시
  만들어 저장본을 교체한다. 「현재 요청 사항만 불러오기」는 원본 `line_id`로 최신
  요청 사항을 연결하고 달라진 `note`만 수정한다. 저장 행 ID·순서·분할·수량·선적일·
  적재방식·최신 재고·창고자리는 유지한다. 창고자리 입력은 기존 저장본에서 할 수 있다.
  직접 완료는 저장본 없이도 가능하며, 미확정 입고일은 날짜를 입력해 같이 저장한다.
  두 완료 방식 모두 창고 재고는 바꾸지 않는다. 추가 직전 스냅샷은
  `docs/backups/cargo-inbound-pre-tidy-rows-20260929.xlsx`다.
  `issue_draft_no`는 내부용이며 authenticated 직접 호출을 막는다.
- 브랜드 로고는 지금 `logo_url`에 data URL로 저장한다. 이후 `brands/{brand_id}/...`
  Storage 경로로 옮긴다.

## 사방넷 쇼핑몰 URL

- `sabangnet_mall_urls`는 브랜드·사방넷 상품 UUID·출고업체 UUID 조합당 URL 하나다.
  업체명 변경에도 연결을 유지하며, M번호 연결이 없어도 코드에 저장한다.
- 온라인 최상위 폴더의 활성 업체만 등록한다. 이름·별칭은 공통 업체 매처로
  연결하고 오프라인 동명 업체를 선택하지 않는다.
- 쇼핑몰 다운로드의 `쇼핑몰명`·`품번코드`·`쇼핑몰상품코드 URL`을 사용한다.
  원본 파일명·행 번호·쇼핑몰상품코드도 보존한다. 없는 사방넷 코드는 생성하지 않는다.
- 동일 업체·코드의 서로 다른 URL은 조합 전체 보류한다. 기존 URL이 다르면
  덮어쓰지 않는다. 동일 재업로드는 건너뛴다. 원자 RPC는 기존 상품·M번호를 수정하지 않는다.
  파일 전체 충돌 판정 후 200행씩 원자 등록하고 진행 건수를 보여준다. 도중 실패하면
  완료분을 유지하고 목록을 최신화하며, 같은 파일 재시도로 나머지만 이어서 저장한다.
- 브랜드별 복합 FK·RLS·기존 `app.can_read_brand`/`app.can_edit_brand`를 유지한다.
  RPC는 security invoker이고 anon 실행을 금지한다. UI 표는 코드·상품명과 헤더를
  고정하고 추가 항목/업체별 URL 열은 표시 열 선택으로 펼친다.
- 마이그레이션: `20261006064542_sabangnet_mall_urls.sql`.
  대량 처리 반복 권한·폴더 조회 최적화: `20261006065155_sabangnet_mall_urls_batch_performance.sql`.
  엑셀 읽기는 Web Worker로 처리하며 기존 조회·수정 권한은 동일하다.
  등록 직전 원본 스냅샷: `docs/backups/sabangnet-pre-url-20261006.xlsx`.
  검증: `npm run verify:sabangnet-urls`.
- `mall_product_name`에 원본 다운로드의 `상품명(송신)`을 업체별로 보존한다.
  MD 상품명은 이 값을 표시하며, 없으면 `업체 상품명 미등록`으로 표시한다.
  사이트의 실시간 상품명 수집 값은 아니다. 추가 마이그레이션:
  `20261006080935_sabangnet_mall_product_names.sql`.
  기존 URL은 원본 파일명·행 번호·업체명·쇼핑몰 코드·URL이 모두 일치하는 행에만
  빈 상품명을 채웠다. URL·사방넷 상품·M번호 연결은 변경하지 않는다.
  같은 사방넷 상품 UUID의 다른 업체 URL은 개인 탭 표시 설정과 관계없이 비교 링크로 제공한다.

## MD 업체별 상품 보기

- 2026-10-07 `AI 웹 검색 · 시험` 수집 방식을 추가했다. 개발/배포 모두 동일한 인증된
  `md-price-refresh`에 `mode='web-search'`로 요청하며 직원용 확장 설치가 필요 없다.
  기존 AI 모델/서버 키로 Responses API의 `web_search`를 사용한다. 등록 업체 도메인으로
  검색을 제한하고 링크당 도구 최대 3회·55초, 같은 방식의 1분 이내 기록을 재사용한다.
  모델 설정이나 원본 URL/상품 데이터, RLS를 바꾸지 않는다. 상품명은 검색 힌트이며 일치 조건이 아니다.
  `rule_state='web-search-v1'`, `evidence`의 버전 있는 JSON에 참고가·AI 인용·실제 도구 출처·호출 수를 보존한다.
  업체/상품 ID 및 스마트스토어 판매자 경로를 검사하고 검색 출처를 클릭할 수 있게 표시한다.
  전체 출처 본문을 독립 검증할 수 없으므로 검색 가격은 `status='unknown', price=null`을 유지한다.
  참고가는 최신 판매가나 판매 중 상태를 보장하지 않으며 자동 가격 비교/최근 성공가에 들어가지 않는다.
  사용량은 `action='web_search_price'`로 토큰/시간을 기록한다. 웹 검색 호출료는 토큰 요금과 별도다.
  검증은 `npm run verify:md-price`, 실검증은 `scripts/verify-md-price-live.mjs --web-search`로 한다.
- MD 이벤트 시안의 `가격 최신화`는 선택한 샘플 이벤트의 현재 업체·비교 업체 URL만 조회한다.
  이벤트 참여·정상가·협의 가격은 예시이며, 실제 이벤트 계약 판정 기능은 아니다.
- `md-price-refresh`는 JWT + 기존 URL의 사용자 RLS + `md_price_can_refresh`의
  `app.can_edit_brand`를 확인한다. 브라우저는 가격·규칙 테이블을 읽기만 한다.
  서버 쓰기는 확인된 브랜드와 URL UUID로 한정한다. 원본 URL·상품·M번호는 변경하지 않는다.
- 2026-10-07 로컬 개발 화면은 **Python Playwright 렌더 → 상품 영역의 표시 본문 → 서버 AI 가격 판독**을 쓴다.
  `npm run setup:md-price`로 Python 가상 환경/Chromium을 한 번 설치하고 `npm run dev`로 실행한다.
  Vite의 인증된 `/__md-price-refresh`가 비공개 stdin/stdout Python worker를 필요할 때 시작한다.
  별도 포트·로그인 계정·개인 브라우저 쿠키·추가 API 키는 사용하지 않는다. Python에는 상품 URL만 전달한다.
  현재 배포 빌드에는 로컬 worker가 없으므로 기존 HTTP 본문 수집을 유지한다. 배포 사이트에서 같은 방식을
  쓰려면 별도 실행 서버 연결이 필요하다. 야간 자동 실행은 없다.
  `md_price_rules`의 기존 규칙은 보존하지만 이 경로에서는 읽거나 갱신하지 않는다.
  렌더 관찰은 `rule_state='browser-text-v1'`, HTTP 관찰은 `text-v1`로 구분한다.
- 로컬 요청도 JWT 검증, URL RLS, 브랜드 편집 권한, 업체 활성 여부를 검사한 뒤 수집한다.
  Edge에서 같은 검사를 반복하고 수집 본문은 비신뢰 자료로 취급한다. 클라이언트가 준 가격은 받지 않는다.
  본문 크기·업체 도메인·등록 상품 ID 이동·원문 인용·금액을 서버에서 검사한다. 확인 이력은
  인증된 사용자가 제출한 수집 근거이며 사이트에서 서명한 가격/계약 위반의 확정 증거가 아니다.
- 스크립트·스타일·메뉴·추천/리뷰와 명시적 숨김 영역을 제외하고 가격 주변 문맥을 최대 18,000자로 보낸다.
  상품 JSON-LD는 보조 정보일 뿐, 본문에 없는 가격을 채택하지 않는다. 수집 HTML은 비신뢰 자료이고
  AI는 실행 코드나 CSS 대신 정형 JSON의 가격·상품명·판매 상태·조건·원문 인용을 반환한다.
  기존 `md_price_rule_discovery` AI 설정과 서버 Secret을 재사용하며, 기존 사용량 로그에
  `action='read_crawled_price_text'`로 입력/출력 토큰과 AI 시간을 기록한다. 모델 설정은 바꾸지 않는다.
- 명시된 판매가 또는 일반 상품 쿠폰 적용가를 조건과 함께 표시한다. 회원 등급·카드·첫구매·앱 전용
  혜택과 원문에 없는 계산 가격은 비교에서 제외한다. 상품명·가격·판매 상태 인용의 원문 존재와
  금액 일치를 서버에서 검사한다. 상품은 등록 URL과 이동 후 업체/상품 ID로 식별하며,
  2026-10-07부터 직접 수집 시 등록 상품명은 AI에 전달하거나 유사도 비교하지 않는다. 번역·홍보 문구·색상 개수 등
  업체 상품명 변경이나 등록 상품명 누락만으로 수집을 보류하지 않는다. 페이지 본상품의 표시 가격을
  읽고, 페이지 상품명 자체의 원문 근거는 확인한다. 옵션 목록에서 최저가를 임의 선택하지 않는다.
  동일 SKU/옵션의 실물 검증은 아니므로
  `option_verified=false`를 유지한다. AI 해석 오류 가능성은 남으며 실제 화면 대조가 필요하다.
  상품 쿠폰의 조건도 원문의 연속 구절 그대로 반환하도록 요청하고 검증한다. 요약 문장을 원문
  인용으로 인정하지 않는다. AI가 성공으로 판단했어도 검증에서 보류되면 이유와 해당 공개 근거를
  `[md-price] 가격 근거 검증 보류`로 남겨 접속 실패와 구분한다.
- URL 존재만으로 판매 중이라 하지 않는다. InStock/활성 구매 근거가 필요하다.
  품절·페이지 없음·접근 차단·불명·연결 실패를 구분한다. 가격 없는 결과를 0원/정상으로 처리하지 않는다.
- `md_price_checks`는 실제 확인 이력, invoker 뷰 `md_price_latest_checks`는 링크별 최신 결과와
  마지막 성공 가격을 반환한다. 이전 가격은 과거 값으로 표시하고 현재 비교에 쓰지 않는다.
- 요청은 현재 이벤트의 DB 링크 UUID별로 최대 3개 동시 실행하며 같은 호스트는 순차 처리한다.
  Python 브라우저는 최대 2개 페이지, 요청마다 새 비로그인 세션으로 실행하며 본문이 안정화될 때까지 기다린다.
  SSG는 2026-10-07 동일 상품/설정 비교에서 headless 403, 창을 띄운 모드 200을 확인하여 로컬에서만
  별도 Chromium 창으로 읽는다. 창은 수집 완료 시 닫으며 로그인·개인 쿠키를 가져오지 않는다.
  화면을 표시할 수 있는 PC가 필요하며, 다른 환경이나 모든 상품에서의 성공을 보장하지 않는다.
  29CM·무신사·자사몰·SSG는 본상품 패널을 읽고 추천/리뷰/숨김 요소와 그 구매 버튼을 제외한다.
  SSG 패널이 없으면 빈 근거로 반환해 추천 상품으로 대체하지 않는다. 가격 선택은 AI와 서버 검증이 담당한다.
  일반 회원 구매 필요 조건과 회원 등급/첫구매 전용 할인은 구분한다. 옵션 미검증 표시는 유지한다.
  중지는 진행 중 요청 완료 후 남은 요청을 시작하지 않는다. 1분 이내 **새 방식** 관찰만 재사용하고,
  서버 lease는 같은 URL UUID의 중복 실행을 막는다. 서버에서도 브랜드별 업체 활성 여부를 확인한다.
  도메인 허용 목록·동일 업체 리다이렉트 검사·상품 ID 이동 검사를 유지한다. 브라우저의 내부망/로컬주소 요청과
  이미지/영상/폰트 로드는 차단한다. 접근 제한/CAPTCHA는 우회하거나 로그인하지 않는다. 실제 등록 주소인
  `masmarulez001.cafe24.com`, `gift.kakao.com`을 추가하며 임의 cafe24 호스트 전체를 허용하지 않는다.
- 응답은 수집·텍스트 추출·AI·전체 처리 시간, 입력 글자와 토큰 수를 반환한다. UI는 총 경과 시간,
  실제 새 가격/분석/재사용 건수와 링크별 수집·AI·응답 시간을 표시한다. 재사용은 평균에서 제외한다.
  실행 속도 요약은 현재 화면 세션용이며 `[md-price]` 로그에도 경로·마지막 입력과 함께 남는다.
- 렌더 후에도 상품 근거가 없거나 접근이 제한되면 미확인/차단으로 남긴다.
  메타데이터 가격만으로 대신 채우지 않는다. 스마트스토어 등의 접속 제한은 별도 문제로 남을 수 있다.
- 일반 Chrome 스마트스토어 확장 실험은 `scripts/md-price-extension/README.md`를 따른다.
  현재는 사용자가 누른 상품 탭의 표시 본문을 loopback 수신기와 `.tmp`에 저장하는 시험 도구다.
  실제 Chrome의 수집 성공을 확인하기 전까지 기존 가격 최신화에 연결하지 않는다.
  Supabase/AI 호출이나 가격 저장은 하지 않으며, 합성 DOM 통과를 실사이트 성공으로 간주하지 않는다.
- 마이그레이션: `20261006084559_md_price_collection.sql`, `20261006085625_md_price_latest_view.sql`.
  검증: `npm run verify:md-price`; 실제 수집 검증은
  `node scripts/verify-md-price-live.mjs <등록된 업체 도메인> --browser`로 명시적으로 실행하며 실제 확인 이력이 남는다.
  렌더 회귀 검증은 `PLAYWRIGHT_BROWSERS_PATH=.tmp/md-price-browsers` 환경에서 가상 환경 Python으로
  `scripts/md-price-browser/verify.py`를 실행한다. 쇼핑몰 접속 없이 합성 DOM으로 검사한다.
  본문 추출 회귀 검증은 `scripts/verify-md-price-document.ts`를 Deno에서 실행한다.
  상품 내부 header 보존, Cafe24 `displaynone` 품절 버튼 제외, 추천 상품 제거,
  메타데이터와 본문 분리를 검사한다. 실행 예:
  `npm exec --yes --package=deno -- deno run --node-modules-dir=none --no-config --no-lock --allow-env scripts/verify-md-price-document.ts`.

- `/product-work/md`의 업체 탭은 `sabangnet_mall_urls`에 저장된 활성 업체와
  사방넷 상품을 UUID로 연결한다. M번호 미연결 상품도 표시하고, 연결된 M번호는
  모두 표시한다. 업체별 50행 페이지와 검색·M번호 연결 상태 필터를 제공한다.
- MD URL 조회는 같은 브랜드의 `code_usage_targets.active=true`인 업체만 조인해
  가져온다. 업체 활성 목록을 쿼리 키에 포함해 활성/비활성 변경 때 다시 조회하며,
  다른 업체 비교 링크·개수·가격 최신화 대상도 이 목록을 사용한다. 개인 표시 설정으로
  숨긴 활성 업체는 비교에 포함한다. 사방넷 코드 관리의 원본 URL 조회는 전체를 유지한다.
- 기존 MD 작업 표는 `내 상품` 탭에 유지한다. 업체별 상품 목록은 상품 불러오기
  작업 목록과 별개이며, 상품·URL·M번호 연결 원본을 수정하지 않는다.
- `md_mall_display_preferences`는 사용자·브랜드별 UI 표시 설정이다.
  설정이 없으면 해당 브랜드의 등록 업체 탭 전체, 빈 배열을 저장하면 모두 숨긴다.
  직원 본인이 표시 업체를 선택하며 계정별 DB 저장으로 다른 컴퓨터에도 적용된다.
  이는 담당 업체 배정이나 업체 데이터 접근 제한 기능이 아니다.
- RLS는 본인 UUID와 기존 `app.can_read_brand`를 확인한다. 타인의 설정은 읽거나
  수정할 수 없다. 같은 브랜드에 실제 등록된 업체 UUID만 저장하도록 트리거로
  검증한다. 여러 브랜드의 설정은 단일 upsert로 원자 저장한다.
- 마이그레이션: `20261006075425_md_mall_display_preferences.sql`.

## Masma Finder

- 앱은 Supabase Google 로그인만 쓴다. Finder 승인은 `masma_finder_users`이고
  Atelier `profiles.status = active`와 분리한다.
- `app.can_use_masma_finder(brand_id)`가 Works·입고·이동·라벨·첨부 Storage를 연다.
  회사 셸 전역 `can_read_brand`는 넓히지 않는다. 창고 파인더 RPC만
  `can_read_brand OR can_use_masma_finder`다.
- 사전 이관된 승인 이메일은 첫 로그인에 `active`로 붙고, 신규는 `pending`이다.
  승인·취소는 `list_masma_finder_users` / `set_masma_finder_user_status`와
  감사 테이블 `masma_finder_access_audit`를 쓴다.
- Works 첨부는 `masma-finder-works` 버킷의
  `brands/{brand_id}/works/{task_id}/{kind}/...` 경로다. 파일 10MB, 종류별 3개.
- 라벨 OCR은 `extract-label-from-image`, 재고 수량은 `firebase-product-onhand`.
  Firebase service account와 Gemini 키는 Edge Function secret에만 둔다.
- 스냅샷·현재 DB 백업·이메일/날짜/첨부 경로 병합·해시 대조:
  `scripts/masma-finder-migrate/`. 적재 대상은 기존 `Atelier` 프로젝트다.
  원본 Firebase는 전환 검증이 끝날 때까지 삭제하지 않는다.
- Works 프론트는 `masma_finder/src/lib/works/` Provider가 Realtime을
  채널당 한 번만 구독한다. 두 입고 패널은 같은 데이터를 필터만 한다.
- Dashboard Authentication → Providers → Google을 `Atelier`에서만 켠다.
  Redirect URL은 masma_finder 배포 origin과 `http://localhost:3000`을 넣는다.
- Edge Function secret: `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`.
  브라우저는 Firebase 키를 갖지 않는다.
- 롤백: masma_finder 배포를 직전 빌드로 되돌리고 Firebase 원본은 그대로 둔다.
  Supabase Finder 테이블은 지우지 않는다.

## 로그인과 계정

### 부서 기본 업무와 기획안·작업 요청 연결 (2026-10-27 적용)

- `20261027044909_department_work_access.sql`은 부서 UUID·기존 지정 권한·확정된 운영 계정 3개로
  기본 업무의 생성·수정을 판정한다. `get_my_basic_work_access()`가 화면에 같은 결과를 제공한다.
  기존 관리자·승인·권한 지정 함수와 일반 업무의 최상위 삭제 기준은 확대하지 않는다.
- 기획안은 nullable `created_by`로 실제 작성자를 기록한다. 기존 이름으로 작성자를 추정하지 않는다.
  조회는 공유하고 수정·삭제는 작성자와 확정된 운영 계정 3개만 허용한다. 중국팀은
  `apply_china_work_order`로 지정한 지시서의 배정·확인·발송 값만 수정한다. 작업지시서
  화면의 담당자 탭은 `china_work_assignees`이며 중국팀 업무 권한으로만 바꾼다.
- `20261027044916_work_requests_storage.sql`은 회사 소유 작업 요청·메시지·첨부·작업시간·중복 명령
  테이블과 `company-work-requests` 비공개 버킷을 추가한다. 요청자·작업자·관리 담당자를 UUID로
  확인하며, 단계 변경과 수정 버전·중복 요청을 서버에서 검증한다. 요청자·작업자별 대화도 분리한다.
- 원격 적용 전 현재 함수·정책과 사용자·승인 내역의 스냅샷을 확인한다. DB→`styled-image`
  권한 연결→프런트엔드 순서로 적용한다. 복구 시 프런트엔드·Edge를 직전 버전으로 돌리고,
  이번에 추가한 기획안/상품 보호 트리거와 INSERT/UPDATE 정책을 제거한 뒤 스냅샷의
  기존 함수·정책·실행 권한을 복원한다. 새 작업 요청 RPC의 authenticated 실행 권한을
  회수해 추가 변경을 중단하되 작성자 열·신규 테이블·첨부의 업무 자료는 삭제하지 않는다.
  로그인·승인 상태·승인자·권한 지정 내역은 적용 전후 해시로 비교하고 변경하지 않는다.
  기존 배포 클라이언트의 지시서 전체 저장에서도
  중국팀의 최신 진행 값은 같은 지시서에 병합해 보존한다.
  두 마이그레이션과 `styled-image` v13을 사용자 승인 후 공유 DB·서버에 적용했다.
  실제 직원 전환 JWT로 부서·예외 계정 권한, 작업 요청 저장·재조회·중복 방지,
  비공개 첨부 접근과 Realtime 이벤트를 검증했다. 검증 요청·첨부는 정리했고,
  기획안 작성자·타인 수정 차단·예외 계정 저장 검증은 트랜잭션 롤백으로 수행했다.

- 로그인은 Google OAuth가 기본이다. 회사 도메인이 없어 모든 Google 계정을 받고,
  `profiles.status`가 `active`일 때만 회사 셸에 들어간다.
- 신규 사용자는 본명만 입력해 승인을 요청한다. 소속 부서는 신청 화면에서 고르지 않고
  승인자가 승인할 때 지정한다. 신청·재신청은 기존 부서·직책·업무 권한을 덮어쓰지 않는다. 승인 전에는 회사 셸에
  들어가지 못한다. 승인과 직책 지정은 관리자 또는 직책 관리 부서만 한다. 처음에는
  `운영지원팀`의 `팀장`·`이사`다. 담당 브랜드를 고르지 않는다.
- Google 계정의 표시 이름이나 이메일 앞부분은 본명 원본으로 쓰지 않는다.
  `app.handle_new_user()`는 `display_name`을 비워 두고, 신청자가 직접 입력한다.
  이름은 2~50자의 문자이며 공백·하이픈·아포스트로피·가운데점·마침표만 허용한다.
  `profiles.name_confirmed_at`이 비어 있는 활성 직원은 다음 로그인 때 한 번
  본명을 다시 입력한다. 확인한 뒤에는 본인이 이름을 바꾸지 못하고, 운영지원팀
  또는 관리자만 멤버 화면에서 고친다. 과거 작업 이력의 이름 스냅샷은 소급하지
  않는다.
- 직원은 E&J `profiles` 한 명이다. `profiles.company_id`와 `departments`는 회사
  공통 축이다. 상품 데이터 파트(`planning|design|md|logistics|data`)는
  `profile_capabilities`로 따로 둔다. 부서와 역량은 다를 수 있다.
- 조직도 명단은 `list_org_chart_members()`다. 재직 중인 직원만 호출할 수 있고,
  재직자 이름·직책·소속만 반환한다. 프로필 행 전체 조회는 본인 또는
  `app.can_view_members()`로 그대로 둔다.
- 승인된 직원은 모든 브랜드를 조회한다. 수정은 관리자이거나 업무 역량이 하나
  이상 있어야 한다. 화면은 역량별로 쓰기 버튼을 가리지만, DB 쓰기는
  `app.can_edit_brand`가 막는다.
- 권한 판별 함수는 PostgREST에 노출되지 않는 `app` 스키마의 security definer로 둔다.
  `app.can_read_brand`는 승인된 회사 직원, `app.can_edit_brand`는 승인+역량이다.
- `brand_members`는 더 이상 입장 조건이 아니다. `is_lead`는 브랜드 책임자
  (설정·AI) 표시용으로만 남긴다. 모든 직원에게 브랜드 멤버 행을 만들지 않는다.
- `brands` SELECT는 로그인 사용자 전체. 승인된 직원은 앱에서 전 브랜드 데이터를
  한 회사 셸에서 본다. INSERT/DELETE는 관리자, UPDATE는 관리자 또는 해당 브랜드
  책임자다. `companies` SELECT는 승인된 사용자만.
- 로그인한 활성 직원의 기본 화면은 E&J 회사 홈이다. 상품·코드·물류는
  회사 경로에서 전 브랜드를 조회하고, 기존 행 수정은 그 행의 `brand_id`를
  쓴다. 신규 생성·업로드·설정만 브랜드를 하나 고른다. `/b/:slug` 작업장은
  호환 리다이렉트만 남긴다.
- **기획안과 사내 채팅이 회사 소유 예외다.** 기획안은 `product_drafts.company_id`가
  필수이고 `brand_id`는 비워 둘 수 있다. 브랜드는 처음부터, 기획 중에, 또는 출시
  확정·상품 승격 직전에 정한다. PL번호는 회사 공통 `UNIQUE (company_id, draft_no)`
  이며 생성 때 정하고 브랜드를 바꿔도 유지한다. 채팅은 아래 「사내 채팅」을
  따른다. `styles`·코드·물류 등 운영 행의 `brand_id NOT NULL` 경계는 그대로다.
- 가입 화면은 두지 않는다. Google 신규 사용자도 Auth 가입 경로를 쓰므로 자체 가입은
  켜 두고, 외부인 차단은 승인 단계가 담당한다.
- 개발 중에는 `DEV LOGIN` 버튼(`dev@atelier.local`)을 쓴다. 배포 전에
  `LoginPage` 버튼, `.env.local`의 `VITE_DEV_LOGIN_*`, Supabase 개발 계정을 지운다.
- 세션·프로필은 `src/lib/supabase/auth.tsx`, 멤버 승인은
  `src/features/settings/MembersPage.tsx`다.

## 회사 휴가 신청과 승인

- `company_leave_requests`는 회사 소유 인사 데이터다. `company_id`와 직원 UUID에
  귀속되며 상품 브랜드의 `brand_id`를 붙이지 않는다. 기존 회사/브랜드 권한은 변경하지 않는다.
- 마이페이지의 연차·반차·반반차·야근·외근·재택·출퇴근 정정을 실제 저장한다. 알림은 아직 UI 시안이다.
- 외근·재택은 여러 날을 한 신청으로 저장하며 시각은 매일의 근무 시각이다. `place`(200자 이하)는
  외근에 필수, 재택에 선택이고 다른 종류는 DB가 비운다. 연차 외 휴가·야근·정정은 날짜별로 저장한다.
- 대기·승인 신청끼리 시간 구간이 겹치면 막는다. 외근·재택은 반차·반반차·야근과 같은 시간에 둘 수 있다.
  출퇴근 정정은 겹침 검사에서 빼고 같은 날짜의 대기 정정만 하나로 제한한다.
- 출퇴근 정정은 실제 출근·퇴근 시각과 사유가 필수이며 오늘(한국시간) 이후 날짜는 막는다.
  승인돼도 `attendance_clock_ins` 원본은 바꾸지 않는다. 내 근태 달력이 그 날짜의 가장 최근 승인 정정 시각을
  `정정` 표시와 함께 보여 준다.
- 활성 직원은 본인 신청만 조회·등록하고 대기 신청만 취소한다. 같은 회사의 활성 운영지원팀과
  개발자 계정과 활성 대표이사는 같은 회사의 전체 신청을 조회한다. 승인·반려는 부서별 지정 승인자만 가능하며 운영지원/검수 권한과 분리한다.
- RLS와 invoker 트리거로 소유자·회사·재직 상태·상태 전이를 검증한다. 직원/부서명은 등록 시 DB에서
  스냅샷으로 만들고, 요청 원본과 등록 일시는 수정하지 않는다. 처리자·처리 일시도 DB에서 정한다.
- 반려 사유는 필수다. 본인 신청은 다른 지정 승인자가 처리하며 삭제 권한은 주지 않는다.
  중복 대기/승인 구간은 직원별 트랜잭션 잠금으로 검사하고 이미 처리된 신청의 재처리는 막는다.
- 초기 신청 시간 기준은 09–18시, 휴게 12–13시 제외, 반차 4시간/반반차 2시간이다.
  연차 부여·연도 초기화와 출퇴근 원본 반영은 별도다. 2026-10-29부터 신규 연차·반차·반반차 등록 시 명부 잔여일을 자동 차감하고 해당 등록 취소 시 복원한다. 기존 연차 현황 입력 시안과 실제 명부 잔여는 구분한다.
- 목록은 저장 후 Query 무효화, 활성 화면에서 30초 간격 조회와 수동 새로고침으로 동기화한다.
- 마이그레이션: `20261008015501_company_leave_requests.sql`,
  `20261008015815_company_leave_company_scope.sql`, `20261013062507_personal_work_requests.sql`.
  DB 권한·승인/반려/취소 검증은 `supabase/tests/company-leave-requests.sql`, 외근·재택·정정의 장소·여러 날·겹침·정정 규칙과
  승인 경로는 `supabase/tests/personal-work-requests.sql`을 postgres로 실행하며 테스트 데이터는 모두 롤백한다.

## 부서별 연차·야근 승인자

- 운영지원의 `승인자 설정`에서 `department_request_approvers`에 회사·부서·종류별 승인자와 선택 대체 승인자를 저장한다.
  근태(`type=leave`: 휴가·외근·재택·출퇴근 정정)와 야근(`type=overtime`)은 별도로 지정한다.
  외근·재택·정정은 새 승인자 종류 없이 기존 `leave` 승인자가 처리한다. 같은 회사의 활성 직원만 선택할 수 있다.
- 설정 조회는 같은 회사의 활성 직원, 설정 쓰기는 같은 회사의 운영지원/개발자만 허용한다.
  비공개 guard가 재직·회사·활성 부서를 검증하고 수정자·시각을 기록한다. 설정 키 변경과 삭제는 금지한다.
- 운영지원은 전체 신청 현황을 조회하며 소속만으로 승인할 수 없다. 지정된 승인자·대체 승인자는
  마이페이지 `승인할 신청`에서 담당 부서·종류의 신청만 처리한다. 자기 신청은 제외하며 반려 사유는 필수다.
- 변경한 승인자는 기존 대기 신청에도 적용한다. 신청 당시 부서 스냅샷을 기준으로 한다.
  과거 처리자가 담당 해제 후에도 본인이 처리한 이력을 조회할 수 있다. 처리 원본·일시·의견은 유지한다.
- 승인자 미지정·퇴사 시 신청은 대기로 보존하고 설정 후 처리한다. 미지정 상태를 신청 화면에 안내한다.
- 야근은 기존 신청 테이블에 `kind=overtime`으로 저장한다. 날짜별 시각과 사유가 필수이며
  중복 대기/승인 구간, 본인 취소, 직접 승인 차단은 휴가와 같은 서버 검증을 적용한다.
  야근 수당 계산·실제 근태·알림과 연차 잔여일 차감은 미연결이다.
- 마이그레이션: `20261008074142_department_request_approvers.sql`.
  `supabase/tests/department-request-approvers.sql`은 지정·유형 분리·대체 승인·운영지원 승인 차단·본인 승인 차단·담당 변경을 검증하고 롤백한다.

## 월별 출근시간 설정

- 운영지원 근태는 `전체 근태 관리`와 `출근시간 확인`으로 나눈다.
  월별 근태 화면은 아직 홈의 출근 기록을 쓰지 않으며, 출근 기준만 저장된 설정을 사용한다.
- `attendance_start_settings`는 회사/월/부서 기본값과 회사/월/직원 값을 저장한다.
  같은 월에 직원 개별 설정이 우선한다. 미설정은 9시/10시로 자동 채우지 않는다.
- 부서 저장은 해당 월 재직 직원의 부서 기준을 기록하고 직원 개별 예외는 유지한다.
  직원별 월 기록을 남기므로 이후 소속 변경으로 저장된 과거 기준이 바뀌지 않는다.
  직원 설정에서 `부서 기준 따르기`를 저장하면 해당 월 부서값으로 되돌린다.
- 같은 해의 적용 마지막 월까지 원자 저장한다. 범위 밖 월은 수정하지 않는다.
  출근 시각 외 초과 기준(0–60분)을 저장하고, 실제 퇴근·휴게 기준과 휴가 신청 시간은 변경하지 않는다.
- 조회는 같은 회사의 활성 운영지원팀/개발자, 대표이사, 그리고 담당 부서의 승인자·대체 승인자에게 허용한다.
  승인자는 현재 담당 부서 직원의 월별 값과 그 부서 기본값만 본다.
  저장은 운영지원팀/개발자가 부서 기본값과 직원 값을 저장할 수 있다.
  근태(`leave`) 또는 야근의 승인자·대체 승인자는 담당 부서의 직원별 값만 저장하며, 부서 일괄 저장은 할 수 없다.
  정하는 화면은 마이페이지 `출근시간`이고, 운영지원 `출근시간 확인`은 직원별 저장값을 본다.
  테이블 직접 쓰기는 허용하지 않는다.
  공개 invoker RPC가 `app`의 보호된 함수에 위임하며, 대상 회사·부서·직원과 적용 월을 검증한다.
  회사별 트랜잭션 잠금으로 부서 저장과 개인 예외 저장의 충돌을 방지한다.
- 마이그레이션: `20261008021505_attendance_start_settings.sql`, `20261012022050_approver_attendance_start.sql`.
  `supabase/tests/attendance-start-settings.sql`은 저장·개인 예외 보존·부서 복귀·월 격리·접근 권한을
  검증하고 모두 롤백한다. 순수 기준 선택 검증은 `attendance-start-settings.verify.ts`다.

## 홈 출근 기록

- 홈 캘린더의 `출근하기`는 오늘 출근이 없을 때만 가운데에 보인다.
  누르면 한국시간 분 단위로 `attendance_clock_ins`에 직원·날짜·출근 시각을 한 번 남긴다.
  같은 날 다시 눌러도 처음 시각을 유지한다.
- 본인만 자기 기록을 조회한다. 운영지원·개발자와 대표이사는 같은 회사 기록을 조회할 수 있다.
  직접 쓰기는 허용하지 않고, 공개 invoker가 `app.clock_in_today`에 위임한다.
- 마이그레이션: `20261012025011_attendance_clock_ins.sql`.
  `supabase/tests/attendance-clock-ins.sql`은 저장·중복 유지·타인 조회 차단·직접 쓰기를 검증하고 롤백한다.

## 지각 사유서 첨부

- 2026-11-05 클라이언트의 204 완료 응답과 실패 시 첨부 보존·재첨부는 [LATE_STATEMENT_ATTACHMENTS.md](LATE_STATEMENT_ATTACHMENTS.md)를 따른다. 기존 DB 함수·정책·권한·업무 원본은 변경하지 않는다.
- 오늘 지각으로 출근한 직원이 My home에서 사유서를 작성한다. `late_arrival_statements`는 직원·날짜당 하나다.
- 상세 사유의 서류는 비공개 `company-late-statements` 버킷에 둔다. 경로는
  `companies/{company_id}/late-statements/{statement_id}/{file_id}`이고, 파일당 20MB, 사유서당 5개다.
  한글 파일 이름은 DB에 두고, 저장이 끝난 파일만 사유서와 같은 사람(본인, 조직 배치 수정 권한, 회사 검토 권한)이 받는다.
  실행 파일은 거절한다. 기존 사유서 본문과 출근 기록은 바꾸지 않는다.
- 사유서 하단의 누적 칸은 해당 연도 1월 1일부터 사유서 날짜까지 근무일 지각 횟수와 분 합계다.
  `attendance_starts_between`은 본인, 또는 사유서를 볼 수 있는 사람에게 그 직원의 월별 출근 시각만 돌려준다.
  출근 기록과 기준 저장은 바꾸지 않는다.
- 제출하면 소속 부서의 통합 승인자에게 알림이 간다. 본인이 승인자면 대체 승인자에게 간다.
  그 사람이 확인하면 부서장 칸에 이름과 날짜가 남고, 지각 관리의 인사 확인 대기에 오른다.
  지각 관리에서 확인을 누른 사람이 인사 담당이 되며, 작성자에게 확인 알림이 간다.
  부서장이 없으면 인사 확인만 받는다. 열람만으로는 담당자가 되지 않는다.
- 마이그레이션: `20261102141000_late_arrival_statements.sql`, `20261102145000_late_arrival_statement_files.sql`, `20261102150000_attendance_starts_between.sql`, `20261102152000_late_statement_review.sql`.

## 내 월별 근태와 퇴근 기록

- 마이페이지 기본 탭 `내 근태` 하나에서 일요일부터 시작하는 7일 달력/목록으로 본인 출근·퇴근 시각과
  근태 신청을 상태별로 보고, 같은 화면에서 신청·대기 취소·출퇴근 정정을 한다. 별도 `근태·신청` 탭은 없앴다.
  출퇴근 조회는 인증 사용자 ID와 선택 월을 필터하고, 신청은 본인 신청 전체를 읽어 날짜별 표시와 겹침 검사에 쓴다.
  기존 RLS·회사 경계·테이블 직접 쓰기 금지는 유지한다. 관리자도 이 화면에서는 본인 기록만 조회한다.
- `attendance_clock_ins.clock_out_at`은 nullable timestamptz다. 기존 출근 원본은 수정하지 않으며,
  과거 퇴근 시각을 추정하거나 자동 채우지 않는다. 표시 시각과 오늘 날짜는 한국시간이다.
- 홈 `오늘의 근무`와 마이페이지에서 오늘 출근 후 `퇴근하기`를 누른다. 공개 invoker `clock_out_today`
  는 비공개 `app.clock_out_today`에 위임하며, 활성 본인의 오늘 기록만 행 잠금 후 서버 시각을 분 단위로 저장한다.
  인자로 직원·날짜·시각을 받지 않고 최초 퇴근 시각을 유지한다. 출근 전·미로그인·비활성 직원은 기록할 수 없다.
  오늘 퇴근만 `undo_clock_out_today`로 비울 수 있다. 출근 시각과 다른 날 기록은 바꾸지 않는다.
- 신청을 표시해도 승인 원본·연차 잔여일은 변경하지 않는다. 달력은 출퇴근이 없는 날을 비워 두고
  목록은 `—`로 표시한다. 운영진처럼 출퇴근을 찍지 않는 계정도 따로 처리하지 않는다.
  미기록만으로 결근을 판정하지 않는다. 오늘의 근태는 조회 월과 관계없이 상단에 표시한다.
- 마이그레이션: `20261012034832_attendance_clock_out.sql`, `20261012081000_undo_clock_out_today.sql`.
  `supabase/tests/attendance-clock-out.sql`은 출근 전 차단·중복 보존·서버 시각·출근 원본 보존·직접 쓰기/anon 차단·타인 격리를 검증하고 롤백한다.
  `npm run verify:my-attendance`는 한국시간 경계·윤년·월을 넘긴 신청·미래 표시·최근 승인 정정 표시와 원본 불변을 검증한다.
  `npm run verify:personal-requests`는 휴가 시간·겹침·외근/재택 예외·정정 규칙을 검증한다.

## 화면 위치별 회사 공지

- `company_notices`는 회사 소유 안내 글이다. 브랜드가 아니라 `company_id`로 구분하고,
  `slot`은 공지가 보이는 화면 자리다. `my-attendance`는 내 근태 상단,
  `company`는 My home 회사 공지, `department`는 My home 부서 공지다.
  `department_id`가 비어 있으면 회사 전체, 있으면 그 부서만 본다.
- 재직 직원은 게시 중이고 한국시간 기간 안인 회사 전체 공지와 자기 부서 공지만 읽는다.
  운영지원의 저장·삭제는 `app.can_edit_org_assignment()`만 가능하고, 직접 insert/update/delete는 없다.
  예외로 `department` 공지는 그 부서의 팀장·이사가 자기 부서 글만 등록·수정·삭제할 수 있다.
  공개 함수 `save_company_notice`, `delete_company_notice`가 비공개 함수에 위임한다.
- 마이그레이션: `20261020021000_company_notices.sql`, `20261020110000_company_notice_boards.sql`, `20261021120000_department_notice_managers.sql`.
  `npm run verify:company-notices`는 게시 기간·대상 정렬과 위치 이름 일치를 검증한다.

## 첫 입력 흐름

앞으로 새로 기획하는 상품은 기획 단계를 거친다.

```
출시 기획 → 기획안 → 출시 확정 상품 → 데이터 시트 / 코드·출고업체
```

### 기획안 비주얼과 출시 일정 저장

- `20261122161836_draft_visual_html.sql`을 승인받아 2026-11-23 공유 DB에 적용했다. 기존 기획안·컬러·임시 저장의 접근 정책을 유지했다.
- `draft_visual_content`는 기획안 UUID 아래에 컬러별 HTML·최종 이미지와 업체별 Top·Buttom을 별도 기록한다. 같은 기획안의 컬러는 업체 템플릿을 공유한다.
- 조회는 기존 기획안·컬러 정책을 따르고, 저장은 기존 기획안 편집 권한을 확인한다. 저장 시 버전이 바뀐 항목은 다시 조회해야 한다. HTML 임시 저장은 기존 개인 임시 저장표를 사용한다.
- `20261123053353_draft_visual_assignments_and_status.sql`을 승인받아 2026-11-23 공유 DB에 적용했다. Visual의 Image·HTML 버튼은 기획안별 상태 조회를 공유한다. 개인 임시본에는 왼쪽 위 삼각형을, 최종본에는 빨간 배경을 표시한다. 상태 조회는 HTML·이미지 본문 대신 컬러 ID와 저장 상태를 반환하며, 최종 저장은 같은 작성자의 해당 임시본 버전만 정리한다.
- Visual 담당자는 기존 기획안 편집 권한으로 여러 명을 지정한다. 기획안에 연결된 회사의 재직 중인 Visual 팀 직원 UUID를 저장한다. 기획안 접근 권한과 기존 Visual 업무 요청의 배정은 각각 기존 정책을 따른다.
- 기획안 INFORMATION 변경 알림은 저장 시점에 지정된 같은 회사 Visual 담당자에게 스펙 문서·사이즈(무게·메모 포함)·패브릭(코팅 포함)의 확정, 확정 해제, 내용 수정만 알린다. 확정 해제는 기존 값을 보존한다. 개인 임시본·변경 없는 재저장·배정 전 변경은 발송 대상에서 제외한다. 종합 알림과 My home 업무는 동일한 수신·읽음 행을 사용하고, 해당 이벤트 상세가 표시된 뒤 그 이벤트만 읽음으로 저장한다.
- 2026-11-24 사용자 승인 후 `20261124131129_draft_visual_information_notices.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261124133540`다. 알림 테이블의 수신자·회사별 읽기 정책, 읽음 RPC 인증 권한, 기획안 수정 트리거 및 실시간 발행 등록을 확인했다. 알림 생성과 읽음 처리는 격리 DB에서 검증했다.
- `20261123062029_draft_shared_color_photos.sql`을 승인받아 2026-11-23 공유 DB에 적용했다. COLOR·Visual Image·HTML·INFORMATION이 같은 컬러 UUID의 공유 사진을 사용한다. COLOR에서 사진을 올리거나 `None`을 선택하면 해당 컬러의 기존 Visual 최종 상태를 해제한다. Visual에서 최종 저장하면 같은 트랜잭션으로 최종 상태와 `product_drafts.specs`의 컬러 사진을 저장한다. 개인 임시본과 이미 전송한 단가요청의 첨부는 별개다. 기존 사진은 적용 전후 비교에서 동일했고, 공유 DB에서 임시 등록·개인 임시본·최종 저장·교체를 검증한 기록은 롤백했다. 기존 최종 사진이 COLOR 사진과 다른 경우 Visual에서 기존 최종본을 다시 저장해 연결할 수 있다.
- 출시 예정일과 확정 상태는 연결된 출시 폴더와 함께 기존 기획안 `specs`에 기록한다. 기존 화면이 같은 폴더에서 기획안을 수정해도 날짜를 유지하며, 폴더를 바꾸면 이전 일정만 정리한다.

### 기획안 AMD·MD 입력과 확정

- 브랜드 관리의 품번 접두어는 `brands.style_number_prefix`에 저장한다. 마스마룰즈의 기존 `M` 형식을 초기값으로 쓰며, 발주 수량 확정 시 각 컬러에 접두어와 `0001`~`9999` 사이의 미사용 번호를 결합한 품번을 등록한다. 네 자리 번호가 소진되면 확정을 막는다. 품번 후보가 바뀌면 발주 창에서 다시 확인한다.
- 수량 확정과 전체 상품 등록은 한 트랜잭션이다. 등록한 품번과 상품 ID는 `draft_team_work.issued_style_numbers`에 보존하며, 재확정은 기존 컬러의 품번을 재사용한다. 품번을 등록한 기획안은 상품이 연결된 브랜드를 유지한다. 이전 수량 확정 건은 필요할 때 화면의 `품번 등록`으로 처리한다. 접두어 변경은 새로 발급하는 품번에 적용한다.
- `20261122163508_draft_team_work.sql`을 승인받아 2026-11-23 공유 DB에 적용했다. 저장 초기 상태는 0건이다.
- `draft_team_work`는 기획안 UUID와 입력 구역을 기준으로 AMD 번호, MD 수량·예상입고일, 가격, 옵션의 입력값과 확정 상태를 기록한다. 모음전 번호는 기획안에, 사방넷·바코드 번호와 수량은 컬러 UUID에 연결한다. 바코드 같은 식별 번호는 앞의 0이 유지되도록 문자열로 저장한다.
- 조회는 기존 기획안 정책을 따르고, 저장은 `app.draft_write_allowed`로 판단한다. 저장 함수는 컬러 UUID와 구역별 버전을 확인한다. 컬러가 바뀌면 AMD·수량 구역은 새 구성으로 다시 확정할 수 있다.
- 기존 수량·가격·옵션은 처음 입력할 때 불러온다. 화면에서 추가한 옵션 유형을 선택해 저장하면 그 기획안의 선택값과 이름을 보존한다. 상품 원장, 실제 발주, 회사 공통 옵션 설정에는 별도 연동이 필요하다.
- 2026-11-24 사용자 승인 후 `20261123081348_draft_sabangnet_partners.sql`을 공유 DB에 적용했다. 서버 적용 번호는 `20261124133502`다. MD 등록·오픈 유형, 업체, 발매 기간과 담당자는 `md-listing`에 저장한다. Visual 업체별 HTML은 같은 브랜드의 사방넷 업체 UUID를 사용하며 기존 템플릿 형식도 유효하다. 공유 DB에서 저장 제약과 검증 트리거가 적용됐는지 확인했고 저장·동시 수정·권한 검사는 격리 DB에서 검증했다.

### 기존 상품 입력

이미 판매 중인 기존 상품은 기획 단계를 거치지 않고 먼저 적재한다.

```
일괄 업로드 → 상품(기획 미지정) → 나중에 실제 출시 기획으로 옮김
```

- `styles.season_id`는 NOT NULL이다. 그래서 시즌을 적지 않은 상품은 코드
  `UNASSIGNED`, 이름 `기획 미지정`인 보관용 `seasons` 행에 담는다. 이 행은 일괄
  업로드가 필요할 때 자동으로 만든다(`ensureUnassignedSeason`).
- 보관용 기획은 임시 보관함이다. 실제 출시 묶음이 생기면 상품의 시즌 열을 바꿔
  옮기고, 비면 지운다.
- 출시 기획이 없어도 일괄 업로드와 한건 등록을 막지 않는다.
- 코드·출고업체는 상품이 생기기 전까지 빈 상태와 안내만 보여 준다.
- 부서별 상품 정보(`/work/:owner`)는 처음부터 비어 있다. 각 사람이 지금 필요한
  상품만 불러 작업한다. 이 작업 목록은 브라우저 UI 상태(`localStorage`)이고
  상품 원본은 `styles`에 그대로 둔다. 전체 상품(`/products`)은 마스터 목록이다.

### 내부 상품 카테고리

- `product_categories`는 브랜드별 내부 상품 분류 트리다. UUID와 `brand_id`,
  같은 브랜드 안의 자기참조 `parent_id`, 형제 순서, 사용 상태를 둔다.
- 카페24 카테고리 번호와 `ALL` 노드는 저장하지 않는다. 상위 분류의 전체 상품은
  이후 상품 연결에서 하위 최종 분류를 재귀 집계해 만든다.
- 설정의 `상품 설정 → 카테고리 관리`에서 생성·조회·이름/상태 수정·형제 순서
  변경·삭제를 수행한다. 하위 분류가 있는 노드는 FK `RESTRICT`로 삭제를 막는다.
- 최초 Masmarulez 트리는 `BAG`, `POUCH`, `APPAREL`, `ACCESSORIES` 아래에 합의한
  실제 분류만 넣는다.
- 상품 연결은 `style_categories`다. M번호가 색상·사이즈 SKU 단위이므로 사방넷
  상품이나 기획안이 아니라 `styles.id`에 붙인다. 열은 UUID, `brand_id`,
  `style_id`, `category_id`, `is_primary`, `sort_order`다.
  - 최하위 카테고리에만 연결한다(`style_categories_prepare` 트리거). 상위 분류의
    상품은 하위 연결을 재귀로 모아 계산하고 따로 저장하지 않는다.
  - M번호마다 대표 1개(`is_primary`, 부분 고유 인덱스)와 추가 분류 여러 개를 둔다.
    자사몰처럼 한 상품을 일부러 여러 칸에 진열하는 경우가 있어서다. 카테고리별
    집계는 대표 기준으로 한다.
  - `styles`와 `product_categories` 모두 `(brand_id, id)` 복합 FK다. M번호를 지우면
    연결도 `CASCADE`로 지우고, 상품이 연결된 카테고리는 `RESTRICT`로 삭제를 막는다.
  - 상품이 연결된 카테고리 아래에는 하위를 만들 수 없다
    (`product_categories_guard_linked_parent`). 만들면 그 상품이 중간 분류에 남는다.
  - 저장은 `set_style_categories(p_brand_id, p_style_ids, p_category_ids)`로만 한다.
    넘긴 M번호들의 연결을 같은 목록으로 통째로 교체하고 첫 번째가 대표다. 빈 목록은
    연결 해제다. 사용 중인 최하위 카테고리만 받으며 `SECURITY INVOKER`다.
  - 기존 `styles.category` 글자 칸은 그대로 두었다(도입 시점에 전부 `미분류`).
    브랜드에 카테고리 트리가 있으면 화면의 `카테고리` 항목은 이 글자 대신 연결을
    보여 주고, 글자 칸을 직접 고치는 입력은 막는다. 열 삭제는 별도 승인 뒤에 한다.
    - 상품 목록·데이터 시트·상품 내보내기의 `카테고리` 열은 연결 경로를 ` | `로
      이어 쓴다. 자사몰·사방넷 가져오기와 같은 형식이다.
    - 상품 일괄 업로드의 `카테고리` 열은 아직 `styles.category` 글자만 고치고,
      연결은 바꾸지 않는다(후속 과제).
- 설정 화면은 노드마다 연결된 M번호 수(하위 합산)를 보여 주고, 삭제·하위 추가가
  막히는 이유를 미리 안내한다.
- RLS는 조회에 `app.can_read_brand`, 쓰기에 `app.can_edit_brand`를 사용한다.
- 로직: `src/lib/supabase/product-categories.ts`,
  `src/lib/supabase/style-categories.ts`,
  `src/lib/products/product-categories.ts`(경로·하위 집계·자사몰 문자열 해석).
  화면: `src/features/settings/ProductCategorySettingsPage.tsx`,
  `src/features/codes/SabangnetCodePage.tsx`,
  `src/features/codes/SabangnetCategoryImportPanel.tsx`,
  `src/features/products/ProductsPage.tsx`,
  `src/features/products/ProductDetailDrawer.tsx`,
  `src/features/products/StyleCategoryEditor.tsx`.
  공용 선택기: `src/components/products/CategoryPicker.tsx`.
  조회 훅: `src/lib/products/use-style-category-index.ts`.
  회귀: `npm run verify:product-categories`.
- 마이그레이션: `20260922092435_product_categories.sql`,
  `20260930191500_style_categories.sql`(원격 적용명 `style_categories`).

### 자사 바코드 일괄 등록

회사에서 이미 발급한 13자리 88코드를 엑셀로 올려 자사 바코드 마스터를 채운다.
앱에서 바코드를 자동 발급하지 않는다.

- 진입점: 자사 바코드 화면의 `일괄 등록`, 또는 `데이터 · 일괄 업로드`의 자사 바코드 탭.
- 한 행 = 바코드 1건. 필수 열은 `88코드 | 바코드 상품명`이고 `M번호`는 선택이다.
- `M번호`는 쉼표·줄바꿈으로 1개 이상 적는다. 1:1·1:N 모두 가능하고 각 구성 수량은 1이다.
- `M번호`를 비우면 구성품 0개로 등록하고, 자사 바코드 화면의 `M번호 미지정` 탭에서
  행별 입력 또는 채우기 엑셀로 나중에 채운다.
- 생성만 한다. 파일 안 중복, 브랜드에 이미 있는 88코드(자사·거래처 포함),
  잘못된 체크디지트, 등록되지 않은 M번호, 같은 행의 반복 M번호는 오류로 제외하고
  나머지 정상·미지정 행만 `save_product_code_with_components`로 저장한다.
- `save_product_code_with_components`는 구성품 배열이 비어 있어도 허용한다.
- 미지정 채우기 업로드는 구성이 빈 코드만 갱신하고, 이미 M번호가 있는 코드는
  덮어쓰지 않는다.
- 바코드 엑셀의 1행 헤더는 자사 바코드 화면의 `항목 관리`에서 관리한다.
  - `88코드`, `바코드 상품명`은 식별·등록에 반드시 필요하므로 이름과 순서만 바꿀 수 있다.
  - 기본 항목(M번호·무게·규격·비고)은 삭제하면 이후 양식에서 숨기지만 기존 값은 지우지
    않는다.
  - 사용자 항목은 텍스트·숫자 유형으로 추가할 수 있고, 이름 변경·순서 변경·삭제가
    가능하다. 값은 `product_codes.values` JSONB에 `barcode_fields.id`를 키로 저장하므로
    헤더 이름을 바꿔도 기존 값이 유지된다.
- 기존 바코드 정보는 자사 바코드 화면의 `정보 일괄 수정`에서 현재 값을 XLSX로 내려받아
  수정한 뒤 다시 올린다. 88코드로 기존 행을 정확히 매칭하고, 관리 중인 헤더만 갱신한다.
  빈 칸은 기존 값을 유지하며 신규 바코드를 만들지 않는다. 바코드 상품명·M번호 변경은
  각각 단건 수정·`M번호 미지정` 흐름을 사용한다.
- 포장 규격(가로·세로·높이)의 단위는 `cm`다. DB 컬럼은 `width_cm`/`depth_cm`/`height_cm`
  (`numeric(8,1)`)이고, 0보다 큰 값만 받으며 소수 첫째 자리까지 허용한다. 무게는 정수
  `g`를 유지한다. 예전 `가로(mm)` 헤더 파일도 읽지만 값은 cm로 해석하며 단위 변환은
  하지 않는다.
- 로직: `src/lib/codes/barcode-import.ts`, 화면: `BarcodeBulkUploadPanel.tsx`,
  `PendingBarcodePanel.tsx`, `BarcodeInfoBulkPanel.tsx`, `BarcodeFieldManager.tsx`.

### 사방넷 코드 관리

사방넷 상품은 바코드·출고 코드가 아니다. `product_codes.kind`를 늘리지 않고
전용 부모·연결 테이블에 둔다. M번호는 함께 출고되는 수량형 구성품이 아니라
색상·사이즈 SKU 목록이며 수량은 저장하지 않는다. 이번 범위는 명시된 M번호와
미연결 상태만 관리하고, 송장 품목명 자동 추론·원장 등록은 연결하지 않는다.

- `sabangnet_products`: UUID, `brand_id`, 사방넷 코드, 상품명, `values` jsonb,
  타임스탬프. `UNIQUE (brand_id, code)`, `UNIQUE (brand_id, id)`.
  `values`는 항목 관리에서 추가한 헤더 값이고 키는 `sabangnet_fields.id`다.
- `sabangnet_fields`: 브랜드별 엑셀 헤더. `system_key`는 `code`·`name`·`styles`.
  사방넷 코드와 상품명은 앱에서 삭제하지 않고 이름만 바꾼다. M번호 리스트는
  양식에서 숨길 수 있다. 사용자 추가 항목은 텍스트 또는 숫자다.
- `sabangnet_product_styles`: `brand_id`, 부모 ID, `styles.id`, 표시 순서.
  `UNIQUE (product_id, style_id)`. 부모·상품 모두 `(brand_id, id)` 복합 FK로
  브랜드 혼입을 막는다. 상품(`styles`) 삭제는 `ON DELETE RESTRICT`다.
  사방넷 부모를 지우면 연결만 `CASCADE`로 같이 지운다.
- RLS는 조회에 `app.can_read_brand`, 쓰기에 `app.can_edit_brand`를 쓰고
  `authenticated`에만 테이블 GRANT를 준다.
- 단건은 `save_sabangnet_product`, 일괄은
  `create_sabangnet_products_bulk`(최대 200행)다. 둘 다 `SECURITY INVOKER`다.
  일괄은 사방넷 코드를 키로 보고, 파일에 있는 헤더 열만 반영한다. 상품명 열이
  없으면 기존 상품명을 유지하고, M번호 열이 없으면 기존 연결을 유지한다.
  M번호 열은 있는데 칸이 비면 미연결이 된다. 추가 항목 열이 없으면 `values`를
  바꾸지 않고, 칸이 비어 있으면 그 항목의 기존 값을 유지한다. 내용이 같은 행은
  저장하지 않는다. 단건 `save_sabangnet_product`는 `p_values`를 함께 저장한다.
- 엑셀 양식 헤더는 `sabangnet_fields`의 현재 이름·순서다. 기본은
  `사방넷 코드 | 사방넷 상품명 | M번호 리스트`와 작성안내 시트다.
  M번호는 선택이며 쉼표·줄바꿈을 허용하고 선행 0을 보존한다.
  사방넷 공식 대량수정 파일의 제목 1행·헤더 2행·안내 3행과
  `품번코드 / [수정불가]`, `상품명`, `M번호 리스트` 별칭도 읽는다.
  항목 관리에 없는 열은 저장하지 않는다.
- HCell 등 `x:` OOXML 접두어 파일은 SheetJS가 빈 시트로 읽는다.
  `src/lib/import/ooxml-spreadsheet.ts`가 zip+deflate-raw+shared strings로
  읽고, 빈 C열 self-closing 셀을 D열로 삼키지 않게 파싱한다.
- 파일 안 코드 중복, 기존 DB 코드, 행 안 M번호 중복, 존재하지 않는 M번호는
  미리보기 오류다. M번호 공란은 정상 `미연결` 등록이다.
- 화면: `/sabangnet-codes`. 전체·연결 완료·M번호 미연결 탭, 행 펼침
  (`M번호 N종`), 단건 CRUD, 일괄 등록, 미연결 인라인 입력.
  로직: `src/lib/codes/sabangnet-import.ts`,
  `src/lib/codes/sabangnet-fields.ts`,
  `src/lib/supabase/sabangnet-products.ts`,
  `src/lib/supabase/sabangnet-fields.ts`.
  헤더 관리 화면은 `SabangnetFieldManager.tsx`다.
  회귀: `npm run verify:sabangnet-codes`.
- 카테고리는 사방넷 상품이 아니라 연결된 M번호(`style_categories`)에 저장한다.
  사방넷 화면은 입력 창구다.
  - `카테고리` 열은 연결 M번호의 대표 경로와 추가 분류 수를 보여 주고, M번호마다
    다르면 `혼합`으로 표시한다. 카테고리 필터는 고른 분류의 하위까지 포함하며
    `미분류`도 고를 수 있다.
  - 수정 창에서 최하위 카테고리 여러 개와 대표를 고르면 연결된 M번호 전체에 같은
    목록을 저장한다.
  - `카테고리 가져오기`는 `사방넷 코드 | 카테고리` 2열 파일을 읽는다. 카테고리 칸은
    카페24 자사몰 표기(` | `로 경로, ` > `로 단계 구분)를 그대로 받는다. `ALL`,
    `홈 메뉴 ALL`, `NEW ARRIVAL`, `… > All`과 더 깊은 경로가 있는 상위 경로는 버리고,
    남은 경로를 파일 순서대로 쓴다. 첫 번째가 대표이고 이름은 대소문자·공백을
    무시해 비교한다.
  - 미리보기는 적용 가능, 카테고리 없음, 중간 분류에서 멈춤, 트리에 없음, 사용 안 함,
    M번호 미연결, 없는 사방넷 코드로 나눈다. 적용 가능한 행만
    `apply_sabangnet_style_categories`(최대 200행, `SECURITY INVOKER`)로 저장한다.
    파일에 있는 코드의 M번호만 교체하고, 카테고리 칸이 빈 행과 파일에 없는 코드는
    기존 값을 유지한다. 같은 파일을 다시 올려도 결과가 같다.
  - `현재 카테고리 내려받기`는 같은 2열 형식(참고용 상품명·확인 열 추가)이다.
- 마이그레이션: `20260922121227_sabangnet_products.sql`
  (원격 적용명 `sabangnet_products`),
  `20260922124337_sabangnet_products_upsert.sql`,
  `20260922163000_sabangnet_fields.sql`(원격 적용명 `sabangnet_fields`),
  `20260922163100_sabangnet_field_values.sql`(원격 적용명 `sabangnet_field_values`).
- 초기 적재(2026-09-22): Masmarulez
  (`brand_id` `b0000000-0000-4000-8000-000000000001`)에
  `사방넷상품대량수정_수정파일 (2).xlsx`
  (SHA-256 `9dc56764cf6ca3f546222cb1233c51e95b265063aef76d020e4fc201660cfd8b`)를
  신규 등록했다. 모든 M번호가 당시 `styles`에 있음을 먼저 확인했고,
  기존 행은 없었다. 결과: 부모 1,642건, 연결 완료 1,169건, 미연결 473건,
  다중 연결 150건, 연결 관계 1,636건(고유 M번호 1,636).

### 거래처 코드·바코드 출고·운영 현황 출고

자사 88코드와 거래처 코드는 같은 `product_codes`에 두고 `kind`로 나눈다.
거래처 코드는 `usage_target_id`가 있고, 업체마다 같은 바코드 문자열을 허용한다.
업체별 헤더는 `partner_barcode_fields`이며 자사 `barcode_fields`와 섞지 않는다.
값은 기존처럼 `product_codes.values` JSONB에 필드 id를 키로 둔다.

바코드 출고 Job은 `bulk_outbound_jobs`에 두고, 엑셀의 비개인정보만
`bulk_outbound_job_lines`에 남긴다. 바코드·수량·상품명은 전용 컬럼이고,
발주번호·물류센터·상품번호 같은 양식 추가 열은 `extra_values`에 둔다.
수령인·전화·주소는 저장하지 않는다.
「임시 반영」은 재고를 건드리지 않고 `outbound_shipments`에 `source='bulk'`로
같은 Job의 이전 반영분을 교체한다. 운영 현황은 이 원장만 읽는다.
임시 바코드 출고 데이터입력은 `save_barcode_data_entry_run`으로 등록 1건과 그
출고 원장을 한 트랜잭션에서 저장한다. 등록 1건이 `barcode_data_entry_runs` 한
행이고 `source_ref`는 `barcode-data-entry:<run_id>`다. 같은 업체·출고일을 다시
등록해도 앞 등록을 덮어쓰지 않고 이력이 따로 남으며, 운영 현황 출고 원장에도
등록별로 쌓여 수량이 합산된다. 잘못 넣은 등록은
`delete_barcode_data_entry_run`으로 그 등록의 원장만 지운다. 등록자
(`worker_label` 스냅샷 + `created_by`)와 등록시각(`registered_at`)은 최초 등록
값을 유지하며 수량을 고쳐도 갱신하지 않는다. 재고는 건드리지 않는다.
`replace_barcode_data_entry_shipments`는 구버전 앱 호환용으로만 남기고 같은
`source_ref`·출고일 반영분만 교체한다. 등록 이력 행이 없는 예전 반영분은 화면에서
읽기 전용으로 보여 주고 수정·삭제를 막는다.
등록 이력 조회는 상품·업체를 원장에 조인하지 않고 출고 상세를 1,000행씩 순차로
끝까지 읽는다. exact COUNT를 생략하고, 참조 상품·업체는 중복 ID를 제거해 200개씩
같은 사용자 클라이언트와 `brand_id` 필터로 조회한다. 각 테이블의 기존 RLS는 유지한다.
조인한 전체 원장을 매 페이지 다시 정렬·권한 검사하고 네 페이지를 동시에 읽던 방식은
일반 직원 계정에서 8초 제한을 초과했다. 단계별 진단은 `[barcode-history]`로 남기며,
조회 대기·실패를 0건으로 표시하지 않는다. 다중 페이지·참조 누락·부분 실패 검증은
`npm run verify:barcode-outbound-data-entry`에 포함한다.
송장 오늘 작업의 `(임시) 출고반영` 백업은
`backup_invoice_outbound_work`로 출고 원장·작업 이력·주문 키를 한
트랜잭션에서 저장한다. 내부에서 `replace_invoice_outbound_shipments`와
`record_invoice_work_backup`을 호출한다. `source='invoice'`이며
`source_ref`는 수령인·전화·주소를 뺀 작업 대상 행 SHA-256 지문이다.
같은 지문을 다시 백업하면 이전 반영분과 주문 키를 교체하고 중복 적재하지
않는다. `shipped_on`은 각 원본 주문의 주문일시 날짜다. 본품·내품만 넣고
사은품·포장재와 재고 차감은 포함하지 않는다.
주문 키는 정규화한 고객주문번호·쇼핑몰명·주문일시의 SHA-256만 저장하고
원문은 넣지 않는다. 배포 전 이력은 키가 없어 역산·백필하지 않는다.
바코드 출고 건 삭제는 `delete_bulk_outbound_job`으로 같은 Job의 `source='bulk'`
출고 원장도 함께 지운다. 재고는 건드리지 않는다.

- 바코드 출고에 등록한 업체는 `bulk_outbound_partner_configs.work_status`로
  대기(`idle`)·작업중(`working`)·완료(`done`)를 팀 공용으로 표시한다.
  상태 변경은 개발자 계정(`dev@atelier.local`)만 할 수 있다.
- 바코드 출고 「우리 양식」 헤더는
  `(brand_id, usage_target_id, barcode_source)`별
  `bulk_outbound_template_fields`에 저장한다. 사용자나 브라우저별 설정이 아니며,
  같은 브랜드 구성원이 함께 쓴다.
- 「출고업체별 바코드」와 「거래처 코드」의 표시 업체도
  `barcode_partner_display_settings` + `barcode_partner_display_targets`에
  브랜드 공용으로 저장한다. `display_scope='own'|'partner'`로 두 화면을 구분하고,
  부모 설정 행으로 미설정과 의도적인 빈 선택을 구분한다.
- 기존 `localStorage` 값은 공용 DB 설정이 비어 있을 때만 한 번 이전하며, DB 값이
  있으면 로컬 값으로 덮어쓰지 않는다. 현재 선택 중인 탭·검색·필터는 개인 화면
  상태이므로 저장하지 않는다.
- 화면: `PartnerCodeListPanel`, `BulkOutboundPage`, `OutboundDataPage`.
- 마이그레이션: `20260902045417_partner_outbound_db.sql`,
  `20260902060531_shared_barcode_partner_settings.sql`,
  `20260902061347_shared_barcode_partner_settings_indexes.sql`,
  `20260902061458_shared_settings_atomic_bootstrap.sql`,
  `20260902064026_bulk_outbound_job_line_extra_values.sql`,
  `20260902083550_bulk_outbound_partner_config_work_status.sql`,
  `20260902085139_bulk_outbound_partner_work_status_dev_only.sql`,
  `20260902100623_delete_bulk_outbound_job_and_backup.sql`,
  `20260903102024_replace_barcode_data_entry_shipments.sql`,
  `20260904084000_barcode_data_entry_runs.sql`.
- 바코드 출고 데이터입력 로직은 `src/lib/outbound/barcode-outbound-data-entry.ts`,
  저장소는 `src/lib/supabase/outbound-shipments.ts`, 화면은
  `BarcodeOutboundDataEntryPage`와 `BarcodeOutboundDataEntryHistoryPanel`이다.
  회귀 검증은 `npm run verify:barcode-outbound-data-entry`다.
  `source_ref`를 등록 ID 단위로 바꾸기 직전 스냅샷은
  `docs/backups/barcode-data-entry-pre-runs-20260904.xlsx`다.

### 출고업체와 별칭

물건을 보내는 실제 출고 단위를 `code_usage_targets` 한 목록으로 관리한다. 바코드를 등록할
판매처와 출고하는 업체는 같은 집합이라 목록을 둘로 나누지 않는다. 화면 이름은
`출고업체`이고 테이블 이름은 기존 코드 연결을 깨지 않기 위해 그대로 둔다.

- **화면 계층은 폴더 → 업체 → 선택적 지점이다.** 분류 폴더 아래
  `outbound_partner_groups`가 업체를 묶고, 실제 출고 단위는 항상
  `code_usage_targets` 한 행이다. 지점이 없으면 `site_name`이 빈 그 행이 곧
  출고 단위이고, 지점이 있으면 각 지점 행이 출고 단위다. 등록 화면에서 기존 출고처에
  첫 지점명을 붙이면 같은 `id`에 저장해 별칭·바코드·출고 이력을 유지한다. 별도 지점은
  같은 업체에 새 `id`로 추가하며 이전 출고처에 연결된 이력은 원래 `id`에 남긴다.
  새 업체와 첫 지점은 `register_outbound_partner`에서 한 트랜잭션으로 만들며 첫 지점이
  있으면 별도의 이름 없는 출고 단위를 추가하지 않는다.
- **업체 그룹·지점·채널은 별도 축이다.** `channel_type`은
  `online|offline|unset`이며 분류 정보다. 같은 업체·지점을 채널이나 폴더가 다르다는
  이유로 다른 출고 단위로 만들지 않는다. 업체명·업체와 지점의 전체 이름은 브랜드
  안에서 중복 없이 사용하며 온라인/오프라인은 배지로만 보여 준다.
- 화면 표시는 `업체 그룹 · 지점`과 온라인/오프라인 배지를 우선한다. 아직 구조화하지
  않은 기존 행만 이전 `name`을 표시하고 `정리 필요`로 남긴다. 원본 쇼핑몰명처럼
  자동 연결에 쓰는 기존 이름과 별칭은 구조화 표시와 별도로 보존한다.
- **거래처 연락처는 실제 출고 단위에만 둔다.** `contact_name` /
  `contact_phone` / `contact_email` / `address`는 담당 MD·출고 창고 같은 업무
  연락처다. 송장 고객 수령인·전화·주소와 섞지 않는다. 기존 `note`는 운영 메모다.
- **분류는 고정 칸이 아니라 폴더 경로다.** `code_usage_target_folders`에 브랜드가
  아는 갈래만 만든다. 일 종류가 위이고 업체 카드가 아래다. 회사 이름(무신사)으로
  묶지 않는다. 카드를 다른 폴더로 옮기면 분류가 바뀌고, 폴더를 지워도 카드는
  미분류로 남는다. 폴더는 네 단까지만 허용한다.
- **업체명에 채널을 붙이지 않는다.** 온라인/오프라인은 `channel_type` 배지로,
  택배·풀필먼트 같은 출고 방식은 `shipping_method`로 관리한다.
- **엑셀 연결은 등록된 업체명·업체와 지점의 전체 이름·별칭을 공통으로 사용한다.**
  `outbound-partner-matching.ts`를 송장작업과 바코드 출고데이터 입력에서 함께 쓴다.
  과거 채널이 붙은 저장 이름도 계속 인식하며 업체 ID와 출고 이력은 유지한다.
  지점명만 쓴 입력은 선택한 업체 안에서 유일한 경우에 연결한다. 기존 이름이 실제로
  여러 출고 단위를 가리키면 임의로 연결하지 않고 명시적인 별칭 연결을 사용한다.
  업체 편집 시 별칭 입력칸에 남아 있는 유효한 값도 저장 버튼으로 함께 저장한다.
- **임시 바코드 출고 데이터입력은 최상위 폴더별로 업체를 선택한다.** 온라인·오프라인·
  해외 등 등록된 최상위 분류만 탭으로 보이고 하위 폴더의 지점은 해당 분류 안에서
  묶는다. 같은 업체 그룹이라도 분류별 연결 후보·표시 설정·임시 입력을 구분한다.
  새 등록 직전에 모든 출고 대상 ID가 선택한 분류의 업체에 속하는지 확인한다.
  DB에 저장하는 `company_key`와 출고 대상 ID는 그대로 유지해 기존 등록 이력을
  읽는다. 이전 임시 입력은 분류가 하나인 업체에 이어서 표시하고, 여러 분류에 걸친
  업체는 사용자가 분류를 확인한 뒤 불러온다.
- **송장작업도 최상위 출고업체 분류를 먼저 선택한다.** 선택한 분류의 하위 폴더까지
  연결 후보로 쓰며 범위 밖 별칭은 연결하지 않는다. 분류 미선택 상태에서는 다음 단계로
  진행하지 못하고, 업체 신규 등록과 수동 연결도 선택한 분류 안에서 한다. 다음 단계로
  진행한 뒤에는 새 파일 작업에서 분류를 바꾼다.
- 상태는 `active`와 `is_one_time`을 조합해 `거래중`·`단발성`·`비활성` 세 가지로
  표시한다. 비활성이 단발성보다 앞선다. 거래를 멈출 때는 비활성화해서
  `code_usage_assignments`의 바코드 연결 이력을 보존한다. 잘못 만든 출고
  단위는 바코드 연결·거래처 바코드·출고 이력·송장 작업·바코드 출고
  등록이 없을 때만 지운다. 앱은 연결을 확인한 뒤 `code_usage_targets`를
  삭제하고, 같은 규칙의 `delete_outbound_partner_unit` RPC도 둔다. 별칭은
  함께 사라지고, 마지막 단위면 빈 업체 그룹도 지운다. 연결된 이력이
  있으면 삭제하지 못하고 비활성화한다.
- 활성 카드 중 폴더가 없는 곳은 `미분류`다. 비활성 카드는 폴더 트리와 미분류에
  섞지 않고 `비활성` 칸에 모은다. 이전 `folder_id`는 힌트로만 남긴다.
- 비활성 업체를 다시 켤 때는 한 줄 토글이 아니라 팝업에서 업체명·둘 위치·특징을
  다시 채워야 저장된다. 위치는 이전 값을 자동으로 쓰지 않는다.
- 단발성을 따로 두는 이유는 목록 오염을 막기 위해서다. 상시 업체만 기본으로
  펼치고 단발성·비활성은 접어 두므로, 20곳을 쓰는 사람은 계속 20줄만 본다.
- 등록 필수값은 이름 하나다. 분류를 필수로 만들면 바쁠 때 등록을 건너뛰어
  데이터가 비므로, 분류와 별칭은 나중에 채우고 목록에서 `분류 필요`로 표시한다.
- `code_usage_target_aliases`는 부서·발주 사이트마다 다르게 부르는 이름이다.
  정식명 1건에 별칭 N건이고 `(brand_id, normalized_alias)`가 unique다. 한 별칭이
  두 업체를 가리키지 못한다. 정식명은 별칭에 넣지 않아도 검색되며, 앱은 입력 중에
  이미 그 이름을 쓰는 업체를 알려 준다.
- `usage_code_columns`는 업체별 88코드 목록과 등록 양식이 같이 쓰는 헤더다.
  브랜드 단위이고 업체마다 나누지 않는다. `system_key`가 `code`·`status`인 헤더는
  빼지 않고 이름만 바꿀 수 있다. 그 외 기본 헤더와 직접 추가한 헤더는 지울 수 있다.
  직접 추가한 헤더는 목록에 빈 칸으로 보이고, 양식에는 나오지만 등록 값으로 쓰지 않는다.
  등록에 쓰는 열은 `code`와 `status`다. 저장은 `replace_usage_code_columns` 한 번에
  바꾸고, 실패하면 기존 헤더가 남는다. 마이그레이션은
  `20261020061000_usage_code_columns.sql`이다.
- 비교 키는 앱 `compactOutboundPartnerKey`가 만든다. NFKC로 전각을 접고
  소문자화한 뒤 한글·영문·숫자만 남긴다. 원문 표기는 바꾸지 않으며 DB generated
  column을 쓰지 않는 기존 관례를 따른다. 업체 정식명도 같은 키로
  `(brand_id, normalized_name)` 부분 unique 인덱스를 둬 띄어쓰기만 다른 중복을 막는다.
- 이름을 바꿀 때 이전 이름을 별칭으로 남길 수 있다. 옛 표기로도 계속 검색되므로
  이름 정리가 정보 손실이 되지 않는다.
- `save_outbound_partner_unit_with_aliases`는 기존
  `save_outbound_partner_identity_with_aliases`를 감싼 `SECURITY INVOKER`
  트랜잭션이며 `app.can_edit_brand`를 직접 검사한다. 별칭은 전달한 배열로 통째
  교체하므로 호출자가 최종 목록을 보내야 한다. 이전 identity RPC는 배포 중인
  구버전 앱을 위해 유지한다. 여러 줄 붙여넣기는 이 RPC를 업체마다 호출해
  한 건이 실패해도 나머지가 남게 한다.
- 앱의 업체 편집은 `save_outbound_partner_unit_atomic`을 호출한다. 업체 그룹 이름
  변경·출고 단위·연락처·별칭 저장을 한 트랜잭션에서 처리하며, 기존 행을 새 업체로
  정리할 때의 그룹 생성도 함께 처리한다. 저장에 실패하면 그룹 변경도 취소한다.
- 업체·지점 이름 변경과 별칭 등록은 같은 브랜드 안의 전체 정식명·기존 저장 이름·별칭과
  충돌하는지 앱과 DB에서 검사한다. DB는 브랜드별 쓰기 잠금과 지연 제약 트리거로 최종
  상태를 검사하므로 직접 수정·구버전 RPC에도 적용된다. 기존 중복 이름은 소급 변경하지
  않고, 새로 도입하는 충돌을 막는다. 기존 중복 행의 연락처·메모 수정은 허용한다.
  수정 직전 백업은 `docs/backups/outbound-partners-pre-atomic-20261006.xlsx`이고,
  DB 원자 저장·중복 거절·전체 취소 검증은 `scripts/verify-outbound-partner-atomic.sql`이다.
  검증 스크립트의 모든 행과 변경은 마지막 `ROLLBACK`으로 취소한다.
- 사방넷 쇼핑몰 표기 한 건만 붙일 때는 `add_outbound_partner_alias`를 쓴다.
  기존 별칭을 지우지 않고, 같은 브랜드의 다른 정식명·별칭과 충돌하면 거절한다.
  비활성 업체에는 연결하지 않는다.
- 로직: `src/lib/codes/outbound-partner.ts`.
  저장소: `src/lib/supabase/code-usage-targets.ts`,
  `src/lib/supabase/outbound-partner-groups.ts`.
  화면: `UsageTargetsSettingsPage`, `UsageTargetManager`,
  `OutboundPartnerFolderTree`, `OutboundPartnerRow`,
  `OutboundPartnerEditForm`, `OutboundPartnerActivateDialog`,
  `OutboundPartnerCompanyNode`, `OutboundPartnerPastePanel`.
- 회귀 검증: `npm run verify:outbound-partner`(읽기 전용 순수 함수).
- 마이그레이션: `20260828015800_outbound_partner_aliases.sql`,
  `20260828020500_save_outbound_partner_rpc.sql`,
  `20260828041300_outbound_partner_folders.sql`,
  `20260828075955_invoice_work_history.sql`,
  `20260903044650_outbound_partner_identity.sql`,
  `20260903054600_outbound_partner_unit_contacts.sql`,
  `20260903085000_delete_outbound_partner_unit.sql`,
  `20260903085100_outbound_partner_unit_link_labels_json.sql`,
  `20261006060652_outbound_partner_atomic_identity.sql`.

### 상품 연결 원칙 (M번호)

- M번호는 SKU 단위다. 색상·사이즈까지 구분해 부여하므로 같은 상품이라도 색상이나
  사이즈가 다르면 M번호가 다르다. 조회 키 하나를 확정해도 그 상품의 다른 색상·사이즈
  조합은 따로 확정해야 한다. 옵션 축을 분해해 M번호를 짜맞추는 매칭은 쓰지 않는다.
- 송장·접두어·바코드처럼 데이터 시트 상품을 가리킬 때는 이름 문자열을 저장하지 않는다.
  항상 `styles.id`(`style_id` / `target_style_id`)로 연결하고, 표시 이름은 읽을 때
  `styles.name`을 조인한다. 사람에게 보이는 번호는 `styles.style_no`(브랜드 UI에서는
  「M번호」).
- UI에서는 상품명·M번호로 검색해 고르지만, 저장 값은 `StyleRef { styleId, styleNo, name }`의
  `styleId`다. 데이터 시트에 없는 이름은 등록할 수 없다.
- FK는 `(brand_id, style_id) REFERENCES styles(brand_id, id)` 복합키를 쓴다. 연결된
  상품은 삭제가 막힌다(`product_code_components`와 동일).

### 송장 품목명 변환 기준

- `invoice_name_rules`는 사방넷 원본 식별값을 CJ 송장용 표준 품목명으로 연결한다.
  업로드한 주문 원본과 수령인·전화번호·주소는 이 테이블이나 다른 서버 저장소에 넣지 않고
  브라우저 메모리에서만 처리한다.
- 현재는 `자체품번코드` exact-match 한 단계만 실행한다. 사용자는 기준정보 화면에서
  직접 등록하거나, 주문 변환 중 미등록 코드 목록에서 처리한다. 엑셀 일괄 등록도 같은
  흐름이다.
- `action = rename`이면 `target_style_id`에 데이터 시트 상품을 저장한다. 결과 품목명은
  조인한 현재 `styles.name`을 쓴다. `target_name`은 표시용 캐시일 뿐 진짜 연결이 아니다.
  `action = exception`이면 `target_style_id`/`target_name`은 null이고 원본 품목명을 유지한다.
- 원본 문자열은 그대로 보존하고, 조회 키만 앞뒤·연속 공백과 영문 대소문자를 정규화한다.
  `(brand_id, match_type, normalized_source_value)`를 유일하게 만들어 같은 단계의 모순된
  결과가 저장되지 않게 한다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다. 임의 샘플 규칙은
  DB와 앱 코드 어디에도 두지 않는다. 직접 저장한 실제 기준만 `is_test = false`로
  관리한다.
- 마이그레이션:
  `20260811080000_create_invoice_name_rules.sql`,
  `20260811080100_seed_invoice_name_rule_tests.sql`,
  `20260811083000_add_invoice_name_rule_actions.sql`,
  `20260811090000_remove_invoice_sample_data.sql`,
  `20260813100000_invoice_links_by_style.sql`.

### 송장 품목명 exact 기준

- `invoice_product_name_maps`는 사방넷 원본 품목명(+내품명 문맥)을 본품 `styles.id`로만
  연결한다. 내품명 문자열을 출력하지 않는다. 세트 구성품은 같은 화면에서
  `invoice_option_maps`에 따로 저장한다.
- 키는 두 가지다. 조합 키는
  `(brand_id, normalized_mall_name, normalized_product_name, normalized_item_name_context)`,
  기존 원장 키는 `lookup_key` 한 열이며 `(brand_id, normalized_lookup_key)`가 unique다.
  `item_name_context`는 조회 키일 뿐 출력값이 아니다.
- `lookup_key`는 기존 시트 수식이 만든 문자열 그대로다. 내품명·쇼핑몰 열이 없는
  `변경전 → 변경후` 원장은 변경전 값을 `lookup_key`로 넣는다.
- 품목명 원장 양식은 `조회 키` · `본품 M번호` 2열이다. M번호를 `styles.id`로
  연결하고 공식 명칭은 조인한 현재 `styles.name`을 쓴다. 상품명이 바뀌어도 원장을
  고치지 않는다. 예전 `변경전 / 변경후` 공식명 원장도 호환용으로 계속 읽는다.
  양식에 `작성안내`와 `조회키만드는법` 시트를 함께 넣는다.
- `현재 원장 내려받기`는 DB에 실제 저장된 활성·중지 기준을 모두 내리고, 현재
  `styles.style_no`·`styles.name`과 활성 상태를 함께 적어 등록 여부를 확인하게 한다.
- 쇼핑몰·내품명 열이 있는 원장이나 사례집은 조합 방식으로 읽는다. 한 파일에 `조회 키`를
  채운 행과 비운 행이 섞여도 행마다 갈라 처리한다.
- 조회 키와 본품은 1:1이다. 한 키가 두 `styles.id`를 가리키면 unique 인덱스가 막고,
  가져오기에서는 충돌로 남긴다. 서로 다른 키가 같은 본품을 가리키는 것은 허용한다.
- 후보 문자열은 `src/lib/invoice/product-name-patterns.ts`가 아래 순서로 만든다.
  내품명 구간은 괄호를 보지 않고 항상 첫 구분자에서만 자른다. 원문 품목명 후보를
  먼저 만들고, 저장된 태그 역할이 상품 구성이 아니면 그 태그를 뺀 품목명 후보를
  뒤에 추가한다. 비교 키는 HTML 엔티티를 푼 뒤 NFKC·소문자화하고 공백·특수기호를
  제거한 압축 키다. 조회 키 원장과 조합 원장에 같은 우선순위를 적용한다.
  자체상품코드는 파일 확인·참고용으로만 두고 품목명 조회 키 후보에 넣지 않는다.
  1. `품목명` 단독
  2. `품목명 + " " + 내품명 전체`
  3. `품목명 + " " + 내품명 첫 / 앞`
  4. `품목명 + " " + 내품명 첫 , 앞`
  5. `품목명 + " " + "Color: 값"` (`Color:` 라벨을 키에 남긴다)
  6. `품목명 + " " + 내품명 첫 : 앞`
  7. `내품명 첫 / 앞` 단독
  8. `내품명 첫 , 앞` 단독
  9. `내품명 전체` 단독
- 옵션값 단독·SSG `/` 뒷부분은 오탐이 커서 자동 후보로 만들지 않는다. 7·8번은
  구분자 앞·뒤가 모두 있을 때만 만든다. 왼쪽 후보가 먼저 맞으면 그 값이 정답이다.
  같은 압축 키가 서로 다른 M번호를 가리키면 충돌로 남긴다. 후보가 하나여도 기준을
  자동 저장하지 않는다.
- 위 1~9번과 태그 전·후 후보는 기존 원장을 찾고 AI 추천을 모으는 **자동 조회용**으로
  계속 사용한다. 오늘 작업 AI 검수표에서 새 원장에 등록하는 키는 별도로
  `정리된 품목명`, `내품명 전체`, `정리된 품목명 + 내품명 전체` 최대 3종만 쓴다.
  품목명 정리에서는 저장된 태그 역할 중 `event_marketing`, `composition_gift`,
  `identity_condition`만 빼고 `product_composition`, `unknown`은 남긴다.
  앞부분 자동 조회가 맞은 경우에도 저장할 때는 대응하는 전체 3종 키로 접는다.
  기준정보 수동 입력과 기존 엑셀 원장 가져오기는 이 제한을 적용하지 않는다.
- 7·8번이 품목명 원장과 맞으면 사용한 앞부분과 구분자를 소비하고 남은 suffix를
  내품명 단계 입력으로 넘긴다. 9번 내품명 전체가 `lookup_key`와 맞으면 본품을
  확정하고 내품명을 빈 값으로 소비한다. 품목명과 결합된 후보나 `styles.name` 직접
  후보는 내품명을 바꾸지 않는다. 전체 소비된 행은 내품명 검토 목록에 나타나지
  않는다.
- 제품군·색상·사이즈를 분해해 짜맞추는 매칭은 쓰지 않는다. 색상 토큰 하나만 걸려도
  다른 상품을 확정해 오탐이 잦았다. 그 자리는 AI 추천이 맡고, 확정은 원장 등록으로만
  한다.
- 공식명 후보가 `styles`에 없으면 `M번호 발급 필요`, 둘 이상이면 충돌, 고를 수 없으면
  검토 필요로 남긴다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 오늘 작업 품목명 변환은 원장 12,000건을 통째로 읽지 않는다. 업로드 행에서
  `collectProductNameCandidateTexts`로 만든 후보만
  `list_invoice_product_name_maps_for_keys`에 보내고, 정규화 키가 맞는 활성
  원장과 상품 참조만 받는다. 권한은
  `app.list_invoice_product_name_maps_for_keys_core`에서 한 번 확인한다.
  오늘 작업 내품명 변환도 같은 방식으로
  `list_invoice_option_map_ids_for_combos`와
  `list_invoice_item_name_rule_ids_for_names`에 파일 고유 조합·내품명만 보내
  활성 id를 받은 뒤 구성품을 읽는다. RPC가 없으면 기존 전량 조회로 폴백한다.
  기준정보 전체 목록은 별도 캐시이며 총건수·병렬 페이지 없이 순차로 읽는다.
- 마이그레이션: `20260813190000_invoice_product_name_maps.sql`,
  `20260813200000_invoice_product_name_lookup_key.sql`,
  `20260902062457_invoice_product_name_maps_file_lookup.sql`.

### 송장 품목명 제외 기준

- `invoice_product_name_exclusions`는 특정 쇼핑몰의 원본 품목명·내품명 exact
  조합을 상품 연결에서 예외 처리하는 기준이다. 본품 `styles.id`를 두지 않으며
  상품 연결 원장과 섞지 않는다.
- 고유 키는 `(brand_id, normalized_mall_name, normalized_product_name,
  normalized_item_name)`이다. 쇼핑몰명을 비운 모든 쇼핑몰 규칙은 허용하지 않는다.
- 주문번호·수취인·주소 같은 개인정보는 저장하지 않는다. 원본 쇼핑몰명·품목명·
  내품명, 활성 상태, 메모만 둔다. `선택안함` 같은 값은 시드하지 않고 송장 검토
  화면에서 사용자가 저장한다.
- 원본 업로드 행은 보존한다. 변환은 먼저 기존 본품 판정을 한 뒤 제외 규칙을
  겹친다. 같은 주문(`쇼핑몰 + 고객주문번호 + 주문일시`)에 `mapped` 또는
  `candidate` 본품 행이 있을 때만 `상품 연결 예외`로 확정한다. 고객주문번호가
  달라도 같은 배송정보·주문시각의 본품이 있으면 같은 합포장으로 본다. 정상 형제
  행이 없으면 `예외 보류`로 원문을 유지하고 검토 건수에 남긴다.
- 내품명이 실제 상품명인 조합은 키가 다르므로 예외되지 않고 기존 본품 탐색을
  계속 사용한다. 확정 예외 행은 최종 CJ 13열에 원문 품목명·수량·자체품번코드를
  1행으로 남긴다. 내품명은 일반 행과 같은 전역 비움·구성품·부속품 규칙을
  적용하되 `invoice_option_maps`로 본품을 다시 연결하지 않는다. 규칙이 없으면
  원문 내품명을 유지한다.
- 확정 예외 행에는 세트 확장·작업 지시·사은품을 붙이지 않고 출고구성 XLSX의
  본품 집계에서도 뺀다. `sourceRowNumber`는 보존한 채 출력 `rowNumber`만 다시
  매긴다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 마이그레이션: `20260819140000_invoice_product_name_exclusions.sql`.

### 송장 품목명 태그 역할 사전

- `invoice_product_name_tag_roles`는 브랜드별 `[태그]` 역할 사전이다.
  사방넷 원본 품목명·내품명과 태그 원문은 덮어쓰지 않는다. 역할은 상품 인식
  후보와 신규 등록 키만 조정한다. 테이블·RLS·저장 API는 그대로 재사용한다.
- 고유 범위는 `(brand_id, normalized_tag)`다. `normalized_tag`는 앱
  `normalizeInvoiceText`와 같은 exact 비교 키이거나, 날짜만 다른 예약배송처럼
  묶는 계열 키(`family:reservation_shipping_date`)다.
- `[8/21예약배송]`, `[8/21 예약배송]`, `[8월 21일 예약배송]`은 같은 예약배송
  계열이다. 한 번 역할을 저장하면 품목명 앞과 옵션 안의 다른 날짜에도
  재사용한다. 예전 exact 행(`[8/14예약배송]`)도 같은 계열로 읽는다.
- 옵션 안의 `Color: [9/1예약배송]트와일라잇 블랙` 같은 날짜 예약배송만 비교
  키에서 뺀다. 날짜가 없는 `[예약배송]`이나 다른 옵션 대괄호는 보지 않는다.
  원문 내품명·조합 키·최종 출력은 유지한다.
- 역할은 다섯 가지다.
  - `product_composition`: `[SET]`·세트·실제 포함 구성. 상품 인식 비교에 남긴다.
  - `event_marketing`: 행사·마케팅·예약배송. 상품 인식 후보에서 제외한다.
  - `composition_gift`: 증정·사은. 상품 인식 후보에서 제외하고 메타데이터로만
    보존한다. 출고구성·사은품·작업 지시와 연결하지 않는다.
  - `identity_condition`: 리퍼브 등 상품 특징·상태. 상품 인식 후보에서 제외한다.
  - `unknown`: 미분류. 사용자가 역할을 저장하기 전에는 원문을 유지한다.
- 예약배송·`1+1`·증정·세트·리퍼브 같은 휴리스틱은 화면 추천에만 쓴다. 사용자가
  역할을 저장하기 전에는 매칭에 반영하지 않는다.
- 매칭은 압축 키 우선순위 후보로 조회 키 원장과 조합 원장을 함께 본다. 서로 다른
  상품이 맞으면 자동 확정하지 않고 충돌로 남긴다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 로직: `src/lib/invoice/product-name-tags.ts`.
  저장소: `src/lib/supabase/invoice-product-name-tag-roles.ts`.
-   마이그레이션: `20260814035922_invoice_product_name_tag_roles.sql`,
  `20260814041855_invoice_product_name_tag_role_family.sql`,
  `20260818090000_invoice_product_name_tag_product_composition.sql`.

### 송장 내품명 공통·본품별·조회 키 규칙

- `invoice_item_name_rules`는 품목명 단계가 소비하고 남은 유효 내품명을 지우거나
  출고 구성품 M번호로 연결한다. 쇼핑몰·원본 품목명은 보지 않는다.
- `scope`는 `global`(브랜드 전체 공통), `main_style`(확정 본품 `styles.id`별, 호환
  유지), `lookup_key`(확정 본품 + 품목명 단계 조회 키 exact)다. 본품이 아직
  확정되지 않은 행에는 `main_style`·`lookup_key` 규칙을 적용하지 않는다.
- `lookup_key`는 `product_lookup_key` / `normalized_product_lookup_key`를 채운다.
  조회 키가 다른 행은 독립 규칙이다. 같은 조회 키가 다른 본품으로 재연결되면
  기존 exact 규칙을 적용하지 않고 다시 검토 대상으로 돌아온다.
- 화면의 새 저장 경로는 `global`과 `lookup_key`다. `main_style`은 기존 규칙을
  읽기 위해 유지하고, 신규 저장 UI에서는 만들지 않는다. 기존 본품 전체 규칙
  `M0885` + `Color: [신상]하트 레오파드 모브블루_RB` + 지우기는
  `docs/backups/invoice-item-name-rule-m0885-pre-20260819.xlsx`로 백업한 뒤
  삭제하지 않고 `is_active=false`로 중지했다.
- `action`은 `delete`(최종 내품명 빈칸, 구성품 없음) 또는 `components`(구성품
  M번호·역할·수량을 저장 순서대로 연결)다. 구성품 모드의 최종 내품명은 각 구성품의
  최신 `styles.name`을 수량만큼 나열해 `, `로 붙인다. 이 M번호는 출고구성 XLSX에만
  집계하고 CJ 13열의 별도 주문 행으로 펼치지 않는다.
- 구성품 `role`은 출고 행 개수·수량·최종 품목명·최종 내품명 어디에도 쓰이지 않고
  출고구성 XLSX의 `역할` 열 표시에만 쓰인다. 업체마다 기준이 달라 작업자가 외울 수
  없으므로 화면에서 역할 드롭다운을 없애고 신규 저장은 모두 `included`로 넣는다.
  컬럼과 출고구성 `역할` 열은 예전에 `required`·`paid_add`로 저장된 건과 본품·사은품·
  포장재 구분을 위해 그대로 유지한다. 화면에서 남는 입력은 M번호와 나가는 수량이다.
- 적용 우선순위는 `조회 키 exact → 기존 본품 전체 → 공통 → 기존 invoice_option_maps
  → 부속품 사전 → 원문 유지`다. 사람이 박은 규칙이 항상 사전보다 앞선다. 기존 7개
  `invoice_option_maps` 행은 백필하지 않고 dual-read로만 읽는다.

### 송장 내품명 부속품 사전

- `invoice_accessory_rules`는 옵션 문구에서 태슬·스트랩·키링 같은 부속품
  M번호를 찾는 사전이다. 인식 결과는 저장하지 않고 매 파일마다 다시 계산한다.
- `rule_type`은 `label`(라벨 별칭→종류), `color`(색상 별칭→한글 색상),
  `token`(문구→`styles.id`), `ignore`(버릴 조각), `default`(라벨이 없을 때 본품
  조회 키로 종류를 정함)다.
- `label`/`default`는 `accessory_kind`와 `name_prefix`를 가진다. 색상을 붙인
  이름(`태슬 - 레드`, `컬러스트랩 블랙`)으로 `styles.name`을 찾는다.
- 활성 유일은 `(brand_id, rule_type, normalized_pattern)`이다.
- 인식한 부속품이 확정 본품과 같고 가격 꼬리표가 없으면 되풀이로 보고 버린다.
  가격 꼬리표(`(+3300)`)가 있으면 추가로 본다. 같은 M번호가 여러 슬롯에 있으면
  수량으로 합친다. 값이 조회 키에 이미 있으면 본품 속성으로 버린다.
- 모르는 조각이 하나라도 있으면 자동 적용하지 않고 검토로 남긴다. 지우기 규칙은
  저장하지 않는다. 조각이 전부 본품 속성이면 내품명을 비운다.
- 초기값은 마이그레이션에 넣지 않는다. 기준정보 `부속품 사전` 탭의 「권장 사전
  등록」으로 실측 목록을 확인한 뒤 넣는다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 로직: `src/lib/invoice/accessory-resolve.ts`.
  저장소: `src/lib/supabase/invoice-accessory-rules.ts`.
  화면: `InvoiceAccessoryRuleTable`.
- 마이그레이션: `20260819180000_invoice_accessory_rules.sql`.
- 조회 키 선택 저장은 체크한 행만 제한된 동시성으로 저장하고, React Query 캐시는
  마지막에 한 번만 갱신한다. 부분 실패 시 성공/실패 건수와 실패 조회 키를 남긴다.
- 건수가 많으면 엑셀로 일괄 등록한다. 양식은 8열이다.
  `1 확정 본품 M번호 · 2 조회 키 · 3 옵션명 · 4 조회 키 선택 · 5 지우기 ·
  6 구성품 M번호 · 7 메모 · 8 대상 행`.
- 4·5열은 Y 한 글자만 보는 플래그다. 업체마다 기준이 다른 낱말을 작업자가 외우지
  않도록 `적용 범위`·`동작` 같은 자유 문자열 열을 두지 않는다. 4열이 Y면
  `lookup_key`, 비면 `global`이다. 5열이 Y면 `delete`, 비면 `components`다.
  `Y·y·O·ㅇ·예·V·1·true·✓`를 참으로 읽는다.
- 4열을 비워 공통 규칙으로 바꿀 때 1·2열에 값이 남아 있어도 오류로 막지 않고
  무시한다. 검토 목록에서 내려온 값을 일일이 지우게 하지 않는다.
- 5열과 6열을 모두 비운 행은 `안 정함`으로 건너뛴다. 오류가 아니다. 검토 목록은 한
  번에 수백 행이 내려오므로 필요한 행만 채워 올리는 것이 정상 흐름이다.
- 구성품이 여러 개면 6열 한 칸에 `M1999,M1999,M2000`처럼 쉼표로 나열하고 **같은
  M번호를 반복한 횟수가 수량**이다. 행을 복사해 늘리지 않는다. 8열 `대상 행`은
  참고용이며 올릴 때 무시한다.
- 1·2·3·4열이 같은 여러 행은 한 규칙으로 합치고 구성품을 누적한다. 그 그룹에
  지우기와 구성품이 섞이면 오류로 막는다. 미등록 M번호, 4열이 Y인데 1·2열 누락,
  5열과 6열 동시 기입, 6열에 유효한 M번호가 없는 구성품 규칙도 오류다.
- 올린 결과는 `신규`·`덮어쓰기`·`변화없음`·`안 정함`·`오류`로 갈라 보여주고 사람이
  확인한 뒤 신규·덮어쓰기만 반영한다. 이미 같은 동작·구성품으로 저장돼 있으면
  `변화없음`으로 두고 저장 호출을 하지 않는다. 조회 키·옵션명 비교는 정규화 키를
  쓴다. 미리보기는 `안 정함`을 뒤로 밀어 처리 대상이 먼저 보이게 한다.
- 내품명 변환 단계의 `검토 목록 내려받기`는 검색·필터에 걸린 모든 내품명의 조회 키
  중 본품이 확정됐고 아직 규칙이 없는 건만 양식 형태로 내린다. 1·2·3열과 4열 `Y`,
  8열 `대상 행`을 채워 두고 5·6·7열만 비운다. 열은 헤더 이름으로 찾으므로 열 순서가
  달라도 읽는다.
- 구성품 규칙은 기존 세트 구성품과 병합한다. 같은 M번호가 겹치면 한 번만 출고하고
  규칙 쪽 수량을 쓴다. 실제 세트(`invoice_option_maps`)에 있는 M번호만 CJ 행을
  펼친다. 규칙·사전만 있는 M번호는 출고구성에만 남기고, 펼친 CJ 행과 출고구성의
  관련 구성행에는 같은 최종 내품명을 복사한다.
- 처음부터 빈 내품명과 품목명 단계에서 전체를 소비한 내품명은 규칙을 보지 않고
  검토 목록에서 뺀다.
- 활성 공통 규칙은 `(brand_id, normalized_item_name)`, 활성 본품별 규칙은
  `(brand_id, main_style_id, normalized_item_name)`, 활성 조회 키 규칙은
  `(brand_id, main_style_id, normalized_item_name, normalized_product_lookup_key)`에서
  하나만 허용한다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 마이그레이션: `20260818120000_invoice_item_name_rules.sql`,
  `20260819153000_invoice_item_name_rule_lookup_key.sql`,
  `20260819180000_invoice_accessory_rules.sql`.

### 포장 규격 간단 표시값

- 데이터 시트의 `택배 포장 규격(단품)` 원문은 `styles.values[field.id]`에 그대로
  보존한다. 레거시 행은 `styles.custom_fields[field.label]`을 읽기 폴백으로만 사용한다.
- `invoice_packing_size_maps`는 브랜드·원본 항목·정규화된 원본값별 간단 표시값만
  저장한다. 현재 상품에서 사라진 원본 매핑도 삭제하지 않고 사용 상품 수 `0`으로
  관리 화면에 남긴다.
- `list_invoice_packing_size_source_values`는 `SECURITY INVOKER`로 고유 원문과 사용
  상품 수만 집계해 브라우저로 상품 전체를 보내지 않는다.
- 읽기는 `app.can_read_brand`, 추가·수정·삭제와
  `save_invoice_packing_size_maps`는 `app.can_edit_brand`를 적용한다. 빈 간단값은
  해당 매핑만 삭제하며 상품 원문은 수정하지 않는다.
- 최종 미리보기와 CJ 13열 품목명은 M번호가 연결된 상품(본품·내품 구성·사은품)에
  대해 `[창고자리] [포장코드] // 공식명 //` 형태를 붙인다. 자리는 활성 창고 재고의
  박스창고 FIFO 1순위가 기본이고, 화면에서 출고창고로 바꿀 수 있다. 선택한 창고에
  자리가 없으면 반대 창고 1순위를 쓴다. 포장코드는 `invoice_packing_size_maps`의
  간단 표시값이다. 값이 없는 항목은 해당 괄호만 생략한다. M번호 미연결·제외 행은
  원문을 유지한다.
- 마이그레이션: `20260826070517_invoice_packing_size_maps.sql`.

### 연습 창고

- 회사 공통 `warehouses` / `warehouse_locations`와 브랜드 재고 행을 나눈다.
  브랜드는 `brand_id`와 `(brand_id, style_id) → styles` 복합 FK로만 연결한다.
- `warehouse_inventory_sets`는 XLSX 교체 결과의 전체 스냅샷이다. `sandbox`
  활성 세트는 브랜드당 하나다. 박스창고·출고창고 중 선택한 존만 새 파일로
  교체하고 반대 존은 직전 활성 세트에서 복사한다. 직전 전체 세트는 `archived`로
  두며 `restore_warehouse_inventory_set`이 보관한 전체 스냅샷을 다시 켠다.
- `warehouse_stock_positions`는 위치·M번호·입고일·박스당 수량·잔여 박스의
  미식별 묶음이다. 빈 수량은 `unknown`으로 보존하고 0/1로 추정하지 않는다.
  `000000`은 최우선, `000001`은 차순위, 정상 날짜는 FIFO, `999999`는 마지막이다.
  M번호가 없는 불량·자재 행은 `style_id = null`로 검색 가능하게 남기고 정상 SKU
  합계에서는 뺀다. Google 시트 AA는 `external_row_id`다.
- `warehouse_registered_slots`는 창고 안에서 자리번호가 속하는 구역이다.
  등록된 `picking` 자리만 출고창고로 분류하고, 없으면 박스창고다. 기존 연습
  세트의 존별 자리 중복은 행·수량을 합치지 않고 보존한다.
  - 출고창고 자리 설정은 형식을 강제하지 않는 직접 입력이 기본이다. 앞뒤 공백과
    중복만 정리하며 `3-1-1_C1`과 `3-1-1-C-1`은 서로 다른 전체 번호로 비교한다.
  - `save_warehouse_registered_slots(brand, warehouse, zone, codes)`는 등록 목록 저장과
    해당 브랜드의 현재 `active/sandbox` 재고 재분류를 한 트랜잭션으로 처리한다.
    창고·브랜드 경계, 기존 편집/물류 권한, RLS를 지키는 `SECURITY INVOKER`다.
    `anon`/`PUBLIC` 실행을 금지한다. 업데이트가 RLS로 누락되어도 성공 처리하지 않는다.
  - 같은 자리번호의 양쪽 존 위치가 이미 있어도 기존 위치를 수정·삭제하지 않는다.
    대상 존의 위치를 찾아 현재 재고 행의 `location_id`만 바꾼다. 수량·상품·행 ID·원본
    값·보관된 스냅샷·고유 박스 원장은 유지한다. 변경 시 세트 갱신 알림과 화면 재조회로
    재고/파인더에 반영한다. 동일한 등록 목록도 다시 저장해 현재 재고에 적용할 수 있다.
  - 기존 직접 테이블 저장 클라이언트와 호환되는 추가 RPC다. 마이그레이션:
    `20261030092330_warehouse_slot_reclassify.sql`. 적용 자체는 기존 데이터를 바꾸지 않으며
    사용자가 새 화면의 ‘자리 저장’을 눌렀을 때 재분류한다.
  - 2026-11-19 자리 저장이 기존 출고 자리를 모두 다시 입력하면서 행마다 권한 검사에 시간을 써 인증 역할의 8초 제한으로 롤백되던 문제를 수정했다. 적용 번호는 `20261119031407_optimize_warehouse_slot_save.sql`이다. 등록이 달라진 자리만 쓰고, 현재 구역이 틀린 재고만 잠가 재분류한다. 기존 권한과 트랜잭션 보호를 적용한다. 공유 DB 인증 역할로 `3-6-6`을 추가해 0.21초에 M0058 재고 2행이 출고창고로 바뀌는지 확인했다. 재고 행 ID·수량·입고일과 다른 자리 및 해당 세트 재고는 저장 전후 대조했다.
    검증: `npm run verify:warehouse-slots-db`, `verify:warehouse-qr-browser`,
    `verify:warehouse-sheet-sync`. 실제 창고 행 대신 로컬 PostgreSQL/가상 화면으로 저장·
    수량 보존·두 형식의 exact 분류·실패 롤백·브랜드/보관 스냅샷 경계를 확인한다.
  - 2026-10-30 사용자 요청으로 RPC를 공유 Atelier DB에 적용했다. 적용 전후 등록 자리
    907개·현재 재고 2,096행·위치 6,277개·세트 138개·고유 박스 4개의 건수와 내용 해시가
    동일하다. 함수는 invoker, 익명 실행 불가를 확인했고 신규 보안 경고는 없다.
    대조 기록은 Git 제외 경로 `docs/backups/warehouse-slot-reclassify-*-20261030.json`에 둔다.
  `warehouse_boxes`는 고유 박스 ID 원장이다. 연습 스냅샷에 묶이지 않게
  `set_id`를 비울 수 있고, 브랜드 안 박스번호는 하나여야 한다.
  `0 <= current_qty <= initial_qty` 와 브랜드·상품·자리 경계를 제약으로
  강제한다. 1차 범위의 임시 창고관리는 이 테이블에만 등록·수정·이동·종료하며
  `warehouse_stock_positions` 차감이나 라벨 전환은 하지 않는다.
  이력은 `warehouse_box_movements`에 남긴다. 종료 경로는 출고창고 수량 0
  소진(`completion_kind=depleted`)과 밀봉 박스 단위 출고
  (`complete_warehouse_box_outbound`, `completion_kind=box_outbound`)뿐이다.
  `archive_warehouse_box`는 일반 사용자 실행을 막고 새 보관을 만들지 않는다.
  기존 `archived_at` 행은 확인 필요 이력으로만 읽는다.
  RPC는 `create_warehouse_box` / `update_warehouse_box` /
  `move_warehouse_box` / `complete_warehouse_box_outbound`다.
  박스창고(`box_storage`)의 개별 박스는 항상 밀봉 상태
  (`current_qty = initial_qty`)여야 한다. 개봉·수량 차감·소진은 먼저
  출고창고(`picking`)의 택배 포장 또는 대량 출고 자리로 이동한 뒤에만
  허용한다. 밀봉 박스 통째 출고만 박스창고에서도 수량을 0으로 만들 수 있다.
- 읽기는 `app.can_read_brand`, 쓰기와 RPC는 `app.can_edit_brand`다. 회사 공통
  창고/자리 RLS는 같은 회사 브랜드 멤버십으로 판별한다.
- `import_warehouse_inventory_set`과 `apply_warehouse_stock_action`은
  `SECURITY INVOKER` 트랜잭션이다. 잔여 박스는 음수가 될 수 없다. 연습 데이터는
  송장 예약·실재고 차감과 연결하지 않는다.
- Apps Script의 전체 교체는 HMAC 인증 `warehouse-sheet-sync` Edge Function을 거쳐
  `replace_warehouse_inventory_snapshot_with_box_qr(uuid,text,jsonb,timestamptz)`를 호출한다.
  이 RPC는 `service_role`로만 실행된다. 네 번째 인자는 시트 행을 읽기 시작한 시각이다.
- Finder 신규 단일 QR 입고를 켜기 전에 Finder의 `20261113114409_finder_single_inbound_db_first.sql`,
  Atelier의 `20261114134631_warehouse_snapshot_finder_sheet_export_guard.sql`, 업데이트한
  `warehouse-sheet-sync`를 순서대로 적용한다. 입고, 시트 반영 확인, 전체 교체는 동일한
  브랜드별 트랜잭션 잠금을 사용한다. 전체 교체는 같은 브랜드에 시트 확인 대기가 있거나
  시트 조회 시작 이후 반영이 확인됐으면 거부한다. 시트 반영을 확인한 Finder 단일 입고가
  현재 활성 재고에 남아 있고 새 스냅샷에 해당 AA 행이 빠져도 교체를 거부한다.
  출고 완료, 소진, 보관, 소진 추정이 확인된 박스는 AA 누락 검사 대상에서 제외한다.
  기존 자리 이동·화물 입고 검사도 적용된다.
  이 마이그레이션 적용 후 타임스탬프가 없는 세 인자 교체 함수는 보호된 RPC 내부에서만 호출한다.
  Finder의 시트 반영 행 범위는 Apps Script 전체 조회 범위와 맞춘다.
- 마스마룰즈의 두 창고 탭에서 `save_warehouse_stock_condition`으로 등록 상품 또는 M번호 없는
  상품을 입고한다. 직접 입력은 `style_id = null`로 저장하고 `at_manual_` AA 행 ID로 시트 반영을
  예약한다. 기존 Apps Script가 B열을 비워 새 행을 추가한다. 전체 동기화는 이 AA 행의 상품명을
  상품 목록과 자동 연결하지 않는다. 적용 순서는 `20261116042928_warehouse_manual_product_receive.sql`,
  `warehouse-sheet-sync` Edge Function, 화면 배포다.
- `correct_warehouse_stock_row`는 기존 입고 권한으로 활성 재고의 상품, 날짜, 위치, 박스
  수량, 메모와 상태를 정정한다. AA와 QR은 유지하며 저장 시 재고의 수정 시각을 검사한다.
  연속 저장 활성화 후에는 같은 트랜잭션에 재고 변경과 AA별 동기화 이력을 적재한다.
  기존 앱과의 호환, 시트 확인 및 운영 적용 절차는 [Atelier 창고입력 연속 반영](WAREHOUSE_SHEET_WRITEBACK.md)을 따른다.
- 로직: `src/lib/warehouse/stock.ts`. 저장소: `src/lib/supabase/warehouse-stock.ts`.
  화면: `WarehousePage`, `WarehouseInventoryPanel`.
- 창고 파인더는 같은 활성 sandbox 세트를 읽기 전용으로 검색한다. Firebase
  `warehouses_product_search`를 기본 조회로 쓰지 않는다. 상품명 prefix,
  자리 prefix, M번호 exact는 `search_warehouse_finder_rows`가 DB에서 걸러
  주고, 자리 입고 이력은 `list_warehouse_finder_inbounds`다. 화면은
  `/logistics/finder`. 필드 대응·전환 검증·시트 동기화 분리는
  [`WAREHOUSE_FINDER.md`](./WAREHOUSE_FINDER.md).
- 물류 상품표(`/work/logistics`)의 박스창고·출고지창고·총재고·박스재고·
  출고지재고는 활성 sandbox 세트의 `warehouse_stock_positions`를 존별로
  클라이언트에서 집계한 읽기 전용 값이다. 두 창고 자리는 각 존의 사용 순서
  1번을 표시한다. `styles.values.warehouse` / `onHand`에 쓰지 않고, 송장
  예약이나 실재고 차감과도 연결하지 않는다.
- 송장 상품 리스트는 기존 `getActiveWarehouseInventorySet` /
  `getWarehouseStockPositions`만 재사용한다. 클라이언트에서 존을 나눈 뒤
  FIFO로 자리를 배분해 A4 피킹표를 만들며 재고는 차감·예약하지 않는다.
  한 카드/구역별 분해와 다단 출력 형식(세로 1단·세로 2단·가로 3단)은
  브라우저 화면 상태다.
- `invoice_picking_route_presets`는 브랜드·창고 존(`picking` |
  `box_storage`)별 이름 있는 동선 사전이다. `route_groups` JSON만 두고
  재고·예약·송장 원장은 바꾸지 않는다. 미리보기에서 고른 동선은 지금
  목록에 있는 구역만 카드 순서를 유지하고, 없는 현재 구역은 뒤에 붙이며
  `미지정`은 항상 마지막이다. RLS는 `app.can_read_brand` /
  `app.can_edit_brand`다.
- 마이그레이션: `20260826095007_warehouse_practice.sql`,
  `20260827045956_zone_scoped_warehouse_import.sql`,
  `20260827075805_invoice_picking_route_presets.sql`,
  `20260909150000_warehouse_sheet_sync.sql`,
  `20260909150100_warehouse_sheet_sync_rpc.sql`,
  `20260909150200_warehouse_sheet_sync_service_role_grants.sql`,
  `20260909150300_warehouse_sheet_sync_replace_definer.sql`,
  `20260909160400_warehouse_inventory_sets_realtime.sql`,
  `20260916140000_warehouse_finder_search.sql`,
  `20260916161000_warehouse_finder_location_product_kinds.sql`.
- 창고 화면 자동 갱신은 `warehouse_inventory_sets` Realtime 이벤트만
  구독한다. 재고 행(`warehouse_stock_positions`)은 전체 교체 때 수천 건이
  생겨 넣지 않는다. 보이는 창고 탭만 듣고, 신호를 받으면 활성 세트·재고를
  다시 읽는다. 끊기면 화면의 새로고침 버튼으로 같은 조회를 한다.
- Edge Function: `warehouse-sheet-sync`. JWT 대신 HMAC
  (`x-atelier-timestamp`, `x-atelier-signature`)을 검증하고 Masmarulez만
  허용한다. `validateOnly`는 저장하지 않고 건수만 돌려준다. 함수는
  `service_role`로 브랜드·상품·활성 세트·등록 자리만 읽고, 쓰기는 위의
  네 인자 QR 전체 교체 RPC만 사용한다.
- 재고 원칙: [`INVENTORY.md`](./INVENTORY.md).

### 송장 내품명·출고구성 기준

- `invoice_option_maps`는 품목명·내품명 단계에서 출고구성을 저장한다. 품목명 원장
  (`invoice_product_name_maps`)은 대표 본품 1개만 두고, 복수 M번호는 이 테이블의
  구성품으로 저장한다. 신규 내품명 규칙이 있으면 그 규칙이 우선한다. 주문 원본과
  수령인 개인정보는 저장하지 않는다.
- 구성은 `invoice_option_map_components.style_id`로만 연결한다. 역할은 `main`(본품 1개),
  `included`(기본포함), `required`(필수옵션), `paid_add`(유료추가)다. 수량은 주문 1행당
  구성 수이고, 최종 CJ 수량과 출고구성 수량은 모두 `내품수량 × 구성 수량`이다.
- `display_item_name`이 있을 때만 CJ 내품명을 바꾼다. 비우면 원문을 유지하며 `-`나
  `포함:M번호...`로 덮지 않는다. 품목명 원장이 내품명 전체 단독으로 본품을 확정한
  행만 내품명을 비운다. 원본·유효 내품명이 처음부터 비어 있으면 빈칸으로 통과하고
  검토 목록에 넣지 않는다. 내품명 `/`·`,` 앞부분 단독으로 맞춘 행은 남은 suffix를
  내품명 기준으로 쓰고, 없으면 원문 조합 원장을 fallback한다. 세트 구성 저장만으로는
  내품명을 바꾸거나 비우지 않는다.
- unique는 `(brand_id, normalized_mall_name, normalized_product_name, normalized_item_name)`이다.
  쇼핑몰명을 비우면 모든 쇼핑몰에 적용한다. 자체상품코드는 참고용이며 단독 정답이 아니다.
- 매칭은 쇼핑몰+품목+내품 exact-match, 없으면 전쇼핑몰+품목+내품이다. 승인된
  `display_item_name`이 없으면 원문 유지/검토 필요로 남긴다. 처음부터 비어 있는
  내품명은 예외로 빈칸 통과한다. 구성만 저장된 기준은 세트 행 확장에만 쓰고
  내품명 완료로 보지 않는다. 빈 내품명에 구성만 있으면 구성은 펼치고 검토는 생략한다.
- 일반 상품은 원본 주문 1행이 CJ 13열 1행이다. `invoice_option_maps`의 추가
  구성품이 있으면 본품 다음에 구성품 저장 순서대로 행을 펼친다. 내품명 규칙·부속품
  사전의 M번호는 이 펼침에 넣지 않는다. 각 행은 수령인·주소·전화·주문번호 등 원본
  13열을 복사하고, 품목명만 해당 M번호의 현재 공식명으로 바꾼다. 변환된 내품명은
  모든 구성행에 동일하게 복사한다. 사은품은 그 세트 블록 뒤에 한 번만 삽입한다.
  M번호별 출고구성 XLSX는 본품과 규칙·세트 구성품을 모두 같은 수량 규칙으로 적는다.
  상품 리스트는 본품과 옵션맵 세트 구성을 `품목`, 내품명 규칙·부속품 사전 결과만
  `내품`으로 나눈다. 같은 M번호의 총수량 합산은 유지한다.
- `품목명 변환` 단계 스냅샷부터 실제 세트 구성품을 여러 행으로 펼친다. 내품명 전체로
  본품을 찾아 소비한 행은 이 단계부터 내품명을 비우고, 앞부분만 소비한 행은 suffix를
  보여 주며, 나머지는 원문을 유지한다. `내품명 변환` 단계부터 승인된 변환 내품명을
  모든 구성행에 적용한다.
- RLS는 `app.can_read_brand` / `app.can_edit_brand`를 사용한다.
- 마이그레이션: `20260813180000_invoice_option_maps.sql`,
  `20260818120000_invoice_item_name_rules.sql`,
  `20260819153000_invoice_item_name_rule_lookup_key.sql`,
  `20260813190000_invoice_product_name_maps.sql`,
  `20260813200000_invoice_product_name_lookup_key.sql`.

### 브랜드별 AI 설정

- `ai_feature_routes`는 브랜드·기능마다 제공자(`openai|anthropic|gemini`)와
  모델 ID, 내부 안전 스위치 `learning_mode(observe|assist)`, 선택적 월 소프트 예산을
  저장한다. 일반 운영은 항상 `assist`이며 관리 화면에서 모드를 고르게 하지 않는다.
  `observe`는 장애 대응 시 확정 사례 반영만 잠시 끄는 개발자용 롤백 값이다.
  API 키는 DB·Git·브라우저에 두지 않고 Edge Function
  Secret(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`)에만 둔다.
  기능 키는 `invoice_product_recommendation`,
  `invoice_item_name_recommendation`, `invoice_accessory_recommendation`,
  `company_assistant`이다.
  내품명 라우트는 부속품 라우트를 한 번 복사하고 이후 독립 관리한다.
  모델 변경 시 해당 기능 캐시만 지우고 자동 누적학습은 계속 유지한다. 확정 사례는
  모델과 독립된 데이터이므로 모델을 바꿔도 다시 수동 전환할 필요가 없다.
- 기본 정책은 `hybrid_auto`다. 확정 원장·등록 이력·유사도 1위가 충분하면
  AI를 건너뛰고, 후보가 없거나 저신뢰 1개면 수동 확인, 2개 이상이 애매할
  때만 상위 16개를 AI에 보낸다. `decision_config.aiTopN` 기본·상한은 16이다.
  임계값은 로컬 정밀도 검증으로 맞추며 일반 화면에서는 직접 고치지 않는다.
- `ai_recommendation_cache`는 브랜드·기능·모델·입력 fingerprint로 추천을 공유한다.
  fingerprint에는 후보 목록과 내품명 확정 사례가 들어간다.
- `ai_recommendation_feedback`는 품목명 원장 저장에 성공한 사람 확정만 남긴다.
  최종 `style_id`가 정답이고, 최초 제안은 `suggested_style_id`, 결과는
  `confirmed|corrected|reverted`다. 원장 저장과 피드백은
  `save_invoice_product_name_map_with_feedback` 한 트랜잭션이다.
  되돌리기는 최신 피드백을 `reverted`로 표시하고 관련 캐시를 지운다.
- 내품명 사례는 `ai_item_name_recommendation_feedback`와 구성품 자식 테이블에
  따로 둔다. AI 저장 경로는 `save_invoice_item_name_rule_with_feedback`이
  규칙·구성품·피드백·캐시 무효화를 원자 처리한다. 수동·엑셀 저장 API는
  기존처럼 호환된다.
- 피드백의 `cache_id`는 추천 출처를 추적하는 UUID일 뿐 FK가 아니다. 한 캐시 응답으로
  만든 여러 규칙을 저장할 때 첫 저장이 일시 캐시를 삭제해도 뒤 피드백은 독립적으로
  저장돼야 한다. 영구 원장인 피드백을 삭제 가능한 캐시 행에 종속시키지 않는다.
- 후보 검색은 활성 원장 exact를 항상 최우선으로 하고, 과거 피드백은 조회 키별
  최신 유효 확정만 본다. 전역 인기 가산점은 쓰지 않고 같은·유사 문맥의
  확정·수정 사례만 점수를 보정한다.
- 내품명 사례 검색은 `search_invoice_item_name_cases`다. 활성 규칙과 최신
  유효 확정에서 `내품명 + 본품 + 조회 키`가 가까운 사례를 찾는다. exact
  변환 우선순위는 바꾸지 않는다. `observe`에서는 사례만 모으고, `assist`에서만
  같은 결과의 가까운 사례로 로컬 초안을 만들고 few-shot을 넣는다.
- 캐시 무효화는 `brand_id + feature_key + 관련 키`다. 키가 비면 해당 기능
  전체를 지운다. 1인자 함수는 브랜드의 모든 기능 캐시를 지운다.
- `ai_usage_logs`는 토큰, `resolution_source`, 캐시 적중, AI 생략, nullable
  추정 USD와 가격 버전을 남긴다. 가격표는 `ai_model_pricing`이며 모르는
  모델은 호출을 막지 않고 토큰만 표시한다. 앱 값은 추정치이고 공식 청구액은
  제공자 대시보드다. 프롬프트·응답 원문과 주문자 개인정보는 저장하지 않는다.
- 본품 확인 화면의 `AI 추천 일괄 검토`는 추천을 모으는 단계와 원장에 쓰는
  단계를 나눈다. `추천 모으기`는 남은 내품명을 순회해 추천 1순위를 목록으로만
  만들고 원장을 건드리지 않는다. 사람이 목록에서 고른 항목만 `등록`으로
  저장한다. AI가 스스로 원장을 바꾸는 경로는 두지 않는다.
- 확실도 `decision_config.high` 이상이면 기본 선택하고, 미만이면 선택을 풀어
  둔 채 보여준다. 사람이 직접 체크하면 미달 항목도 등록할 수 있고 그때는
  검토 사유에 남긴다. 추천을 못 받은 항목은 이유와 함께 목록 밖에 남긴다.
- AI 검수표에서 같은 정규화 등록 키에 서로 다른 본품 M번호가 추천되면 저장 전까지
  회색 검토 안내로 표시한다. 사람이 한 행의 M번호를 명시적으로 고르고 Enter로
  확정하면 그 M번호를 현재 검수표의 같은 등록 키 행에 기준값으로 전파해 준비 완료로
  넘긴다. 실제 DB 저장은 기존 준비 완료 일괄 등록에서만 실행한다.
  같은 키·같은 M번호를 여러 원본 조합이 공유하면 품목명 원장 저장은 한 번만 실행하고,
  조합별 `invoice_option_maps` 구성품 저장은 각각 유지한다. M번호는 SKU 단위이므로
  색상·사이즈가 다른 SKU는 서로 구분되는 등록 조회 키를 사용해야 한다.
- 추천은 펼친 그룹에서만 계산되므로 최종 품목명에 곧바로 흘려보내지 않는다.
  출력은 언제나 원장에 등록된 값만 쓰고, 등록은 사람이 승인한 일괄 검토나
  개별 `등록`을 거친다. 등록 내역은 최근 저장 목록에서 되돌릴 수 있다.
  등록·되돌리기는 화면 안에서 바뀐 원장 키에 걸린 행만 다시 맞추고, 전체 재매칭은
  내품명 단계 진입 때 한 번 실행한다. DB 저장 경로는 바꾸지 않는다.
  로직: `src/features/logistics/useInvoiceProductNameBulkAiApply.ts`.
- 유사 후보는 `app.search_invoice_product_candidates_core`가 브랜드 권한을
  한 번만 검사한 뒤 exact → 원장 trigram → 상품명 trigram 순으로 고른다.
  검색 키는 앱 `normalizeInvoiceText`와 같은
  `app.normalize_invoice_lookup_key`로 맞춘다. NFKC, 제로폭·NBSP, 대괄호·대시
  통일, 공백 축약, `]` 뒤 공백 제거, 소문자화 후 200자로 자른다.
  AI 피드백의 정규화 키만 새 규칙으로 다시 계산하고, 업무 원장
  `normalized_*` 열은 앱이 쓰므로 마이그레이션에서 대량 재작성하지 않는다.
  품목명 AI 퍼지 후보는 `product`·`product_item*`처럼 품목 문맥이 있는
  키만 보낸다. `item_full` 같은 옵션 단독은 exact 원장·등록 후보에만
  남기고, 색상 유사도로 다른 상품을 끌어오지 않게 한다. 품목 문맥 키가
  없을 때만 기존 전체 키로 돌아간다.
  `public.search_invoice_product_candidates`는 기존 시그니처의 래퍼다.
- 읽기는 `app.can_read_brand`, 설정 쓰기는
  `app.is_admin() or app.is_brand_lead(brand_id)`다. 일반 멤버는 선택된
  설정으로 추천만 요청한다.
- 게이트웨이는 `supabase/functions/ai-gateway` 하나다. 앱 API는
  `src/lib/supabase/ai-settings.ts`, `ai-gateway.ts`, `ai-candidates.ts`다.
- 회사 AI 도우미(`feature_key = company_assistant`, action
  `company_assistant_chat`)는 앱 사용법·업무 문장 정리·일반 질문만 답한다.
  1차 버전은 회사 DB·현재 화면·도구를 읽거나 쓰지 않는다. 대화 원문은 저장하지
  않고 `ai_usage_logs`에 토큰·추정 비용·성공 여부만 남긴다. 사용량은 현재 단일
  운영 브랜드 ATELIER(`b0000000-0000-4000-8000-000000000001`)에 귀속한다.
  한도는 질문 500자, 직전 대화 1턴, 답변 300토큰, 사용자당 하루 20회, 20초
  timeout이다. 이메일·전화·주민등록번호·API 키 패턴은 모델에 보내지 않는다.
  초기 월 소프트 예산은 2 USD다. 쓰기·삭제·발주·출고 확정은 연동하지 않는다.
- 부속품 사전 추천은 별도 `feature_key = invoice_accessory_recommendation`이다.
  처음에는 품목명 추천 라우트를 한 번 복사하고, 이후 AI 설정에서 따로 바꿀 수
  있다. action은 `recommend_accessory_rules`다. 미인식 조각의 후보를 모아
  사람이 체크·수정한 항목만 저장한다. AI가 사전을 직접 바꾸는 경로는 두지
  않는다. 제공한 상품 후보 밖의 M번호와 효과 없는 후보는 보류한다.
  `ignore` 후보는 기본 선택하지 않는다.
- 전역 사전(`invoice_accessory_rules`)은 모든 본품·조회 키에 같은 조각 규칙이
  안전할 때만 쓴다. dry-run은 문맥별로 미인식이 늘거나 기존 결과가 깨지면
  통과시키지 않는다. `Pink` 같은 단색 단어 token, 일부 문맥만 해결하는 규칙,
  문맥별 결과가 다른 규칙은 기본 선택하지 않는다.
- 전역 규칙이 위험하면 같은 검토 목록에 `lookup_key` exact 내품명 규칙 초안을
  올린다. 고유 키는 `(itemName, mainStyleId, productLookupKey)`이고 기존 활성
  규칙은 덮어쓰기 대상이다. 저장은 사람이 고른 전역 후보는
  `saveInvoiceAccessoryRules`, 조회 키 후보는 `saveInvoiceItemNameRules`로
  나눈다. 같은 문맥에 둘 다 고르면 조회 키 규칙만 남긴다.
  로직: `src/lib/invoice/accessory-suggest.ts`,
  `src/features/logistics/useInvoiceAccessoryBulkAiApply.ts`.
- 내품명 옵션 일괄추천은 `invoice_item_name_recommendation` 전용 라우트를 쓰고
  게이트웨이 `mode = item_name`으로 프롬프트와 캐시를 분리한다. 한 요청은
  최대 8개 실제 `(내품명, 확정 본품, 조회 키)` 문맥을 판정하고, 각 문맥은
  `components | delete | hold` 중 하나만 반환한다. 조회 키가 다르면 같은
  내품명·본품이어도 따로 판정한다. AI가 고를 수 있는 M번호는 해당 문맥에
  제공한 후보(문맥별 최대 16개)로 제한하며 후보가 없거나 불확실하면 `hold`로
  남긴다.
- 사람이 고른 추천만 `invoice_item_name_rules`에 저장한다. 같은 내품명의 여러 실제
  문맥이 모두 선택되고 고신뢰·무수정·동일 결과일 때만 `global` 한 건으로 저장한다.
  단일 문맥, 일부 선택, 저신뢰 직접 선택 또는 수정한 행은
  `(main_style_id, item_name, product_lookup_key)` `lookup_key` exact로 저장한다.
  추천을 못 받은 행은 표에서 구성품/비움을 직접 정한 뒤 exact로 저장할 수 있다.
  단, 상품 연결 예외 행은 본품 `styles.id`가 없는 것이 정상이고 더 좁은 범위를 만들
  수 없으므로, 같은 내품명의 현재 문맥이 모두 상품 연결 예외일 때 사람이 확정한
  결과를 `global` exact로 저장한다. 일반 본품 미확정 행은 이 예외를 적용하지 않는다.
  로직: `src/lib/invoice/item-name-ai-review.ts`,
  `src/features/logistics/useInvoiceItemNameBulkAiApply.ts`.
- 롤백: 새 테이블·컬럼은 additive다. 문제가 있으면 `learning_mode`를
  `observe`로 두고 기능 라우트를 끄면 추천 화면은 기존 Enter 검수로 돌아간다.
  캐시는 복구 대상이 아니다. 원장·규칙은 구현 전 XLSX 스냅샷
  `docs/backups/ai-learning-pre-20260826.xlsx`로 되돌린다.
- 배포 검증: `ai_learning_v2` 마이그레이션과 `ai-gateway` 배포 후
  `npm run verify:ai-learning-rpc`(읽기 전용)로 새 컬럼·가격표·RPC를 확인한다.
  이어서 `npm run verify:ai-learning-deployment`로 내품명 전용 라우트,
  Edge Function, 토큰·추정비용 로그를 통합 확인한다. 후자는 테스트용 캐시와
  사용량 로그를 1건 남긴다. 적용 전에는 실패가 정상이다.
- 마이그레이션: `20260814013200_ai_feature_routes.sql`,
  `20260814025900_ai_hybrid_recommendation.sql`,
  `20260814033319_ai_cache_lookup_invalidate.sql`,
  `20260819190000_invoice_accessory_ai_route.sql`,
  `20260826034304_ai_learning_v2.sql`,
  `20260826042107_ai_learning_v2_advisor_fixes.sql`,
  `20260826044258_ai_learning_automatic_assist.sql`,
  `20260826051756_ai_feedback_ephemeral_cache_fix.sql`,
  `20260831055019_invoice_ai_accuracy_foundation.sql`,
  `20260908181000_company_assistant_ai_route.sql`.

### 송장 사은품 증정 · 작업 지시

사은품 증정과 작업 지시(예: 전체 선물포장)는 역할이 다르다. 물리 테이블
`invoice_prefix_*`는 이번 단계에서 rename/drop 하지 않고, 앱 모델만
`InvoiceGiftRequest`로 부른다.

#### 사은품 증정 (`invoice_prefix_*`)

- 요청 건(`invoice_prefix_requests`)과 대상 품목(`invoice_prefix_items`) 두 단계다.
  요청 건은 제목·쇼핑몰·행사 기간(분 단위)·산정 단위(`count_basis`)·합포장
  처리(`merge_basis`)를 갖고, 항목은 원본 품목명·랜덤 여부를 담는다.
  `invoice_prefix_items.prefix`는 데이터 보존용으로 남기되 빈 값을 허용하며
  deprecated다. 나가는 제품은 `invoice_prefix_item_products.style_id`만 사용한다.
- 항목의 `product_name`은 사방넷 원본 품목명 완전 일치 키다. 데이터 시트 연결이 아니다.
- 행사 기간은 `starts_at` / `ends_at`의 `timestamp`(시간대 없음)이다. 사방넷 주문일시가
  시간대 없는 한국 벽시계 문자열(`2026-08-08 20:54`)이라 `timestamptz`를 쓰면 UTC로
  밀릴 수 있다. 앱 표준은 `YYYY-MM-DD HH:MM`이고 양끝 포함으로 비교한다.
- 매칭은 쇼핑몰명 + 원본 품목명 완전 일치이고, 주문일시가 행사 기간 안일 때만 적용한다.
  원 주문 품목명에는 접두어를 붙이지 않는다.
- 사은품 개수는 `count_basis`로 센다. `per_order`는 같은 합포장에서 주문일시가 같은
  행을 한 주문건으로 보고 1개, `per_product`는 (주문건, 품목명)당 1개,
  `per_quantity`는 내품수량 합이다. `merge_basis`가 `per_shipment`이면 합포장당
  1개로 줄인다. 합포장 키는 받는분성명 + 전화번호(숫자만) + 주소 + 쇼핑몰명이다.
- 배정 결과는 합포장마다 `사은품(1) : 현재 styles.name`부터 번호를 매긴 별도 행이다.
  수량 1, 자체품번코드 빈 값, 배송·주문 필드는 근거 원 주문 행에서 복사한다.
  품절 제외 키는 `style_id`다. M번호 상품명을 바꾸면 다음 배정부터 새 공식명이 반영된다.
- 기간이 겹치는 요청 건이 둘 이상이면 오늘 작업의 **사은품 추가** 단계에서 충돌로
  보여주고 사용자가 고른 요청 건을 쓴다.

#### 사은품 원본행 치환 (`invoice_gift_source_*`)

캠페인형 `invoice_prefix_*`는 “구매 조건 충족 → 사은품 **새 행 추가**” 전용이다.
원본 품목명이 `[사은품]`·`[증정]`으로 시작하는 요청행을 실제 M번호로 **제자리 치환**하는
흐름은 기간·행 추가·선착순과 의미가 달라 별도 모델이다.

- `invoice_gift_source_maps`는 `brand_id + normalized_mall_name + normalized_product_name`
  exact 1규칙이다. 정규화는 앱 `normalizeInvoiceText`로 넣고 DB generated column을
  쓰지 않는다. `assignment_mode`는 `fixed`(1종) 또는 `balanced_random`(누적 최소 후보
  중 안정 해시)이다. `unique_per_recipient` 컬럼은 호환용으로 남기되, 배정은 작업자
  옵션 없이 **현재 업로드 파일 한 건**에서 받는분 단위로 항상 최대 다양성을 쓴다.
  받는분 키는 성명 + 전화(숫자) + 주소이고 쇼핑몰명은 빼며, 식별 필드가 비면 주문
  지문으로 폴백한다. 행 추가 캠페인과 품목명 대체를 한 resolver에서 묶고, 기존
  확정·고정은 잠근 뒤 랜덤만 후보가 적은 건을 보호하는 최대 매칭으로 고른다.
  고정 규칙이나 후보 합집합이 부족하면 최소 횟수만 반복하고 비차단 안내를 남긴다.
  고객별 장기 이력은 만들지 않으며, 새 파일을 올리면 받는분별 사용 M번호도 초기화한다.
- `invoice_gift_source_map_products`는 `(brand_id, map_id)`·`(brand_id, style_id)`
  복합 FK로 후보 M번호 순서와 `(map_id, style_id)` 중복을 막는다.
- `invoice_gift_source_allocations`의 unique는 style과 무관한 `allocation_key`다.
  주문 지문·수량 슬롯만 저장하고 수령인·전화·주소는 넣지 않는다. 후보 풀이 바뀌어도
  기존 주문은 재추첨하지 않는다.
- 원자 RPC: `save_invoice_gift_source_map`(부모+후보 풀),
  `assign_invoice_gift_source_rows`(map별 자동 배정, 호환용),
  `confirm_invoice_gift_source_allocations`(브라우저가 고른
  `map_id + allocation_key + style_id`를 한 트랜잭션에서 검증·확정).
  새 작업 흐름은 매핑 기준만 저장하고 신규 슬롯 배정은 브라우저 통합 plan에서
  미리보기한 뒤 다운로드 직전에 `confirm_invoice_gift_source_allocations`로
  확정한다. 후보 풀 소속·브랜드 편집 권한·기존 allocation 재사용을 검증하고
  수령인 키/PII는 저장하지 않는다. 외부 RPC는 `SECURITY INVOKER`와
  `app.can_edit_brand`를 유지한다. 균등 랜덤이 부르는 `app.fnv1a_32_utf8(text)`만
  `authenticated` 실행을 열고 `public`·`anon`은 막는다.
- 감지는 선행 `[사은품]`·`[증정]` 또는 저장된 `composition_gift` 역할로만 한다.
  `컬러랜덤`은 사은품 판정이 아니라 균등 랜덤 추천에만 쓴다.
- 이번 파일 전용 규칙은 브라우저 메모리에만 두고, 재사용 설정과 배정만 Supabase에
  남긴다. 활성 저장 매핑은 새 파일에서 별도 클릭 없이 자동 적용한다. 기존
  `invoice_gift_source_allocations`는 `allocation_key`로 잠가 재사용하고, 신규
  슬롯만 저장된 고정/균등 랜덤 후보 풀로 배정한다. 비활성 매핑과 이번 파일에서
  명시한 제외 키는 자동 적용하지 않는다. 원문 품목명·내품명은 보존한다.
- 품목명 AI 검수표에서 빼는 시점은 사은품 overlay가 해당 행을 `gift_mapped` 또는
  `gift_pending`으로 바꾼 뒤다. 매핑·allocation 조회가 끝나기 전에는 overlay를
  확정하지 않아 사은품 행이 검수표에 잠깐 나타나지 않게 한다.
- 저장된 매핑은 기준정보 「사은품 증정」의 품목명 대체 목록에서 보고 고친다.
  원본 사은품 후보 행은 캠페인 `planInvoicePrefixes` 입력에서 빼 중복 추가를
  막는다.
- 최종 송장 표시명은 캠페인 추가 행과 같다. `kind = gift` 행을 출력 순서대로
  합포장마다 `사은품(1) : 현재 styles.name`부터 다시 번호 매긴다. 품목명 대체와
  사은품 행 추가가 한 합포장에 섞여도 번호를 이어 쓰고, 다른 합포장에서는 1부터
  시작한다. 출고구성의 M번호·공식명·수량은 접두어 없이 유지한다.

#### 사은품 선착순 원장

- `invoice_prefix_requests.uses_first_come`이 켜진 요청만 원장을 쓴다.
- 한도 방식은 요청별 `first_come_limit_mode`로 고른다.
  - `per_style`: `invoice_gift_quotas`의
    `(brand_id, request_id, style_id)`별 행사 배정수량을 쓴다. 같은 M번호가 여러
    대상 품목에 쓰여도 요청 안에서 한 quota를 공유한다.
  - `shared_total`: `first_come_total_limit`을 쓰며, 선택한 모든 M번호에서 실제로
    나가는 사은품 수의 합계가 이 수량에 도달하면 종료한다. 예를 들어 여러 종류의
    사은품을 섞어도 전체 100개가 확정되면 끝난다.
- `invoice_gift_allocations`는 실제 사은품 1개당 1행이다. 사용량·잔여는 활성
  배정 합계로 계산하며 별도 가변 카운터를 두지 않는다.
- 주문 식별은 쇼핑몰명 + 고객주문번호 + 주문일시 + 멱등 지문(`order_fingerprint`,
  `allocation_key`)만 저장한다. 수령인·전화번호·주소 등 PII는 원장에 넣지 않는다.
  주문번호가 없으면 브라우저에서 만든 비가역 익명 지문을 쓴다.
  `allocation_key`는 fingerprint·item·style·slot을 US(`0x1f`)로 이은 문자열이다
  (Postgres text에 null byte를 넣을 수 없다).
- 두 한도 방식 모두 카운트 단위는 **실제 사은품 1개**다. 고정 세트는 M번호별
  잔여가 모두 있거나 전체 합계 잔여가 세트 크기 이상일 때만 원자 배정한다.
  원자 확정 단위(`atomic_group_key`)는 사은품 그룹(세트 1개 단위)마다 소스 주문
  행 하나에 고정하며, 그 그룹의 `allocation_key`·`order_fingerprint`와 같은 주문
  지문을 가리킨다. 같은 그룹의 구성품은 모두 같은 주문 행에 붙는다.
  랜덤은 M번호별 모드에서는 잔여가 있는 M번호 중에서, 전체 합계 모드에서는 선택된
  M번호 중에서 기존 행사 배정 수가 고르게 되도록 고른다. 이미 확정된 M번호는
  재추첨하지 않는다.
- 미리보기는 DB를 바꾸지 않는다. 사은품 행/최종 XLSX 다운로드 직전에
  `confirm_invoice_gift_allocations` RPC로 원자 확정한다. 동일 파일 재실행은
  멱등키로 재사용하며 중복 차감하지 않는다. 취소된 주문은 자동 재배정하지 않는다.
- 주문 단위 해제는 `cancel_invoice_gift_allocations`다. 배정 이력이 있는 요청은
  삭제·구조 변경을 막고, 제목·메모·활성·한도 증가만 허용한다.
- 재고·예약발송 연결 원칙은 [`INVENTORY.md`](./INVENTORY.md)를 본다. 향후
  `stock_reservations`가 allocation을 참조할 수 있게 경계를 둔다.

#### 출고상태 예발·단종 (`invoice_preorder_holds`, `invoice_discontinued_styles`)

- 기준정보 출고상태에서 관리한다. 브랜드·`styles` 복합 FK로 연결한다.
- 예발은 `started_on`·`ship_on`·`reason`을 필수로 둔다. 진행 중(`active`)은
  상품당 1건만 허용한다. 목록에서 빼면 삭제하지 않고 `cleared`로 바꿔 과거
  참고 기록으로 남긴다. 같은 상품을 다시 예발하면 새 행을 만든다.
- 출고 예정일 연장은 `invoice_preorder_hold_extensions`에 이전 날짜·새 날짜·
  사유를 남기고 `ship_on`만 최종일로 갱신한다. 단순 수정은 이력에 넣지 않는다.
- `ship_on`이 지나도 자동 종료하지 않는다. 「종료」(`ended` + `ended_on`)를
  누르기 전까지 `active`다. 종료일은 예정일보다 이를 수 있다.
- 종료일이 출고 예정일과 다르면(조기·지연 종료) `ended_reason`을 필수로 남긴다.
  예정일과 같으면 사유는 비운다.
- 「제거」는 잘못 등록한 `active` 행을 삭제한다. 경고 확인 후 지우고 과거
  기록에 남기지 않는다. 정상 종료는 「종료」만 쓴다.
- 단종은 `invoice_discontinued_styles`에 상품당 1행이다. 제거는 삭제다.
- 재고부족 카드와 송장 재고·예약 단계의 자동 제외 반영은 이후 연결한다.

#### 작업 지시 (`invoice_work_instructions`)

- 지시(`invoice_work_instructions`)와 대상 원본 품목명
  (`invoice_work_instruction_items`)으로 나눈다. 쇼핑몰 조건은 없다.
  `match_mode`는 지시 1건에 하나다. `exact`(기본, 기존 완전일치) 또는
  `prefix`(시작어). 시작어도 같은 대상 목록에 등록한다. 비교는
  `normalizeInvoiceText` 한 뒤 등록 글자 전체로 `startsWith` 한다. 대괄호·공백·
  글자를 쪼개거나 태그 안만 보지 않는다. `[선물 포장]`과 `[선물포장]`은 다른
  시작어이고, `[선물포장]`은 `[선물포장] 울 코트`에만 맞으며
  `[선물포장완료] 울 코트`에는 맞지 않는다.
  적용 기간(`starts_at` / `ends_at`, `timestamp` 시간대 없음)은 선택이다.
  둘 다 null이면 중지 전까지 항상 적용하고, 있으면 사은품과 같이 주문일시가
  양끝 포함 기간 안일 때만 적용한다. 폼에서 항상/기간을 고르며, 항상이면
  기간 칸을 숨기고 둘 다 null로 저장한다.
- 활성 지시만 모든 쇼핑몰에 적용한다. 한 행에 여러 지시가 맞으면 완전일치가
  시작어보다 앞선다. 시작어끼리는 더 긴 시작어가 이긴다. 기간 있는 지시가
  항상 지시보다 앞선다. 같은 순위가 둘 이상이면 오늘 작업에서 충돌로 보여
  붙이지 않는다. 같은 원본 품목명(또는 시작어)은 한 지시 안에서만 unique이고,
  기간이 겹치지 않으면 여러 지시에 둘 수 있다.
- 표시 문구는 자체품번 변환이 끝난 최종 공식명 앞에 붙인다. 사은품 행에는 적용하지
  않는다. 중지(`is_active = false`)한 지시는 적용하지 않는다.
- 나가는 포장재는 `invoice_work_instruction_products.style_id`로 연결한다.
  예: Gift box L(`styles`). `count_basis`는 기본 `per_shipment`(합포장당 1개)이고
  `per_order` / `per_row` / `per_quantity`도 있다. 오늘 작업에서 적용된 행만 집계한다.
  송장에 별도 행을 만들지 않으며, 실재고 테이블은 아직 없다. 이후
  `stock_reservations`가 이 집계 수량을 예약으로 받는다.

#### 오늘 작업 최종 행 순서

```
파일 올리기 → 파일 확인 → 사은품 추가 → 작업 지시 → 품목명 변환 → 내품명 변환 → (임시) 출고반영 → 재고·예약 → 상품 리스트 → 최종 행
```

1. 원본 품목명으로 사은품 적격·배정과 작업 지시 매칭을 확정한다.
   선착순이면 기존 원장을 재사용하고 잔여 한도 안에서만 이번 예정을 계산한다.
2. 품목명 단계에서만 원본 품목명을 본품 공식명으로 바꾼다. 내품명 `/`·`,` 앞부분
   단독으로 본품을 찾은 행은 앞부분을 소비하고 남은 옵션을 내품명 단계로 넘긴다.
   내품명 전체 단독으로 본품을 찾은 행은 내품명을 빈 값으로 소비한다. 그 외 후보는
   내품명 원문을 유지한다. 미등록 조합은 품목명 검토 목록에만 나타난다.
3. 내품명 단계는 확정된 본품과 유효 내품명으로 표시명·출고구성을 계산한다.
   우선순위는 조회 키 exact → 기존 본품 전체 → 공통 → 기존 `invoice_option_maps` →
   부속품 사전 → 원문 유지다.
   지우기 규칙은 내품명을 비우고, 구성품 규칙은 최신 공식명 조합을 쓴다. 품목명
   단계에서 전체를 소비한 내품명과 처음부터 빈 내품명은 빈 값으로 두고 검토
   목록에 넣지 않는다. 세트 구성만으로는 내품명을 바꾸거나 비우지 않는다.
   사은품 행(`kind = gift`)은 미변환 목록에서 제외한다.
4. (임시) 출고반영은 품목명·내품명 변환에서 나온 본품·내품만 M번호로 합쳐
   보여 주고, 백업하면 `outbound_shipments`에 `source='invoice'`로 저장하고
   `invoice_work_runs` 최근 작업과 `invoice_work_run_order_keys`에도 남긴다.
   출고 원장·파일 지문은 상품 연결 예외 제거 후 `processRows`를 쓰고, 주문
   키는 예외 제거 전 `workRows`를 기록한다. 그래서 같은 합포장의 예외 행도
   다음 재등록에서 중복으로 잡힌다.
   주문일·출고업체·SKU별로 수량을 나누며 사은품·포장재는 넣지 않는다.
   미해결 품목/내품명, 주문일시 없음, 출고업체 미연결, styleId 누락이 있으면
   부분 저장하지 않는다. 재고는 건드리지 않는다. 최근 작업에서
   파일명·작업자·시각을 고치거나 이력과 같은 파일 지문의 출고 원장·주문
   키를 함께 지울 수 있다.
5. 재고·예약 단계는 단종·재고부족·예약발송 상품을 모아 이번 송장에서 제외할지
   유지할지 고른다. 기준정보 출고상태의 예발(`invoice_preorder_holds`)·단종
   (`invoice_discontinued_styles`)은 DB에 저장한다. 예발은 목록에서 빼도
   `cleared`로 남겨 과거 참고 기록으로 본다. 실제 주문 제외 반영은 이후 연결한다.
6. 상품 리스트는 브라우저 메모리의 출고구성(`buildOutgoingComponentRowsFromStages`)을
   읽기 전용으로 집계한다. 품목(본품·옵션맵 세트 구성)·내품(내품명 규칙·부속품
   사전)·사은품·포장재 중 체크한 종류만 M번호로
   중복 제거하고 수량을 합친다. 합친 수량은 활성 연습 세트의 출고창고·박스창고
   자리에 FIFO로 나누고, 자리번호 오름차순·위치 첫 구역 탭·출력 전 동선
   미리보기·A4 피킹표로 보여 준다. 동선 묶음·한 카드/구역별 분해와 다단
   출력 형식은 출고창고용·박스창고용 화면 상태이며 DB에 저장하지 않는다. 주문
   개인정보와 집계 결과도 저장하지 않으며 사은품 원장·재고도 바꾸지
   않는다. 빈 M번호와 `unknown` 행은 합계에서 뺀다.
7. 다운로드 직전에 선착순 신규 배정을 원자 확정한 뒤, 실제 세트면 구성품별 CJ
   행을 펼치고 각 상품 행의 최종 품목명 앞에 작업 지시 문구를 붙인다. 내품명
   규칙의 M번호는 CJ 행을 늘리지 않고 출고구성 XLSX에만 반영한다. 사은품은 그
   세트 블록 뒤에 순서대로 삽입한다. CJ 13열과 M번호 출고구성 XLSX를 따로
   내려받는다. 한 단계의 실패가 다른 열을 되돌리거나 비우지 않는다.
   CJ 13열을 내려받은 뒤에는 비개인정보 작업 이력과 사이트별 집계를 저장한다.
   이력 저장이 실패해도 파일 다운로드는 유지하고, 같은 파일 지문은 한 작업으로
   갱신한다.

#### 사방넷 사이트 연결 · 출고 집계

별도 사이트 마스터는 두지 않는다. 파일의 쇼핑몰명은 기존 `code_usage_targets`
정식명과 `code_usage_target_aliases`에 exact 매칭한다. 비교 키는
`compactOutboundPartnerKey`다. 빈 쇼핑몰명과 미등록 값은 파일 확인 단계에서
막고, 비활성 일치는 자동 연결하지 않으며 출고업체 재활성 규칙을 따른다.

- 원본 주문 행과 수령인·전화·주소는 브라우저 메모리에만 둔다.
- `invoice_work_runs`는 브랜드·비개인정보 파일 지문(SHA-256)·파일명·작업자
  스냅샷·원본/주문/CJ/검토 수치만 저장한다. 고유 범위는
  `(brand_id, file_fingerprint)`다.
- `invoice_work_site_summaries`는 `(brand_id, run_id, usage_target_id)`마다
  원본 쇼핑몰 표기, 주문 건수, 원본 행수·수량, CJ 주문/사은품 행수·수량을
  둔다. 주문 지문은 메모리에서만 중복 제거하고 DB에 넣지 않는다.
- `invoice_work_run_order_keys`는 `(brand_id, run_id, order_key_hash)`만
  저장한다. 해시 원문은 정규화한 고객주문번호·쇼핑몰명·주문일시이며
  평문은 넣지 않는다. 같은 주문의 여러 SKU 행은 한 키로 묶는다.
  기록 범위는 상품 연결 예외 제거 전 `workRows`다. 출고 원장·파일 지문은
  예외 제거 후 `processRows`를 유지한다.
- 파일 확인 직후 `lookup_invoice_backed_up_order_keys`로 과거
  `(임시) 출고반영` 백업과 같은 키를 찾는다. 확인창에서 승인한 뒤에만
  해당 주문의 모든 행을 이후 단계에서 제외한다. 배포 전 이력은 키가 없어
  역산·백필하지 않고, 이후 백업부터 감지한다.
- 과거 백업이 상품 연결 예외 행 키를 남기지 않은 경우, 현재 파일의 엄격한
  주문키 일치 행을 기준으로 활성 `invoice_product_name_exclusions`와 같은
  합포장·주문시각인 예외 행만 호환 제외한다. 미일치 주문키 묶음은 전체가
  예외 행일 때만 빼고, 일반 상품·다른 주소/시각·비활성 예외는 남긴다.
  주문키가 없는 예외 행은 같은 묶음에 엄격 일치 본품이 있을 때만 뺀다.
- `record_invoice_work_completion`은 `SECURITY INVOKER`이며 대상 출고업체가
  같은 브랜드인지 검사한 뒤 작업을 upsert하고 사이트 집계를 한 트랜잭션에서
  교체한다.
- `(임시) 출고반영` 백업은 `backup_invoice_outbound_work`로 출고 원장·이력·
  주문 키를 한 트랜잭션에서 저장한다. 이미 CJ 13열을 내려받은 작업이면
  출력·사은품 수치는 유지하고 원본 행수·주문 건수·사이트 원본 수량과
  주문 키만 갱신한다.
- `update_invoice_work_run`은 파일명·작업자·작업 시각만 고친다.
- `delete_invoice_work_run`은 이력과 `source='invoice'`이면서 같은 파일 지문인
  출고 원장을 한 트랜잭션에서 지운다. 주문 키는 run 삭제 CASCADE로 함께
  빠져 해당 주문을 다시 처리할 수 있다. 재고는 건드리지 않는다.
- 로직: `src/lib/invoice/mall-resolution.ts`,
  `src/lib/invoice/invoice-order-key.ts`.
  저장소: `src/lib/supabase/invoice-work-history.ts`.
  화면: `InvoiceMallResolutionDialog`, `InvoiceWorkPage` 파일 확인·작업 이력,
  `InvoiceBackedUpOrderDialog`, `InvoiceOutputStepPanel`,
  `InvoiceWorkHistoryPanel`.
- 회귀 검증: `npm run verify:invoice-mall`, `npm run verify:outbound-reflect`,
  `npm run verify:invoice-order-key`.
- 마이그레이션: `20260828075955_invoice_work_history.sql`,
  `20260904040300_replace_invoice_outbound_shipments.sql`,
  `20260904032113_invoice_work_run_manage.sql`,
  `20260904041000_invoice_work_run_order_keys.sql`.

- 로직: `src/lib/invoice/prefix-transform.ts`, `gift-assign.ts`,
  `gift-diversity.ts`, `gift-unified.ts`,
  `gift-confirm.ts`, `work-instruction-transform.ts`, `product-name-patterns.ts`,
  `product-name-tags.ts`, `product-name-transform.ts`, `item-name-transform.ts`,
  `option-transform.ts`, `option-ledger-import.ts`, `mall-resolution.ts`,
  `invoice-output.ts`,
  `invoice-order-key.ts`,
  `product-list-summary.ts`, `product-list-warehouse.ts`,
  `product-list-print.ts`, `product-list-route.ts`,
  `prefix-paste.ts`, `accessory-resolve.ts`,
  `outbound-reflect-summary.ts`.
  저장소: `invoice-prefix-requests.ts`, `invoice-gift-allocations.ts`,
  `invoice-accessory-rules.ts`,
  `invoice-work-instructions.ts`, `invoice-work-history.ts`,
  `outbound-shipments.ts`,
  `invoice-product-name-maps.ts`,
  `invoice-product-name-tag-roles.ts`, `invoice-option-maps.ts`,
  `invoice-item-name-rules.ts`.
  화면: `InvoicePrefixRequestPanel/Form`, `InvoiceWorkInstructionPanel/Form`,
  `InvoicePrefixStepPanel`, `InvoiceWorkInstructionStepPanel`,
  `InvoiceOptionMapRulesPanel`, `InvoiceProductNameTransformPanel`,
  `InvoiceItemNameTransformPanel`, `InvoiceWorkPage` 출고반영,
  `InvoiceProductListStepPanel`,
  `InvoiceProductListPrint`, `InvoiceProductListPrintPreviewDialog`,
  `InvoiceItemNameLookupKeyTable`,
  `InvoiceItemNameRuleForm`, `InvoiceItemNameRuleBulkPanel`,
  `InvoiceAccessoryRuleTable`,
  `InvoiceOutputStepPanel`, `InvoiceMallResolutionDialog`.
  내품명 규칙 엑셀 파싱·양식·검토 목록: `src/lib/invoice/item-name-rule-import.ts`.
- 마이그레이션: `20260812060000_create_invoice_prefix_rules.sql`,
  `20260812070000_restructure_invoice_prefix_requests.sql`,
  `20260812080000_invoice_prefix_request_period_to_minutes.sql`,
  `20260812090000_invoice_prefix_item_outgoing_products.sql`,
  `20260812100000_invoice_prefix_request_count_basis.sql`,
  `20260813100000_invoice_links_by_style.sql`,
  `20260813110000_work_instructions_and_gift_prefix_optional.sql`,
  `20260813130000_gift_first_come_allocations.sql`,
  `20260813140000_gift_style_fk_indexes.sql`,
  `20260813150000_gift_shared_total_limit.sql`,
  `20260813160000_work_instruction_period.sql`,
  `20260813170000_work_instruction_outgoing_products.sql`,
  `20260813180000_invoice_option_maps.sql`,
  `20260818120000_invoice_item_name_rules.sql`,
  `20260819153000_invoice_item_name_rule_lookup_key.sql`,
  `20260813190000_invoice_product_name_maps.sql`,
  `20260813200000_invoice_product_name_lookup_key.sql`,
  `20260814035922_invoice_product_name_tag_roles.sql`,
  `20260814041855_invoice_product_name_tag_role_family.sql`,
  `20260824140000_invoice_gift_source_maps.sql`,
  `20260824141000_grant_fnv1a_32_utf8_authenticated.sql`,
  `20260824142000_gift_source_unique_per_recipient.sql`,
  `20260824143000_confirm_gift_source_allocations.sql`,
  `20260828075955_invoice_work_history.sql`,
  `20260904040300_replace_invoice_outbound_shipments.sql`,
  `20260904032113_invoice_work_run_manage.sql`,
  `20260904041000_invoice_work_run_order_keys.sql`.
- 재고 원칙: [`INVENTORY.md`](./INVENTORY.md).

### 수천 건 적재

- 상품 조회(`listStyles`)는 PostgREST 응답 상한에 걸리지 않도록 1000건씩 이어 읽는다.
- 전체 목록을 반환하는 모든 `list*` 저장소 함수는 `.range()` 페이지 루프를 쓴다.
  송장 기준·규칙·사은품 배정 원장·작업 지시·접두어 요청도 같은 패턴을 따른다.
  루프 없는 단건 상한 조회는 1000행에서 조용히 잘리므로 새 목록 함수에 허용하지 않는다.
- 일괄 업로드는 행마다 왕복하지 않는다. 기존 상품을 한 번만 읽고 메모리에서 병합한 뒤
  삽입·저장·삭제를 200건씩 묶어 보낸다. 묶음이 실패하면 그 묶음만 한 건씩 다시 시도해
  문제 행을 골라낸다.

### 데이터 시트는 읽기 전용이다

데이터 시트(`DataSheetPage`)는 값을 보여 주기만 한다. 값 수정은 내보내기 → 엑셀 →
일괄 업로드 한 경로로만 한다. 칸마다 편집·선택 상태를 들던 예전 표는 상품 2,400건
기준으로 방향키 한 번에 약 47ms가 걸려 느렸다.

- 시트는 화면에 보이는 만큼만 읽는다(`listStylesPage`). 개수는 같은 요청의
  `count: 'exact'`로 함께 받아 요청을 한 번으로 끝낸다.
- 그래서 검색·시즌·상태 필터는 브라우저가 아니라 SQL에서 걸러야 한다. 검색은
  `style_no`과 `name` 부분 일치다. `or()` 문법이 쉼표·괄호로 끊기므로 검색어에서
  문법을 깨는 문자를 지운 뒤 넘긴다.
- 내보내기는 화면 밖 행까지 필요하므로 같은 조건으로 전부 읽는 별도 경로
  (`listStylesFiltered`)를 쓴다.
- 열을 늘리거나 이름을 바꾸는 일은 시트가 아니라 항목 관리(`FieldsSettingsPage`)에서
  한다.

## 상품 대표 이미지

상품 표시용 대표 이미지의 최대 변은 640px이며, WebP 파일을 비공개 Supabase Storage
`product-representative-images`에 둔다. `styles.values.productImagePath`에는 경로만
남긴다. 기존 Cloudflare R2 원본과 `styles.values.imageUrl`은 미이관 상품과 기존 소비자에서 사용한다.

- 기존 원본은 회사·브랜드·정확한 품번이 맞는 파일만 이관한다. 이관 도구는 읽기 전용이
  기본이고, 쓰기를 지정한 운영자만 확인된 업로드를 상품에 연결한다.
- 비주얼팀은 컬러별 최종 사진을 내용 해시로 식별되는 파일로 한 번 저장한다. 회사·기획안·
  컬러 UUID와 파일 존재를 확인한 뒤 이미 발급된 품번이나 나중에 발급되는 품번에 연결한다.
  공유 DB를 읽는 사이트가 보관 경로를 처리할 수 있는 버전으로 전환한 뒤
  `VITE_ATELIER_DRAFT_VISUAL_STORAGE=true`로 기획안 최종 사진 쓰기를 켠다.
- 2026-12-04 사용자 승인 후 `20261204075000_product_representative_images.sql`을 공유 DB에
  적용했다. 서버 적용 번호는 `20261204075115`다.
- 2026-12-04 `20261204081100_china_outbound_representative_images.sql`을 공유 DB에 적용했다.
  서버 적용 번호는 `20261204081343`이다. `list_china_outbound_purchase_products` 응답에 기존
  브랜드와 Storage 열람 권한을 통과한 `representativeImagePath`만 추가한다. 인증 조회에서
  1,257개 중 716개의 경로를 확인했고, 새 필드를 제외한 응답과 기존 사진 상세 함수는
  적용 전후 동일했다.
- 같은 Supabase를 사용하는 앱은 `styles.values.productImagePath` 또는 ALL PRODUCT의
  `representativeImagePath`를 인증된 클라이언트의 `createSignedUrl`로 해석한다. 이 값은
  버킷 안의 객체 경로다. Atelier의 상품 표시 화면은 경로가 있으면 미리보기와 크게 보기에
  같은 WebP 서명 URL을 사용한다. 서명 또는 파일 로딩 실패 시 빈 사진을 표시한다. 경로가
  없는 상품의 대표 사진에는 기존 `imageUrl`이나 품번 기반 CDN 규칙을 쓴다. 다른 앱은 기존
  `imageUrl`과 기존 상세 사진 조회 응답을 계속 읽을 수 있다.

- 새 컬럼을 만들지 않는다. 주소는 `styles.values`의 이미지 항목 키에 담는다. 덕분에
  내보내기 양식과 일괄 업로드가 추가 작업 없이 그대로 동작한다.
- `brand_fields.type`에 `select`를 허용한다. 선택지는 `brand_field_options`에서
  브랜드·항목별로 관리한다. `(brand_id, field_id)` 복합 FK, 필드별 정규화 이름
  고유, 정렬, 사용 여부, 이전 이름 별칭을 둔다. 일괄 저장은
  `save_brand_field_options` 트랜잭션 RPC로 하고, 빠진 선택지는 삭제하지 않고
  사용 중지한다. 상품에는 옵션 UUID가 아니라 정규 선택명 문자열을 저장한다.
  사용자 필드는 `styles.values[field.id]`에 쓰고, 예전
  `styles.custom_fields[label]`은 읽기 폴백만 유지한다. 업로드 중 목록 밖 값은
  자동 선택지로 만들지 않고 해당 행을 오류로 표시한다.
- 상품 양식·수정용 내보내기는 ExcelJS로 숨김 `선택목록` 시트와 이름 범위를 만들고
  실제 목록 유효성 검사를 넣는다. 업로드 파서는 기존 SheetJS로 셀 표시값만 읽는다.
- `brand_fields.type`에 `image`를 허용한다. 시스템 이미지 항목은 두 개다.
  - `imageUrl`(표시 이름 `대표이미지`, 공통): 품번 바로 뒤에 둔다.
  - `logisticsImageUrl`(물류이미지)은 이전 자료와 입력 양식 호환에 남겨 둔다. 상품 화면은
    대표사진과 품번을 표시한다. 물류 화면의 자동 사진도 같은 상품 대표사진을 사용한다.
    입고 행에 직접 첨부한 사진은 해당 행에서 우선 표시한다.
  - 항목 관리에서 표시 이름을 바꿀 수 있고 `image` 유형으로 열을 더 만들 수도 있다.
- 아직 이관되지 않은 대표사진의 주소는 품번으로 계산한다. 규칙은
  `src/lib/products/product-image.ts`의 `IMAGE_RULES`에 둔다.
  - `imageUrl` 폴더: `https://cdn2.auchee.com/Prod_Images/Clean`
  - 파일 이름: 대문자 품번 그대로(`M0001`). 소문자는 열리지 않는다.
  - 확장자: `jpg`를 먼저 시도하고 실패하면 `png`를 시도한다. 같은 폴더에 두 형식이
    섞여 있어서 하나로 고정할 수 없다.
  - 규칙이 없는 이미지 항목은 계산하지 않고 직접 넣은 주소만 쓴다.
- 표시용 파일을 연결하지 않은 상품에서는 칸에 직접 넣은 주소가 규칙보다 우선한다.
  규칙에서 벗어난 파일이나 기존 라이브러리
  사진을 재활용할 때 쓴다. `http`로 시작하지 않는 값은 무시한다.
- 기존 R2 라이브러리(`product/`, `image/`)는 카테고리와 영문 상품명으로 경로가 짜여 있어
  품번으로 주소를 만들 수 없다. 대표 이미지는 `Prod_Images/Clean`만 쓴다.
- 파일이 없으면 CDN이 404를 주고 화면은 대체 표시로 넘어간다. 상품마다 값을 넣지 않아도
  깨진 이미지가 보이지 않는다.
- R2 목록은 `r2-worker.masmarulez-upload.workers.dev/list?type=Prod_Images`로 조회할 수
  있고 CORS가 열려 있다. 다만 1000건 초과 시 잘릴 수 있어 화면 표시에는 쓰지 않는다.
  어떤 상품에 사진이 없는지 집계하는 용도로만 검토한다.

## 단일 프로젝트 기간의 백업 방침

staging이 없는 동안에는 되돌릴 수단을 작업 전에 확보한다.

- 스키마 변경, 대량 수정 또는 삭제 전에 현재 데이터를 XLSX로 내려 스냅샷을 남긴다.
  기획안 회사 소유 전환 직전 스냅샷은
  `docs/backups/product-drafts-pre-company-owned-20260908.xlsx`다.
- 스냅샷 파일명에 날짜와 작업 목적을 적고 어떤 작업 직전 상태인지 알 수 있게 한다.
- 되돌릴 수 없는 작업(DROP, TRUNCATE, 조건 없는 UPDATE·DELETE)은 사용자 승인 없이
  실행하지 않는다.
- 파괴적 작업은 트랜잭션 또는 마이그레이션 파일로 남겨 재현과 역방향 절차를 확인한다.

앱 안의 대량 삭제도 같은 방침을 따른다. 데이터 · 일괄 업로드에서 `_작업` 열에 삭제로
표시한 행은 반영 직전에 대상 행이 XLSX 스냅샷으로 내려가고, 사용자가 삭제 건수를 입력해
확인해야 실행된다. 스냅샷은 내보내기와 같은 열 구성이라 그대로 다시 올리면 값이 복구된다.
다만 삭제된 `_id`는 남지 않으므로 복구된 행은 새 UUID를 받는다.

## 소유권과 인수인계

- 회사 이메일, 회사 결제수단 및 회사 비밀번호 관리 체계를 사용한다.
- 개인 이메일이나 개인 GitHub 계정 한 명에게만 소유권을 두지 않는다.
- 최소 두 명의 Organization Owner를 두고 모두 2단계 인증을 사용한다.
- 복구 코드, 도메인, 결제 정보와 관리자 계정의 인수인계 위치를 문서화한다.

## 데이터 경계

- 앱 DB에는 Supabase Organization과 별개로 `companies -> brands` 구조를 둔다.
- 상품, SKU, 출시 기획, 브랜드 필드, 코드 및 감사 이력 등 브랜드 소유 행에는
  `brand_id NOT NULL`을 둔다.
- 기획안(`product_drafts` + `draft_colors` + `draft_options`)만 회사 소유 예외다.
  `company_id NOT NULL`, `brand_id` nullable. 브랜드 미정 기획안도 같은 회사
  직원만 조회·수정한다. 다른 회사 브랜드로는 배정할 수 없다.
- 기본키는 프로젝트를 옮겨도 유지되는 UUID를 사용한다.
- 사용자에게 보이는 번호는 고유 범위를 명시한다.
  - 브랜드별 품번: `UNIQUE (brand_id, style_no)`
  - 회사 공통 기획안 번호: `UNIQUE (company_id, draft_no)`
  - 자사 코드: `UNIQUE (brand_id, code) WHERE kind='own'`
  - 거래처 코드: `UNIQUE (brand_id, usage_target_id, code) WHERE kind='partner'`
    같은 바코드 문자열을 업체마다 따로 둘 수 있다.
- 자식 테이블은 `brand_id`를 함께 두고 `(brand_id, parent_id)` 복합 FK로
  상위·하위 브랜드가 같은지 강제한다.
- 코드 구성품·기획안 옵션처럼 실제 상품을 가리키는 관계는 JSON 배열로 저장하지 않는다.
- 직원, 부서, 공장, 거래처, 창고 등 회사 공통 데이터는 공통 테이블에 두고 브랜드와
  연결 테이블로 관계를 맺는다.
- 감사 이력에는 `company_id`, `brand_id`, 작업자, 시각, 대상, 변경 내용을 남긴다.

## 권한과 보안

- 사용자 권한은 프로필 승인 상태와 회사 업무 역량으로 나눈다.
- 관리자(`is_admin`)와 승인된 직원은 전 브랜드를 조회한다. 수정은 역량이 있는
  직원만 한다. 브랜드 멤버십이 없어도 회사 셸에서 전 브랜드를 본다.
- 접근 신청 승인과 직책·소속 변경은 전역 관리자 또는
  `departments.personnel_scope`가 켜진 부서만 한다.
  `leaders`는 그 부서의 `팀장`·`이사`, `members`는 소속 전원이다.
  처음 값은 회사 `운영지원팀`의 `leaders`다. 부서 설정은 관리자만 바꾼다.
  조직도의 부서·직책·직급 변경은 그보다 좁다. 개발자 계정
  `dev@atelier.local`과 활성 `운영지원팀` 소속만 바꿀 수 있고, 다른 관리자는
  이 칸을 바꾸지 못한다. 직책·직급 목록 자체도 같은 사람만 등록·수정·삭제한다.
  목록은 `personnel_titles`이고, 직원 직책은 `profiles.position`, 직급은
  `profiles.job_grade`다. 입사일은 `profiles.hire_date`이고 없으면 아직 없는
  직원이다. 승인 화면에서 처음 넣고, 이후 수정은 조직도 담당자만 한다.
  조직도 조회 함수는 그 담당자에게만 입사일을 돌려준다. 직원이 쓰는 이름은 지우지 못한다.
  마이그레이션: `20261001160000_org_assignment_editors.sql`,
  `20261001170000_personnel_titles.sql`,
  `20261002120000_simple_access_request.sql`.
  변경 직전 프로필·부서·역량 스냅샷은
  `docs/backups/access-request-pre-20261002.xlsx`다.
  본인은 승인 뒤 직책과 소속을 바꿀 수 없다. 승인 대기·거절 상태에서는
  E&J의 활성 부서만 골라 신청·재신청할 수 있고, 승인 없이 활성화할 수 없다.
  직원 목록 조회는 관리자·`팀장`·`이사`·인사 담당이다.
  다른 팀의 `팀장`·`이사`는 승인 권한 없이 직원별 기획안과 회의 참석자
  조회만 유지한다.
  마이그레이션: `20260930100000_personnel_position_governance.sql`.
- 브랜드 책임자(`brand_members.is_lead`)는 그 브랜드 정보·AI 설정만 고친다.
- 화면에서 숨기는 것은 권한 제어가 아니다. DB 정책으로 직접 접근도 차단한다.
- 새 테이블을 만들면 `authenticated`에 필요한 GRANT를 함께 준다. RLS만으로는 부족하다.
- 품번 발급, 기획안의 상품 승격, 대량 변경 같은 원자적 작업은 DB 함수 또는
  신뢰할 수 있는 서버 작업에서 트랜잭션으로 처리한다.
- `service_role` 키와 개인 액세스 토큰을 브라우저 코드, 저장소 또는 문서에 넣지 않는다.
- MCP는 `Atelier`에 연결한다. 조회를 우선하고, 스키마 변경·삭제·대량 수정은
  명시적 승인과 백업 없이 실행하지 않는다.

## 대표이사의 제작 화면 검수

- 활성 `대표이사`는 개발자와 같은 회사 현황 조회와 전체 메뉴 진입을 쓴다.
  표시만 바꾸던 화면 테스트 막대는 「직원 계정 전환」으로 대체했다.
- `company.review` 조회는 `is_admin`, 업무 역량, 승인자 지정, 로그인 세션을 바꾸지 않는다.
  실제 저장·승인은 기존 DB 권한으로 검사한다. 운영지원 기본 화면은 대표이사에게 조회 화면을 표시한다.
- `app.company_review_company_id()`는 보호된 실제 프로필의 활성 상태·대표이사 직책을
  확인하고 본인 회사 UUID만 반환한다. 같은 회사의 직원 정보·역량·브랜드 담당 정보,
  출근시간 설정·전체 연차/야근 신청과 입사일을 조회할 수 있다. 다른 회사로 넓히지 않는다.
- 수정 정책과 업무 승인 함수는 그대로 유지한다. 비활성 대표이사·일반 직원·익명에게
  검수용 조회를 부여하지 않는다. 일반 이사에게는 화면 테스트를 추가하지 않는다.
- 마이그레이션: `20261008083932_company_review_access.sql`,
  `20261008084356_company_review_member_details.sql`. Supabase CLI가 설치되어 있지 않아
  MCP 적용 뒤 DB가 발급한 실제 migration version으로 로컬 파일을 맞췄다.
- 변경 전 정책·조직도 RPC 스냅샷은 `docs/backups/company-review-*-pre.json`이다.
  `supabase/tests/company-review-access.sql`은 회사 격리·조회·저장/승인 차단과
  비활성/익명 차단을 실제 DB에서 검증하고 모든 테스트 변경을 롤백한다.

## 직원 계정 전환

- 전사 범위로 지정된 개발자·윤설빈·김준영은 같은 회사 재직 직원으로 실제 로그인 세션을 연다.
  윤설빈 지정은 기존 `20261022100529_developer_account_delegate.sql`에 포함되어 있다.
  허용 명단 `impersonation_operators`에 `target_scope`가 필요하다. 중국팀 범위를 지정받은 운영자는
  같은 회사의 `preview.use`를 보유할 때 활성 중국팀과 연결 파트의 재직 일반 직원만 전환한다.
  목록과 직접 전환에 같은 서버 범위를 적용한다. 선택기 표시는 기존 `preview.use`를 쓰며, 로그인
  프로필은 레거시 권한 모드에서도 본인에게 지정된 회사 범위의 해당 권한을 반영한다.
  함수가 403을 주면 막대는 숨는다. 일반 직원과 익명 사용자는 호출할 수 없다.
- `impersonation_events`에 운영자, 대상 직원, 시작·종료 시각, User-Agent를 남긴다.
  두 테이블 모두 RLS를 켜고 `anon`·`authenticated` 권한은 없다. Edge Function의 service role만
  읽고 기록한다. 감사 행은 삭제하지 않는다.
- Edge Function은 `impersonate-employee`다. `list`는 `app.impersonation_subject`로
  같은 회사의 재직 직원 이름·부서·직책만 돌려준다. 이메일은 함수 안에서만 쓰고 브라우저에는 주지 않는다.
  service role은 `profiles`를 직접 읽지 않는다.
  `start`는 대상의 기존 Auth 사용자를 확인한 뒤 `generateLink({ type: 'magiclink' })`로
  `hashed_token`만 돌려준다. 메일은 보내지 않는다. 브라우저는 `verifyOtp`로 그 직원 세션을 연다.
  `stop`은 그 전환으로 만든 세션만 `local` 범위로 폐기하고 `ended_at`을 기록한다.
  직원이 자기 컴퓨터에서 연 세션은 유지한다.
- 전환 뒤 조회, RLS, 채팅, 알림, 저장, 승인, 읽음, 출퇴근은 그 직원의 `auth.uid()`로 실행된다.
  같은 브라우저의 다른 Atelier 탭도 그 세션을 쓴다. 운영자 토큰은
  `localStorage['atelier:impersonation']`에만 둔다. 복원에 실패하면 보관값을 지우고 로그인 화면으로 돌아간다.
- 역할, 신청 관계, 회의 관계를 고르던 표시 전용 화면 테스트는 제거했다.
- 마이그레이션: `20261022090659_employee_impersonation.sql`,
  `20261022090831_employee_impersonation_privileges.sql`,
  `20261022092429_impersonation_subject.sql`,
  `20261022092617_impersonation_subject_definer.sql`.
- `npm run verify:impersonation`은 실제 전환 UI·AuthProvider와 서버 처리의 성공/실패·복귀·재전환·
  다른 탭 세션 공유·로그아웃·일반 직원 차단을 외부 연결 없이 확인한다.
- 2026-10-26 검증에서 service role 강제 헤더가 직원 JWT를 덮어 세션 폐기를 건너뛰던 문제를
  수정했다. 기존 JWT 검증을 유지한 함수 v4를 별도 승인 후 배포했다. 실제 개발자 → 윤설빈
  전환·직원 세션 폐기/갱신 차단·원래 세션 유지와 두 계정의 프로필/승인 상태 불변을 확인했다.
  테이블·정책·허용 명단은 변경하지 않았으며 위 네 마이그레이션은 이미 적용된 이력을 저장한 것이다.
- 2026-12-04 승인 후 `20261204082100_scoped_employee_impersonation.sql`을 공유 DB에 적용했다.
  서버 적용 번호는 `20261204082300`이다. 김영인 부대표에게 중국팀 범위와 `preview.use`를
  지정했다. 서버에서 중국팀 7명 허용, 다른 재직 계정 44명 차단과 기존 전사 운영자 3명의
  동일 대상 범위를 확인했다. 실제 직원 로그인 세션을 생성하지 않았고 전환 이력 건수는 같았다.

## 회사 중심 전환 후 브랜드 경계 감사

- 업무 테이블은 `brand_id NOT NULL`을 유지한다. 예외는 기획안뿐이며, 브랜드 미정
  작업 요청 시안과 같이 상품·코드·물류 행은 만들지 않는다.
- React Query 키는 브랜드 데이터를 `brand.id`와 함께 둔다. 예외였던
  `outbound-partner-links`도 `brandId`를 앞에 붙였다. 대상 UUID만으로도 실무
  혼입 위험은 낮다.
- 디자인 파일 매니저 R2 루트는 현재 ATELIER 별칭 `masmarulez`다.
  `brandStorageRoot(slug)`로 표시하고, 기존 파일은 `type/...` 경로를 유지한다.
  이 공유 저장소에서는 Worker가 조회할 수 있는 이름(한글 완성형·영문·숫자·밑줄·하이픈)으로
  최상위 폴더를 추가한다. `logs`·`static`·`masmarulez`는 예약 이름이다.
  파일 목록에는 요청한 폴더의 항목만 표시한다.
  Worker가 `GET /list?type=&prefix=` 를 아직 지키지 않으므로 비-ATELIER 브랜드
  파일 작업은 열지 않는다. 전체 버킷 쓰기로 우회하지 않는다.
- 파일 매니저 `localStorage` 키(`masmarulezGridSort` 등)는 브라우저 UI 설정이다.
- 화면은 전 브랜드를 한 목록에서 보여 준다. DB의 `brand_id NOT NULL`·고유
  제약·RLS는 그대로다. 기존 행 쓰기는 행의 `brand_id`, 신규 생성·업로드·설정은
  `brand` 대상으로 브랜드를 하나 고른 뒤에만 마운트한다.
- 전환 검증:
  - RLS: 승인 직원 전 브랜드 조회, 역량 없는 직원 쓰기 거부, 다른 `brand_id`
    혼입 거부, 브랜드 미정 업무에서 상품 생성 거부.
  - UI: 활성 직원은 E&J 홈 진입, 회사 사이드바 하나, 운영 목록 기본 전 브랜드,
    브랜드 필터 복원, 교차 브랜드 행 수정, 신규 작업 브랜드 선택, 작업 중
    브랜드 고정, `/b/:slug/*` 호환 리다이렉트. 탭 ID는 브랜드 slug를 넣지
    않고 회사 경로만 쓴다.

## Storage와 마이그레이션

- 파일 경로는 `brands/{brand_id}/drafts/...`, `brands/{brand_id}/products/...`처럼
  브랜드 경계를 드러낸다.
- 스키마, 함수, RLS 및 seed 변경은 재현 가능한 마이그레이션 파일로 버전 관리한다.
- 지금은 단일 `Atelier` 프로젝트다. 마이그레이션 검증은 이 DB에서 하고,
  파괴적 작업 전에는 위 백업 방침의 스냅샷으로 대체한다.
- 정기 백업과 복구 절차를 마련하고, 데이터 건수·관계·파일을 검증하는 체크리스트를 둔다.
- 사내 채팅 파일만 `companies/{company_id}/chat/{room_id}/{attachment_id}/` 다.
  브랜드 폴더를 쓰지 않는다. 자세한 한도와 권한은 「사내 채팅」에 둔다.

## 회의 저장과 공유

- 2026-11-26 사용자 승인 후 `20261126113556_auto_complete_one_off_meetings.sql`을 공유 Atelier DB에 적용했다. 서버 적용 이력은 `20261126115231`이다. DB 예약 작업이 매분 미삭제·공개·진행 중 `one_off` 회의를 확인하고, 확정된 유효 회차의 종료 시각(`starts_at + duration_minutes`)에서 24시간이 지났으면 기존 `done` 상태로 옮긴다. 준비 중·일정 미정·미확정 회차가 있거나 유효 회차가 없으면 보류한다. 프로젝트·루틴·미팅·면접은 제외한다.
- 기존에 쌓인 대상도 첫 예약 실행부터 처리한다. 회사별 기존 예약 잠금을 사용하며 수정 중인 회사는 다음 실행에 재검사한다. 상태·revision·수정 시각만 바꾸고 회의록·결과·초대 응답·읽음·자료를 보존한다. 함수는 invoker이며 익명·직원 직접 실행을 막는다. My home은 기존 목록의 15초 재조회로 완료 분류를 반영한다. 검증은 `npm run verify:meetings-db`에 포함한다. 적용 전 대상 건수와 원본을 보관하고, 예약 작업을 중지하면 향후 자동 처리가 멈춘다. 이미 완료된 건은 백업·revision을 대조해 별도로 복구한다.
- 적용 전 회의 73건을 백업했고, 한국시간 20:53 첫 예약 실행 성공 후 대상 16건의 완료·revision 증가와 나머지 회의 보존을 확인했다. 회차·멤버·초대·자료·호스트/회차 알림·공개 결과, 기존 함수 본문·실행 권한과 RLS 정책 해시가 일치했다. 설치한 함수 본문은 준비안과 같고 익명·직원 실행은 차단됐다. 새 보안 진단 항목은 없다. 적용 전 상태와 검증 결과는 Git 제외 대상인 `docs/backups/meeting-auto-completion-20261126-pre-apply.json`, `docs/backups/meeting-auto-completion-20261126-verification.json`에 보관했다. 이번 적용은 공유 DB에 한정한다.
- `20261021064611_company_meetings.sql` 적용. `meeting_rooms`, `meeting_series`,
  `meeting_members`, `meeting_rounds`, `meeting_files`만 추가했다. 기존 사용자·로그인·승인자·
  권한 함수와 정책은 변경하지 않았다. 회사 공통 데이터이므로 `company_id`로 격리한다.
- `20261021073414_meeting_invitations.sql` 적용. 기존 회의는 공개·확정 상태를 유지한다.
  새 회의는 `phase=preparing`으로 생성해 호스트·생성자만 읽는다. 호스트는 생성 시 변경 가능하다.
  호스트가 회차 일정을 확정하면 `published`로 전환하고 멤버에게 앱 알림을 보낸다.
  공개 회의의 다음 회차도 확정 전에는 호스트만 본다. 멤버가 회의록을 저장해도 숨긴 회차는 보존한다.
- 확정된 회의 목록은 같은 회사의 재직 직원이 호스트·멤버가 아니어도 본다. 제목·호스트·멤버·확정된
  회차 일정은 목록에 포함하고, 회의 내용·결과·자료는 호스트와 멤버(준비 중에는 호스트·생성자)만 받는다.
  상세 화면은 그 사람들만 연다. 테이블 직접 조회와 파일 받기는 기존 `app.meeting_can_read`를 유지한다.
  마이그레이션: `20261027062445_meeting_public_list.sql`.
  기존 화면과 동일하게 운영자는 `app.is_admin()`이며 미적용된 새 지정 권한을 활성화하지 않는다.
  회의 삭제는 주최자/운영자, 예약 취소는 주최자, 개별 파일 삭제는 업로더만 가능하다.
- 일정·구성 변경과 확정은 호스트만 가능하다. `meeting_invitations`는 회차·멤버별 참석 가능/불가를
  보관하며 일정/회의실/회의 시간/멤버가 바뀌면 응답·읽음을 초기화하고 `schedule_version`을 올린다.
  이전 버전 응답은 거절한다. `list_my_meeting_invitations()`로 본인 참석 요청만 받는다.
  1:1은 기존 `open_direct_chat`, 전체 대화는 `open_meeting_group`으로 연결한다.
  `meeting_chat_rooms`가 회의별 방을 재사용하고 호스트와 전체 멤버를 맞춘다. 기존 채팅 권한은 바꾸지 않는다.
- 회의실 달력은 비참석자에게 예약 시간만 공개하고 제목·참석자·회의록은 제외한다.
  `list_meeting_directory()`도 같은 회사의 재직자 이름·부서·직책만 돌려준다.
- 멤버 선택용 `list_meeting_member_participation()`은 같은 회사 활성 직원에게 직원 UUID와
  회의 제목 배열만 반환한다. `published`·`in_progress`·미삭제 회의 중 미삭제 확정 회차가
  있는 회의만 포함한다. 호스트와 멤버 중복은 회의당 한 번 집계하며, 본문·자료·채팅 RLS는 유지한다.
  생성 창을 열었을 때 조회하고 조회 실패는 0건으로 표시하지 않는다. 기존 회사 회의 목록과 분리한다.
  검증: `npm run verify:meeting-participation`. 신규 조회 추가 전에는 본문을 내보내지 않고
  함수 존재 여부·회의 테이블 건수·기존 함수/정책 해시만 로컬 XLSX에 기록한다.
  2026-10-26 사용자 승인 후 `20261026054454_meeting_member_participation_titles.sql`을 적용했다.
  실제 비참석자 조회에서 제목 요약은 반환되고 본문·회차는 0행임을 확인했다. 기존 함수/정책
  해시와 회의·멤버·회차 건수는 동일하다. 테이블·기존 데이터·기존 권한은 변경하지 않았다.
- 저장 API는 회차·참석자를 원자적으로 저장하며 revision으로 동시 수정 덮어쓰기를 막는다.
  회사별 예약 잠금으로 같은 회의실의 중복 시간 예약을 차단한다. 한국 시간으로 저장·표시한다.
  `meeting_booking_limits` 추가 제약으로 평일 09~19시·30분 단위를 테이블에서도 검사한다.
- 비공개 `company-meetings` 버킷, 파일당 50MB. 경로는
  `companies/{company_id}/meetings/{series_id}/{round_id}/{file_id}/original`이다.
  한글 원본 이름은 DB에 보관하고, 업로드 완료·실제 용량을 검증한 파일만 공유한다.
  받기는 로그인 권한을 매번 검사한다. 삭제 메타데이터를 먼저 숨긴 뒤 Storage API로 정리한다.
  정리에 실패하면 오류를 표시하고 다음 실제 회의 탭 진입 때 재시도한다. DB 행은 삭제 표식을 남긴다.
  `20261021065519_meeting_file_cleanup.sql`은 Storage 삭제에 필요한 SELECT를 기존 읽기 권한자 중
  정리 가능한 사람에게만 허용한다. 객체가 실제로 사라진 뒤에만 정리 완료를 기록한다.
- 활성 회의 탭은 15초마다 공유 데이터를 갱신한다. 화면 테스트는 별도 메모리에서만 변경한다.
  검증: `npm run verify:meetings-db`, `npm run verify:meetings-browser`.
  `scripts/verify-meetings-live.mjs`는 명시적으로 실행하는 실제 API 점검이며 생성한 검증 UUID만 정리한다.

### 회의 성격 실제 저장 전환 (2026-10-27)

- `20261027105829_meeting_kinds.sql` 적용. `meeting_series.kind` 하나를 추가하고 기존 회의는 `project`로 읽는다. 기존 행의 일정·revision·응답·자료·채팅 및 사용자 상태는 변경하지 않았다.
- `meeting`은 한 회차의 일정·진행 기록만 저장하며 참석 요청·응답·자료 업로드를 생략한다. `one_off`·`interview`는 한 회차와 참석 응답을, `project`·`routine`은 여러 회차를 유지한다. 생성한 성격은 변경하지 못하며, 구 버전 요청에서 성격이 누락돼도 기존 값을 보존한다.
- 기존 UI 미리보기 전환을 제거하고 실제 저장에 연결했다. 권한 화면 테스트의 메모리 모드는 유지한다. DB 준비 확인 실패 시 성격이 무시된 채 저장되지 않도록 저장을 차단한다.
- 검증: `npm run verify:meetings-db`, `npm run verify:meetings-browser`, `node scripts/verify-meeting-ui-preview-browser.mjs`, Node 22 빌드. 공유 DB에서도 authenticated 역할로 다섯 성격 저장·확정·응답·비호스트 거부를 검증한 뒤 전체 롤백했다. 기존 사용자 33명·회의 17건·자료 4건의 건수·해시가 적용 및 검증 전후 동일했다. 사이트 배포는 포함하지 않는다.

## 사내 채팅

채팅은 E&J 회사 소유다. `chat_rooms`, `chat_messages`, `chat_attachments`에는
`brand_id`가 없다. 상품·코드·물류의 브랜드 경계는 바꾸지 않는다.

- 볼 수 있는 사람은 그 방 멤버뿐이다. 관리자도 멤버가 아닌 방은 보지 못한다.
  새로 들어온 멤버는 이전 대화와 파일을 본다. 나가거나 승인이 해제되면 바로
  못 본다.
- 답장은 `chat_messages.reply_to_message_id`로 같은 방의 메시지만 참조한다.
  `chat_message_reactions`는 메시지당 사용자별 반응 하나를 저장하며, 방 멤버만
  읽을 수 있고 본인 반응만 추가·변경·취소할 수 있다. 삭제된 메시지에는 새 반응을
  달 수 없다.
- 동료 명단은 `list_chat_directory()`만 쓴다. 이름, 부서, 직책만 반환하고
  이메일과 승인 상태는 주지 않는다. `profiles` 조회 정책(`can_view_members`)은
  그대로다.
- 파일 버킷은 비공개 `company-chat`이다. 경로는
  `companies/{company_id}/chat/{room_id}/{attachment_id}/original.{ext}`와
  `thumb.jpg`다. 한글 파일 이름은 DB `file_name`에 둔다. 받을 때는 1시간짜리
  주소로 파일을 읽은 뒤, 브라우저가 그 이름으로 저장하게 한다. 저장소가
  붙이는 이름 정보는 한글을 깨뜨리므로 쓰지 않는다. 누가 받았는지는
  `chat_attachment_downloads`에 남긴다.
- 파일당 한도는 지금 50MB다. Free 플랜의 버킷 `file_size_limit`(52428800)와
  `src/lib/chat/file-rules.ts`의 `CHAT_FILE_MAX_BYTES`를 함께 쓴다. 유료 전환
  때는 이 두 곳을 100MB(104857600)로 같이 올린다. 화면의 사용량 분모 1GB는
  Free 용량이고, 유료 전환 후 표시는 100GB로 바꾼다.
- 실행 파일은 화면과 `begin_chat_attachment`에서 같이 막는다. 매크로 문서는
  허용하고 `has_macro`로 표시한다.
- 일반 삭제는 30일 휴지통이다. 보낸 사람 또는 그 방에 있는 팀장·이사가
  되돌릴 수 있다. 「고객 정보 포함」 삭제는 `purge_reason = pii`로 바로
  지우고, 그 전에 받은 사람 목록을 보여 준다.
- 보관은 무기한이다. 매일 한국시간 04:00(UTC 19:00)에 `pg_cron`이 `pg_net`으로
  Edge Function `chat-files-cleanup`을 호출한다. 입력값은 없고, 30일이 지난
  휴지통, 24시간이 지난 미완료 업로드, 지우다 남은 파일만 지운다.

## 브랜드를 독립 프로젝트로 분리할 때

Supabase에는 한 프로젝트에서 특정 브랜드만 버튼으로 떼는 기능이 없다. 다음 순서로
새 프로젝트에 이전한다.

1. 인수 회사 소유의 Organization과 Project를 만든다.
2. 같은 마이그레이션으로 스키마, 함수와 RLS를 배포한다.
3. 대상 `brand_id` 행과 참조하는 공통 데이터만 UUID를 유지해 복사한다.
4. 해당 Storage 파일을 복사한다.
5. Auth 사용자를 새 프로젝트에 초대하고 기존 프로필·역할과 매핑한다.
6. 행 개수, FK, 품번, 바코드, 권한, 감사 이력과 파일을 검증한다.
7. 짧은 쓰기 중단 후 연결을 전환하고 기존 데이터는 합의한 기간 동안 읽기 전용 보관한다.

## 변경 원칙

### 지정 권한 저장 연결과 전체 전환 대기 (2026-10-21)

`20261021055942_permission_assignment_storage.sql`은 운영 적용했다. 담당자 저장·조회·해제·이력용
테이블과 API만 추가했고 기존 사용자 9명·승인자 4건·업무 역량·브랜드 연결, 기존 함수·RLS·
프로필 트리거는 변경하지 않았다. `permission_directory.activation='pending'`이므로 새 지정은
저장되지만 업무 권한 판정에 적용되지는 않는다. 기존 관리자가 중앙 설정에서 저장할 수 있다.
전체 전환 SQL은 자동 적용되지 않도록 `supabase/pending/assigned_permissions_cutover.sql`에
분리했다. 이미 저장소가 있으므로 이 참고안을 그대로 적용하지 말고 후속 변경만 새로 작성한다.

전환 스위치는 `VITE_ASSIGNED_PERMISSIONS_ENABLED`이며 기본값은 false다. DB·Edge 전환을
승인하고 검증하기 전에는 켜지 않는다. 전환 전에는 기존 프로필·역량·담당 내역을 사용하며
신규 권한 RPC를 로그인이나 조직 명부의 필수 조건으로 호출하지 않는다. 기존 담당자 지정
화면도 유지한다. 전환 후 RPC가 실패하면 명시적으로 오류를 보여 주며 기존 권한으로
조용히 되돌리지 않는다.

로그인 게이트는 조회 오류와 신규 계정 부재를 구분한다. 오류가 나면 재조회 화면을
보여 주고 접근 신청을 열지 않는다. active 계정은 신청일이 없더라도 재가입으로 보내지
않는다. 재신청 저장은 사전 상태 확인과 UPDATE의 pending/rejected 조건을 함께 써서
기존 승인 계정을 pending으로 되돌리지 못하게 한다. 실제 AuthProvider·프로필 로더·
AuthGate를 기존 DB 형태에 연결한 `verify:auth-recovery-browser`로 이 경로를 검증한다.

`supabase/pending/assigned_permissions_cutover.sql`과 `src/lib/company/permissions.ts`가
전체 전환 참고안이다. 아래 내용은 후속 전환과 새 앱을 함께 적용한 이후의 기준이며,
앞부분에 남은 직책·직급·이메일 예외는 이전 모델의 기록이다. 현재 운영 DB에는 새
마이그레이션을 적용하지 않았고 `styled-image` Edge Function도 배포하지 않았다.

- 설정의 `/settings/permissions`에서 기능별 담당자, 직원별 지정 내역, 근태·야근
  승인자를 관리한다. 일반 권한은 `permission_grants`, 승인자·대체 승인자는 원래의
  `department_request_approvers`를 그대로 쓴다. 승인자 원본 행을 복사·삭제하지 않는다.
- 권한은 직원·행동·회사/부서/브랜드/업체/대화방 범위로 지정한다. 직책·직급·부서 이름·
  개발자 이메일·`profiles.is_admin`에서 실시간 권한을 만들지 않는다. 조회, 작성,
  삭제, 승인자 지정, 출근시간 설정, 채팅 운영, 시스템 운영은 독립된 행동이다.
- 기존 예외와 역량·브랜드 책임·업체 담당 내역은 최초 한 번 개인별 지정으로 이관한다.
  이후 기존 열을 바꿔도 권한은 늘어나지 않는다. 가입 승인은 기본 이용만 추가하고,
  기존 역량·브랜드 연결을 삭제 후 재생성하지 않는다. 업무 편집은 별도로 지정한다.
- 전체 권한 관리자는 `permissions.manage`, 승인자 설정 관리자는 `approvers.manage`가
  필요하다. `partner.manage` 담당자는 같은 중앙 화면에서 지정받은 브랜드의 업체별
  `partner.edit`만 관리한다. 다른 기능이나 회사 전체 권한을 부여할 수 없다.
- 저장 전 사람·행동·범위를 확인한다. 서버는 재직·같은 회사·범위를 다시 검사한다.
  회사별 잠금과 revision으로 동시 수정을 차단하고, 선택한 지정 한 건만 추가/해제한다.
  본인 권한 변경과 마지막 활성 권한 관리자의 해제·계정 정지를 막는다.
- `permission_grant_events`에 변경자·대상·시각·지정/해제를 남긴다. 인증 사용자는
  권한 테이블에 직접 쓸 수 없다. RPC는 공개 invoker와 비공개 definer로 나누고,
  인증·회사·기능 검사를 수행한다. 서버 회수는 즉시 적용된다. 다른 사람이 열어둔
  화면의 표시 권한은 새로고침/프로필 재조회 때 갱신된다.
- 공지는 원래 대상과 새 대상의 수정 권한을 함께 검사하고 삭제 권한을 별도로 검사한다.
  출근시간은 지정 부서만 저장하며 기존 월 범위·개인 예외 우선 규칙을 유지한다.
  신청자 본인 승인 금지와 기존 승인 단계·검수 기준은 바꾸지 않는다.
- 이전에 Cursor가 적용한 부서 공지 이력은 실제 DB 버전인
  `20261021030030`, `20261021030139` 파일명으로 복원했다. 신규 권한 SQL보다 뒤에서
  과거 공지 정책을 덮어쓰지 않도록 한다. 이 두 파일은 새로 적용할 대상이 아니다.

검증은 Node 22에서 `verify:assigned-permissions`(임시 PostgreSQL/PGlite,
운영 연결 없음), `verify:page-preview-browser`, `verify:usage-headers-browser`,
기존 신청·근태·공지·탭·화면 테스트와 빌드를 사용한다. 브라우저 검증은 실제 컴포넌트를
로컬 가짜 데이터에 연결하며 외부 요청을 차단한다. 운영 데이터 변경 전 스냅샷은
`docs/backups/assigned-permissions-pre-20261021.xlsx`에 로컬로만 보관한다.

권한 DB·Edge 전환은 별도 승인 후에만 진행한다. 미적용 상태에서는 기존 로그인·승인 상태와
승인자 지정을 유지한다. `main` 병합·운영 배포·DB 적용은 사용자가 결정한다.

브랜드 경계, 식별자 고유 범위, 권한 모델 또는 프로젝트 분리 기준을 바꾸는 작업은
구현 전에 영향 범위와 이전 계획을 제시하고 사용자 승인을 받는다.

### 중요 개인 To-do 일정 연결 (2026-10-27 운영 DB 적용)

- 추가 SQL: `20261027123725_personal_schedule_todo_availability.sql`. 2026-10-27 사용자 승인 후 Atelier 운영 DB에 추가 적용했다.
- `personal_schedule_todos`는 UUID 원본과 회사·소유자를 보관한다. RLS는 활성 본인만 읽기·쓰기하도록 제한한다.
  기존 브라우저 To-do는 원본 키를 `client_id`로 보존해 최초 조회 시 중복을 무시하고 이전한다. 원본 localStorage는 지우지 않는다.
  DB 기록을 브라우저의 오래된 값으로 덮어쓰지 않으며, 삭제 표식은 이전을 다시 해도 유지한다.
- 날짜·선택 시작/종료 시각·중요·완료를 저장한다. 중요 작업에는 같은 날의 유효한 시작/종료 시각이 필수다.
- 새 `list_meeting_availability_with_todos`는 기존 `app.meeting_availability`를 호출해 활성 회사·호스트/생성자·조회 대상·회차 검사를 그대로 재사용한다.
  미완료·미삭제 중요 To-do의 시간만 `kind='personal'`로 덧붙이며 제목과 내용은 반환하지 않는다.
  구버전 운영 화면을 위해 기존 조회 함수·반환값·실행 권한은 바꾸지 않는다. 기존 근태·연차·회의 행과 기존 RLS도 유지한다.
- 회의 조율에서는 기존 휴가와 동일한 충돌 확인 절차를 사용한다. 완료·삭제·중요 해제 시 시간 점유에서 제외한다.
- 검증: 개인 To-do 단위 검증, `scripts/verify-meetings-db.mjs`의 인메모리 PGlite 검증,
  `scripts/verify-schedule-todos-browser.mjs`의 외부 API 없는 화면 검증을 통과했다. 운영 DB에서는 본인 저장·조회·완료, 다른 사용자 접근 차단과 회의 시간 점유를 트랜잭션 롤백 방식으로 검증했다.
  기존 프로필 33개와 기존 RLS 정책·회의 조회 함수/실행 권한의 적용 전후 해시가 같고, 임시 검증 기록은 0개다. 신규 To-do 관련 보안 진단 항목은 없다.

## 출퇴근 시간 제외자 명단 (2026-10-28)

- 사용자 승인 후 `20261028045843_attendance_exemptions.sql`을 공유 DB에 추가 적용했다. `attendance_exemptions`와 본인/회사 조회·지정 RPC만 추가했으며 기존 출퇴근 저장 함수·프로필·근태 원본은 수정하지 않았다.
- 운영지원 → 근태 → 야근 관리 옆 `출퇴근 시간 제외자`에서 기존 직원 배치 관리 권한으로 지정·해제한다. 직책 자동 제외 대신 명단을 기준으로 판단하고, 최초 명단에는 확인된 김준영·김은경 두 계정만 승계했다.
- 로컬 화면은 지정된 직원을 출퇴근 진입 확인·지각·결근·퇴근 미처리 관리에서 제외한다. 기존 기록은 보존하고, 해제 시 원래 기록으로 다시 계산한다. 다른 기기의 지정 변경은 활성 화면에서 30초 이내 재조회한다.
- 서버 RPC 미배포 상태의 구버전 환경에서만 확인된 기존 두 계정으로 호환 처리한다. 통신·인증·권한 오류는 호환 처리하지 않고 재시도 안내를 표시한다.
- `scripts/verify-attendance-exemptions.mjs`, `scripts/verify-attendance-exemptions-browser.mjs`, 근태·진단 검증과 Node 22 빌드를 통과했다. 실제 DB에서도 지정·중복·본인 조회·일반 직원 차단·해제를 트랜잭션 롤백으로 확인했다.
- 적용 전후 사용자 33개·출퇴근 47개 원본 해시가 동일하며 명단은 기존 두 계정만 남았다. 신규 명단/함수 관련 보안 진단은 없다. 로컬 코드의 test/main 배포는 별도다.

## 야근·출퇴근 정정 본인 승인 (2026-10-28)

- 사용자 승인으로 `20261028071856_attendance_self_approval.sql`의 신청 검증 함수·승인 목록 조회 함수와 취소 정책을 적용했다. 신청 원본·처리 이력·사용자·승인자 지정 행은 갱신하지 않았다.
- 지정 승인자·대체 승인자는 해당 신청 부서의 본인 야근·정정을 승인할 수 있다. 처리자 UUID·이름·시각은 서버가 기록하며, 기존 열을 사용해 본인 승인을 표시한다. 공가는 서류 확인과 본인 처리 금지를 유지한다.
- 실제 서버에서 본인 승인·조회·감사값 위조/중복 차단을 트랜잭션 롤백으로 확인했고, 기존 사용자·출퇴근·신청·승인자 지정 해시는 적용 전과 같다.
- 외근 즉시 등록은 기존 `leave_create` 입력 정책의 상태 제한에 막힌 것을 실제 검증에서 발견했다. 당시 추가 SQL `20261028072226_attendance_offsite_insert_policy.sql`은 미적용이었으며, 2026-10-29 사용자 요청에 따라 `leave_balance_auto_deduction`에서 동일 범위의 외근 상태 보완을 적용했다.
- 실제 입력 정책을 포함한 로컬 DB 검증에서 추가 SQL을 함께 적용한 등록·취소와 권한 차단을 통과했다. 호환 복구 마이그레이션은 자동 승인 검토에서 거절되어 적용되지 않았다. 사이트 코드의 test/main 배포는 하지 않았다.


### 2026-10-28 일반 연차 사용 안내

- `leave_usage_notice_delivery`, `activate_leave_usage_notices`를 Atelier 공유 DB에 추가 적용했다. 기존 직원·명부·잔여 값과 기존 정책/테이블 권한은 수정하지 않았다. 적용 전후 데이터/권한 지문은 `docs/backups/leave-usage-notices-before-20261028.json` 및 검증 기록에 보관한다.
- `public.leave_usage_notices`: 발송 원문·수신자·입사일·사용기한·발송 당시 잔여·예정일·실제 발송/읽음/열람/확인 서버 시각. 직원은 본인 기록만 SELECT 가능하며 직접 INSERT/UPDATE/DELETE는 불가하다. 관리 조회는 기존 `app.can_edit_org_assignment()` 권한으로만 허용한다.
- 사용기한은 다음 입사 기념일 전날. 해당 기한의 3개월/1개월/14일 전을 안내일로 삼는다. 2월 29일 기념일은 해당 연도 2월 말일로 계산한다. 지난 안내일은 최신 단계 한 건만 따라잡고 회사·직원·사용기한·단계 고유 제약으로 중복을 막는다.
- 원본은 `employee_roster.remaining_annual_leave` 수기 등록값이다. 입사일/잔여 미등록, 0 이하, 퇴사일 등록, 입사 전 직원은 발송 제외한다. 잔여 차감이나 초기화는 하지 않는다. 기존 등록값은 현재 사용연도에 연결하고, 새 사용연도/입사일 변경 후에는 잔여를 다시 확인·저장해야 한다. 전용 AFTER 트리거는 이 연결 기록만 갱신한다.
- `app.leave_notice_settings`로 Atelier 회사만 활성화했다. 기존 pg_cron에 `atelier-leave-usage-notices`, UTC `0 0 * * *`(한국 09:00)을 등록했다. 컴퓨터/브라우저가 꺼져도 발송 기록을 생성하고 직원은 사이트 접속 시 확인한다. 외부 이메일/SMS는 보내지 않는다.
- 읽음과 안내문 열람, 체크 후 본인 확인은 분리한다. 확인 RPC는 본인 활성 계정·유효한 auth.sessions 세션만 허용하며 열린 직원 계정 전환 감사 기록이 있으면 대리 확인을 차단한다. 관리자 안내문 미리보기는 직원 상태를 변경하지 않는다. 최초 시각과 원문은 재확인해도 유지한다.
- 일반 사용 안내 및 수신 확인 기능이며 법정 사용촉진 완료나 수당 포기 동의로 처리하지 않는다. 로컬 샘플 저장 내용은 삭제하지 않았으며 실제 알림에 섞지 않는다. 화면 코드는 공유 로컬 `261028`에서 검수하며 main 배포와 구분한다.
- 동시 읽음/열람 요청의 트랜잭션 시작 순서가 뒤바뀌어도 최초 기록 시각이 역전되지 않도록 `harden_leave_notice_receipts`를 추가 적용했다. 격리 DB에서 해당 순서 역전 사례와 재확인 원문/최초 시각 보존을 검증했다.
- 적용 직후: 재직 33명, 양수 잔여·입사일 등록 22명, 입력 보완 필요 10명(입사일 미등록 6명 포함), 음수 잔여 1명. 현재 발송 대상 0명, 현재 값 기준 첫 안내 예정 2026-11-28. 원본 데이터·기존 테이블 ACL·기존 RLS 지문이 전후 일치했다.
- 검증: Node 22 build, 전체 lint(기존 경고), 신규 파일 lint(경고 없음), diagnostics, structure-map 9건, 격리 PostgreSQL 연차 알림 DB 검증 통과. 실 DB 관리 조회/본인 알림 조회와 로컬 관리 화면·10명 정보 보완 필터를 확인했다. 실제 직원 확인 기록은 대신 생성하지 않았다. 일별 cron 설정은 조회 검증했고 예약 시각의 실제 실행은 아직 도래하지 않았다.


### 2026-10-29 고정OT 설계

- `employee_fixed_overtime_plan`을 공유 Atelier DB에 적용해 `employee_roster.fixed_overtime_plan`을 추가했다. 기본값은 빈 문자열이며 빈 값/유형 1/유형 2만 허용한다. 기존 명부 RLS·권한·저장 가드는 그대로 사용한다.
- 직원 배치 표에서 입사일 다음, 약정 연장근로시간 왼쪽에 선택 열을 표시한다. 기존 헤더 관리의 표시명 변경·숨김/복원과 정렬을 동일하게 지원한다. 유형과 약정시간은 독립된 등록값이며 유형 변경만으로 시간이나 급여를 자동 변경하지 않는다.
- 사용자가 제공한 명단 중 재직 명부 이름이 정확히 일치하는 25명만 입력했다. 유형 1은 6명/16.3시간, 유형 2는 19명/32.6시간이며 사이트에 없는 3명은 사용자 지시에 따라 제외했다. 신규 직원을 생성하거나 다른 사람으로 추정 매칭하지 않았다.
- 입력값과 이전 OT 값은 Git에 포함하지 않는 `docs/backups/fixed-ot-*-20261029.*`에 보관한다. 실제 입력은 기존 명부 관리 세션의 일괄 입력 방식으로 대상 두 필드만 변경했다. 기존 직원 정보·명부의 나머지 값·테이블 권한·RLS 정책 지문이 전후 일치했다.
- 격리 PostgreSQL 검증에서 기본값·유효 유형·시간 독립성·잔여/연락처 보존·일반직원/타사/익명 접근 제한을 확인했다. 실제 DB와 새로고침한 브라우저에서 25명 각각의 유형/시간이 요청값과 일치함을 확인했다.

### 2026-10-29 연차 자동 차감·외근 등록

- 사용자 요청으로 공유 Atelier DB에 `leave_balance_auto_deduction`을 적용했다. 적용 직전 잔여·신청·사용연도 기록과 함수/정책을 `docs/backups/leave-auto-balance-before-20261029.json` 및 XLSX에 보관했다. 기존 33명 정보·명부 잔여·신청·승인자·출퇴근·공개 테이블 ACL 지문은 적용 및 롤백 검증 후 일치했다.
- 현재 명부 잔여를 시작값으로 유지한다. 기존 신청을 재차감하거나 기존 신청 취소에 일수를 가산하지 않는다. 신규 연차는 월~금 중 국가 공휴일을 제외한 근무일 수, 반차는 0.5일, 반반차는 0.25일을 등록 즉시 차감한다. 잔여 미등록/부족은 신청과 차감 모두 취소하며 공가·외근·야근은 차감하지 않는다.
- 공휴일은 기존 근태 달력과 같은 `@hyunbinseo/holidays-kr/all`의 2018~2027년 자료다. 서버 비공개 달력에 없는 연도는 잘못 차감하지 않고 안내하며 등록을 막는다. 별도의 연차 부여·기념일 초기화·회사 임의 휴무일 체계는 추가하지 않았다.
- 비공개 `app.leave_balance_entries`에 실제 차감 건과 원래 차감량/복원 시각만 남긴다. 신청·차감은 같은 트랜잭션이며 직원 잠금과 명부 행 잠금으로 동시 차감에 의한 초과 사용을 막는다. 취소는 원장에 기록된 일수로 한 번만 복원한다. 원장·공휴일 표는 RLS와 공개 역할 권한 회수로 앱에서 직접 조회/변경할 수 없다.
- 원장 처리는 외부 실행 권한이 없는 트리거 함수로만 수행한다. 명부의 기존 내부 저장 가드를 차감·복원 중에만 사용하고 정상/실패 모두 복원한다. 자동 차감이 기존 잔여의 사용연도 확인 기록을 새 연도로 바꾸지 않도록 기존 캡처 함수에 내부 처리 제외를 추가했다. 운영지원 명시 저장의 기존 동작은 유지한다.
- `leave_create`에는 기존 본인·회사·재직 경계를 유지하면서 즉시 등록 가능한 외근 상태만 추가했다. 다른 신청 정책·명부 권한은 변경하지 않았다. 실제 일반 직원 역할에서 연차/반차/반반차 총 1.75일 차감, 취소 복원, 중복·부족·잔여 직접 위조 차단, 외근 등록/무차감을 검증하고 전부 롤백했다. 적용 후 차감 원장 0건으로 시험 흔적이 없음을 확인했다.
- 신청 저장/취소 후 홈 잔여·명부·신청·사용 안내 관리 캐시를 갱신하고, 활성 홈/명부는 30초 간격으로 최신화한다. My Schedule 입력 창에 차감·복원·미등록/부족 안내를 표시한다. 로컬 화면에서 안내문을 확인했으며 실제 직원 명의의 브라우저 신청은 만들지 않았다.
- 검증: Node 22 build, lint(기존 경고), `verify:leave-balance`, 기존 본인 승인 DB 검증, diagnostics, structure-map 9건 통과. 적용 전후 보안 진단에 신규 항목 없음. 출근 기준·IP 설정·직원 배포는 변경하지 않았다.

### 2026-10-29 직원 배치 헤더 관리 저장소 활성화

- 사용자 요청으로 기존 `20261028080858_employee_roster_header_settings.sql`을 공유 Atelier DB에 `employee_roster_header_settings` 이름으로 적용했다. 화면은 이미 배포되어 있었지만 저장 테이블이 없어 `ready: false`로 이름 변경·숨김/복원·새 헤더 추가를 막고 있었다. 기존 직원/명부/추가 헤더/입력값은 수정하지 않았다.
- 새 `public.employee_roster_header_settings`는 회사·헤더 키를 기본키로 표시명과 숨김 상태만 저장한다. 같은 회사의 재직 직원은 표시 설정을 읽으며, 기존 명부 편집 권한(`can_edit_org_assignment` 또는 `basic_work_allowed('operations')`)이 있는 담당자만 추가·변경한다. 삭제 권한은 부여하지 않으며 화면의 삭제는 숨김 저장으로 값 보존과 복원을 지원한다. 기존 테이블 RLS·ACL은 전후 일치했다.
- 기존 `employee_roster_columns`/`employee_roster_values`의 추가 열과 값 저장 경로를 그대로 사용한다. 텍스트·숫자·금액 열 추가와 기본/추가 열의 표시명 변경·숨김·복원을 실제 담당자 역할에서 검증했다. 일반 직원 표시 설정 읽기, 수정 차단, 타사·익명 접근 차단도 확인하고 전체 시험 변경을 롤백했다.
- 적용 전 JSON/XLSX 백업과 실제 DB 검증 SQL/결과는 Git 제외 대상인 `docs/backups/roster-header-*-20261029.*`에 보관한다. 적용 후 직원 정보·명부·추가 헤더/입력값과 기존 정책/테이블 권한 지문이 일치했고 시험 헤더 설정은 0건이다. 신규 보안 진단 항목은 없다.
- Node 22의 기존 `verify-roster-header-settings-db.mjs` 검증을 통과했다. 로컬 실제 DB 연결 화면에서 서버 적용 전 경고 제거, 이름 수정 시 저장 활성화, 새 이름 입력 시 추가 활성화를 확인했다. 브라우저 확인 입력은 저장하지 않고 비웠다. 앱 소스 변경 없이 공유 DB에 적용되어 기존 운영 화면에서도 새로고침 후 사용할 수 있다.
# 연차 발생일수·현재값 초기 등록 (2026-10-29, 공유 DB 적용 완료)

- `20261029093102_employee_leave_import.sql`: 명부에 `accrued_annual_leave`만 추가한다. 기존 미등록 값은 null로 보존한다.
- `20261029093112_employee_leave_anniversary_accrual.sql`: 명시적으로 초기 등록한 직원만 `app.employee_leave_accrual`로 관리한다. 기존 신청·권한·정책은 일괄 변경하지 않는다.
- 사용자 결정: 엑셀 과거 사용일자는 가져오지 않는다. 발생일수·잔여값을 시작값으로 쓰고, 김선영·김보영 입사일만 엑셀에 맞춘다. 미등록 직원은 새 계정으로 만들지 않는다.
- 입사일의 매년 기념일 다음날 새 기간을 시작한다. 1년부터 15일, 이후 2년마다 1일 증가(최대 25일). 1년 미만은 월별 증가분만 더한다. 이번 엑셀에 이미 포함된 월 발생분을 다시 지급하지 않는다.
- 예약의 실제 차감량을 `leave_balance_entries.allocations`에 기간별로 남긴다. 다음 기간의 예약은 다음 발생량에서 차감하고, 이전 기간 취소는 현재 잔여를 늘리지 않는다. 엑셀의 현재 음수 잔여는 그대로 보존한다.
- 초기 등록 뒤 한국시간 자정의 전용 작업과 신청 시 갱신으로 적용한다. 입사일을 이후 변경하면 자동 추정하지 않고 운영지원의 기준 확인이 필요하다. 기존 공휴일 데이터 범위 밖의 신청 제한은 유지한다.
- 로컬 검증: `npm run verify:leave-anniversary`, 명부 표시·권한 검증. 등록 SQL은 `scripts/prepare-leave-baseline.mjs`로 오프라인 준비하며, `verify-leave-baseline-import.mjs`로 전체 일치·중복 실행·동시 변경 시 중단을 검증한다.
- 사용자 승인과 JSON/XLSX 스냅샷 후 적용했다. 25명 발생 합계 210일·잔여 합계 107.5일을 엑셀과 전수 대조했고, 사용자 정보(승인한 입사일 2명 제외)·기존 신청·명부 기타 값·공개 RLS 정책의 해시가 동일함을 확인했다. 연차 수입·자동 초기화는 test/main이 공유하는 DB에 영향을 준다. 코드 배포와는 별개다.

### 2026-10-29 추가 연차 저장·기한별 사용

- 사용자 요청으로 `20261029103912_employee_additional_leave.sql`을 공유 DB에 적용했다. 비공개 `app.employee_extra_leave`(부여·사유·기한·작성/수정자·버전·삭제 시각)와 `app.employee_extra_leave_usage`(신청별 사용일·차감량·취소 시각)에 별도 보관한다. 실제 기존 명부의 발생/잔여 값은 적용 시 변경하지 않는다.
- 명부 잔여는 기본분으로 유지하고, 직원 배치·연차 현황·본인 근태 조회에는 기한 당일까지 유효한 추가분의 미사용량을 합산한다. 합계 직접 보정은 잠금 아래에서 현재 추가분을 제외한 기본분에 저장한다. 미래 예약에 이미 배정한 추가분은 가용량에서 빠진다.
- 신규 휴가의 날짜마다 기한이 빠른 추가분부터 쓰고 남은 양에 기존 기간별 기본 연차 차감 규칙을 적용한다. 등록일 전·기한 후 휴가에는 추가분을 쓰지 않으며, 기본 초기화가 별도 기한의 추가분을 없애지 않는다. 취소는 기존 배정으로 한 번만 복원하고 기한이 지난 추가분은 가용량에 되살리지 않는다.
- 기존 명부 관리 권한을 사용하며 회사·재직 여부·본인 범위를 서버에서 검사한다. 직원 잠금과 버전 비교로 사용/수정 경합을 제어한다. 이미 사용·예약한 내역은 삭제하지 못하고, 일수/기한을 사용량·사용일보다 줄일 수 없다. 삭제는 원장 보존을 위한 숨김 처리다. 익명·일반 직원의 관리 API와 비공개 표 직접 접근은 차단한다.
- JSON/XLSX·이전 함수는 `docs/backups/extra-leave-before-20261029.*` 등에 보관했다. 적용 전후 직원 33명·명부 25명·기존 신청 5건·차감 2건·기간 관리·기존 정책 해시가 같았다. 실제 API의 추가/수정/삭제/합산/경합 시험은 한 트랜잭션에서 롤백했고 시험 부여/사용 0건이다. 새 보안 경고는 없으며 비공개 RLS 무정책 표 2개의 INFO는 직접 접근 차단을 위한 의도된 상태다.
- 검증: `node scripts/verify-leave-balance-db.mjs --anniversary --additional`, 연차 현황/직원 배치 브라우저 검증, Node 22 build. 복구 시 새 부여·사용 내역을 지우거나 기본값으로 합쳐 덮어쓰지 않는다. 쓰기를 먼저 멈추고 보관한 함수와 원장을 대조해 복구하며, 부여가 생긴 뒤에는 이전 함수만 단독 복원해 차감을 중단하지 않는다.

### 2026-10-29 기본·추가 통합 기한순 차감과 만료 원장

- 구체적인 공유 DB 적용 범위에 대한 사용자 승인 후 `20261029110752_leave_fefo_expiry_history.sql`, `20261029111042_leave_fefo_available_balance_guard.sql`을 적용했다. 기존 직원·명부·신청·차감·추가 부여/사용·연차 기간·정책은 적용 전후 해시가 같았다. 현재 기간의 알려진 기본 크레딧만 새 비공개 `app.leave_base_periods` 25행에 복사하고 과거 사용·만료를 추측해 만들지 않았다.
- 기본·추가를 실제 휴가 날짜에 사용 가능한 기한순으로 배정한다. 같은 기한이면 기본부터 사용한다. 검증된 입사일 주기를 가진 기본 연차는 기간별로 관리한다. 기존 미초기화 직원의 기준을 임의 추정하지 않고 기존 기본 잔여 동작을 보존한다.
- `app.leave_lifecycle_events`에 부여·수정·부여 취소·만료·만료 정정을 보존한다. 만료는 기한 다음날 미사용 잔여만 음수 기록하며, 기존 한국시간 자정 갱신과 담당자의 조회가 누락을 보완한다. 만료 일수는 별도 차감하지 않는 감사 기록이므로 잔여를 두 번 줄이지 않는다. 만료 후 취소 등으로 만료량이 달라지면 기존 기록을 지우지 않고 차이만 정정한다.
- 부여 취소·수정 시 직원 잠금 아래 실제 휴가 신청은 유지하고 기록된 사용 배분을 재계산한다. 이전/이후 원장과 취소 사유·처리자를 사건 기록에 보관한다. 부족하면 해당 기본 기간에 음수를 남기고, 기한이 지난 기간의 부족분은 총 잔여에서 별도로 표시·검사한다. 미래 기간으로 사용 내역을 옮기거나 부족분을 숨기지 않는다. 신규 신청도 기본·추가와 부족분을 합친 가용 잔여를 검사한다.
- 현재 등록된 추가 부여 3건은 그대로 유지했다. 실제 관리 API 추가/수정/취소/재계산 이력 검증은 전부 한 트랜잭션에서 롤백하여 시험 내역 0건이다. JSON/XLSX와 이전 함수는 `docs/backups/leave-fefo-*20261029.*`에 보관한다. 복구 시 원장·배분과 부족분을 함께 대조하고 새 내역을 삭제하거나 구 함수만 단독 복원하지 않는다.
- `node scripts/verify-leave-balance-db.mjs --anniversary --additional --fefo`, 연차 현황 브라우저, Node 22 build·lint·구조도 검증 통과. 신규 보안 WARN은 없고 직접 접근을 막은 비공개 RLS 표 2개에 대한 INFO만 추가됐다. main/test 사이트 배포는 하지 않았다.
- **당시 보류 → 2026-11-02 별도 승인 후 적용:** 기존 엑셀 음수는 임의 변경/일괄 확정하지 않는다. 운영지원이 기간별 부족분 중 확인한 선사용만 이월 분류하고, 승인된 신규 선사용과 함께 다음 기본 발생분에서 정산하도록 추가했다. 기존 음수와 기존 권한은 보존했다. 적용 버전 `20261102035701_employee_leave_advances.sql`, 실제 검증과 복구 기준은 [LEAVE_ADVANCES.md](LEAVE_ADVANCES.md)를 따른다.

### 2026-10-29 생일 추가 연차 자동 부여

- 사용자 승인 후 `20261029113532_employee_birthday_leave.sql`을 공유 DB에 적용했다. 기존 추가 연차에 부여 출처·생일 연도를 추가하고, 기존 한국시간 자정 갱신과 담당자 조회·신청의 갱신 경로에서 생일분을 생성한다. 기존 수동 부여·사용 배분·기본 잔여·음수 정책·사용자·업무 권한을 수정하지 않는다. 사이트 배포는 포함하지 않는다.
- 재직 직원 명부의 주민등록번호 앞자리에서 월·일만 서버 내부에서 확인한다. 미등록·잘못된 날짜·퇴직/비활성 직원은 제외한다. 주민등록번호 원문은 새 API·이력·로그에 노출하지 않고 사용 기간만 표시한다. 2월 29일은 사용자 확인대로 해당 날짜가 없는 해에는 2월 28일을 기준으로 한다.
- 생일 7일 전~7일 후(양 끝 포함)에 0.5일을 추가 연차로 부여한다. 실행 지연은 사용 기간 안에서만 보완하고 만료된 과거 생일은 소급하지 않는다. 부여 일수·사용 시작일·만료일과 자동 부여 사유만 기존 팝업으로 표시하며, 기존 기한순 차감에 따라 .25일 분할·기본 연차와 혼합 사용한다. 신청일이 아니라 실제 휴가일을 검사한다. 자동 생성 자체로 기존 신청을 재배분하지 않는다.
- 직원별·생일 연도별 고유키와 기존 직원 잠금으로 중복을 막는다. 담당자가 취소한 건도 고유키를 유지해 재생성하지 않는다. 자동 생성자는 NULL로 기록해 직원이 직접 부여한 것으로 오인하지 않게 하고, 수동 부여에는 기존 처리자 필수 제약을 유지한다. 부여 취소·편집·만료는 기존 관리 권한과 FEFO 이력 경로를 따른다.
- 적용 전 기존 함수·부여와 데이터 해시를 `docs/backups/birthday-leave-before-20261029.json`에 보관했다. 기본 연차 미등록 상태는 임의로 0일로 바꾸지 않으며 기존 신청 제한을 유지한다. 부여 후 복구가 필요하면 출처가 birthday인 부여와 사용·만료 이력을 먼저 대조하고 원장을 삭제하거나 기존 잔여에 합쳐 덮어쓰지 않는다.
- 검증: `node scripts/verify-leave-balance-db.mjs --anniversary --additional --fefo --birthday`, 연차 화면 브라우저 검증, Node 22 build·구조도 검증 통과. 실제 DB 적용 전후 직원·명부·신청·사용·기본 차감·정책 해시와 기존 수동 추가 부여 3건이 동일했다. 현재 기간에 해당하는 직원 2명에게만 각 0.5일과 자동 이력 1건을 추가했다. 관리 조회 반복에서도 2건을 유지하고 본인 조회 합산·비공개 접근 차단을 확인했다.

### 2026-10-29 추가·생일 연차 등록/만료 알림 (사용자 승인 후 공유 DB 적용)

- `20261029120358_extra_leave_usage_notices.sql`은 추가 전용 알림 표 `public.extra_leave_usage_notices`를 추가한다. 기존 기본 연차 알림 표·원문·읽음/열람/확인 이력·직원·잔여·사용 배분은 변경하지 않는다. 별도 v2 관리 조회와 추가분 본인 조회/확인 RPC를 사용해 기존 배포 클라이언트와 호환된다. 서버 미적용 환경에서는 기존 기본 알림으로 동작하며 추가 연결 대기를 표시한다.
- 기존 부여/수정/취소의 lifecycle event 이후 같은 트랜잭션에서 안내를 기록한다. 일반 추가분은 등록과 만료 3개월·1개월·2주 전, birthday 출처는 등록과 1주일 전만 안내한다. 기존 매일 한국시간 09:00 안내 작업에 추가분을 연결하며, 등록일 이전/당일의 지난 단계는 등록 안내에 포함하고 가장 최근 도래 단계만 보완한다. 날짜 기준은 한국시간·달력 개월이며 부여별/수정 버전별/단계별 고유키와 직원 잠금으로 중복을 막는다.
- 안내는 실제 미사용·미예약 가용량과 미래 예약량을 따로 기록한다. 추가분을 전부 사용/예약하면 만료 알림은 생략한다. 만료된 안내와 수정/취소 전의 안내는 직원의 현재 미확인 목록에서 제외하고, 관리자 전체 이력에는 원문·최초 확인을 보존한다. 알림은 연차 값을 직접 차감/변경하지 않는다.
- 새 알림 표는 RLS로 본인 회사/직원 조회만 허용하고 클라이언트의 직접 쓰기는 금지한다. 확인 RPC는 기존과 같이 실제 본인 세션·직원 전환 제한·선행 열람·최초 확인 시각을 검사한다. 관리자는 기존 명부 관리 권한으로만 회사별 이력을 조회하며 관리자 열람을 본인 확인으로 기록하지 않는다. 새 표의 Realtime은 재조회 신호로만 사용하고 재연결 시 조회하며 30초 조회도 유지한다.
- 운영지원 연차 소진 알람은 직원별 접기/펼치기 안에 기본·추가·생일 행과 신청 가능/예약/기한/단계별 전달·열람·본인 확인을 표시한다. 종류·부서·이름·미확인 필터와 전체 과거 안내문/기록 다운로드를 제공한다. 법정 사용촉진 완료를 뜻하지 않는 기존 안내는 유지한다.
- 기존 함수·원본 데이터 해시는 `docs/backups/extra-leave-notices-before-20261029.json`에 보관했다. DB·브라우저 검증은 실제 직원을 변경하지 않는 로컬 DB와 모의 화면에서 수행한다. 적용 후에는 원문·확인 기록을 삭제하지 않고 이전 함수/사용 배분/새 표를 대조하여 복구한다. test/main 사이트 배포는 포함하지 않는다.
- 사용자 승인 후 공유 DB에 적용했다. 현재 유효 부여 4건(일반 2건·생일 2건)의 등록 안내를 생성했고 재실행은 0건이다. 발송 직전/직후 직원·명부·부여·사용·신청·기본 알림 해시가 일치했다. 실제 인증 역할에서 본인 조회/RLS/직접 쓰기 차단과 관리자 33명·알림 4건 조회를 롤백 검증했다. Realtime·기존 오전 9시 작업을 확인했고 보안 검사 항목은 추가되지 않았다. 증거는 `docs/backups/extra-leave-notices-verification-20261029.json`에 보관했다. 로컬 DB·브라우저·연차 1/.5/.25 차감·Node 22 빌드·구조도 검증 통과.

### 2026-10-29 퇴근 후 근무 확인·자동 종료

- 사용자 요청으로 `20261029130013_attendance_presence_confirmation.sql`을 공유 DB에 적용했다. 기존 출퇴근 9건·직원·출근 기준·신청·공개 테이블 RLS/ACL을 백업하고 적용·롤백 검증 후 지문 일치를 확인했다. 기존 기록에는 새 상태를 소급 생성하지 않는다.
- 직원의 월별 출근 기준, 점심, 등록 휴가, 승인된 야근을 기존 `workdayGuidance`와 같은 방식으로 계산한다. 예정 퇴근 10분 후 첫 확인, 요청 간 30분, 전달 확인 후 응답 5분, 연속 무응답 5회가 기본값이다. 근무 중 응답은 횟수를 0으로 만들고 응답 시점부터 30분 후 다시 확인한다.
- `app.attendance_presence_sessions/checks`는 비공개 원장이다. 공개 RPC `my_attendance_presence`는 활성 본인의 오늘 출근만 다루고 클라이언트가 시각·직원·타이머를 지정하지 못한다. 직원/회사 경계와 기존 출퇴근 권한은 유지한다. 시계 행→세션→확인 건 순서의 잠금과 열린 확인 1건 고유 인덱스로 중복 창·경합을 막는다.
- 클라이언트가 보이는 확인창의 전달을 기록한 건만 5분 후 무응답으로 센다. 숨긴 탭/모달에 가려진 창·절전·통신 단절 등 전달이 확인되지 않은 건은 delivery_unconfirmed로 구분하고 횟수를 올리지 않는다. 서버 처리가 늦어져도 과거 창을 표시했다고 가정해 무응답을 만들어내지 않는다.
- `atelier-attendance-presence` pg_cron을 매분 실행한다. 응답 기한은 서버에서 판단하며 자동 종료에는 해당 기한을 보관한다. 최종 반영은 예약 작업 주기에 따라 최대 약 1분 늦을 수 있다. 실제 예약 실행의 succeeded와 새 보안 진단 항목이 없음을 확인했다.
- 연속 5회 무응답이면 `attendance_clock_ins.auto_closed_at`만 저장한다. 실제 퇴근 `clock_out_at`을 만들거나 야근 시간을 늘리지 않는다. `work_confirmed_at`은 마지막 명시 응답이다. 다음 출근 때 기존 누락 퇴근 확인 RPC/화면에서 실제 시각을 입력하고 `clock_out_reported_at`에 입력 시각을 남기며 자동 종료 이력도 보존한다.
- My home/상단에 자동 퇴근·확인 필요를 표시하고, 운영지원 퇴근 미처리에는 상태·마지막 근무 확인·실제 퇴근과 처리 시각을 구분한다. 기준 미설정·종일 휴가·출퇴근 제외자·개발자 계정 전환/미리보기는 확인 대상에서 제외한다. 실제 수동 퇴근하면 열린 확인을 취소하고, 수동 퇴근 무르기는 근무 확인을 재개한다.
- Node 22 빌드, 근무 확인 DB·기존 퇴근 미등록 DB·달력/관리 집계 단위 검증, diagnostics, 구조도 9건을 통과했다. 실제 DB에서도 비어 있는 임시 기록으로 5회 종료→다음 출근 실제 퇴근 등록→본인 창 전달/근무 응답 초기화를 확인하고 전부 롤백했다. 원장·확인 시험 행은 남기지 않았다. 근무 확인창의 카운트다운·기한 만료 차단·두 응답 버튼은 실제 컴포넌트의 로컬 검증 화면에서 확인했다.
- 증거는 Git 제외 경로 `docs/backups/attendance-presence-*-20261029.*`와 `.tmp/attendance-presence-verified.jpg`에 보관한다. 기존 연차 화면의 공동 작업 변경은 보존하며, 화면 코드의 main 배포는 이번 작업에 포함하지 않는다.

### 2026-11-02 외근 자동 출퇴근·사무실 복귀·야근 보정 (공유 DB 적용)

- 사용자 승인 후 외근 자동 처리 마이그레이션을 기존 Atelier Supabase(PostgreSQL 17.6)에 적용했다. 서버 기록과 로컬 파일 번호를 `20261102063022_offsite_attendance_automation.sql`로 맞췄으며 한국시간 2026-11-02 15:30:22부터 활성화됐다.
- 외근 시작·종료의 자동 기록, 당일 사무실 복귀, 익일 야근 승인과 출퇴근 정정을 반영한 유효 기록 조회를 추가했다. 자동 처리 시작 이전 시각의 출근·퇴근은 소급 생성하지 않는다. 기간 외근은 평일만, 단일 날짜 외근은 지정 휴일에도 처리한다.
- 출퇴근 원본에 출처를 표시하고 외근 처리·복귀·승인 이력은 비공개 `app.offsite_attendance_*`에 보관한다. 신규 공개 RPC는 invoker이며 익명 실행을 차단했다. 비공개 표는 RLS와 직접 접근 차단을 유지한다.
- 적용 전후 기존 출퇴근 42건·신청 11건·프로필 식별/상태 35건·출근 기준 46건·제외자 6건·회사 시간 1건·승인자 22건과 기존 관련 RLS 정책 13건이 일치했다. 신규 보안 WARN/ERROR는 없고, 직접 접근을 막는 비공개 표 3개의 무정책 RLS INFO만 추가됐다.
- 실제 인증 세션에서 본인 유효 출퇴근 RPC의 REST 조회와 익명 RPC 실행 차단을 확인했다. 기존 `atelier-attendance-presence` 작업이 매분 외근 자동 처리 후 일반 근무 확인을 실행하며, 적용 후 예약 실행 `succeeded`를 확인했다. 검증용 신청·출퇴근 데이터는 추가하지 않았다.
- 적용 직전 JSON은 `docs/backups/offsite-attendance-before-apply-20261102-152940.json`에 보관했다. 기존 `offsite-attendance-before-20261102.json/.xlsx`와 원본 데이터가 같음을 확인했으며, 적용 검증 기록은 `docs/backups/offsite-attendance-applied-20261102.json`에 보관한다. 화면 코드는 공유 브랜치의 `b50273e`에 있으며 이 DB 적용으로 main 화면 코드를 배포하지는 않았다.


### 2026-11-02 회의 차수별 수동 확정 (사용자 승인 후 공유 DB 적용 완료)

- 마이그레이션: `20261102074305_meeting_manual_confirmation.sql`. 기존 회의·멤버·응답을 일괄 수정하지 않는 추가 변경이며, 사용자 승인 후 2026-11-02 16:43 KST 공유 DB에 적용했다. 미적용 서버만 연결 대기를 표시한다.
- 호스트만 전원 응답 완료 후 최신 불참 명단을 확인하고 확정한다. 회사 잠금·회의 revision·일정 version·불참 명단을 함께 검사하며 중복 요청은 한 번만 기록한다.
- 비공개 RLS 표에 차수별 제외와 확정 원문을 보관한다. 전체 멤버와 불참 응답은 유지하고 해당 차수의 시간 점유·시작 알림만 제외한다. 일정 또는 멤버 변경 시 기존 확정은 무효화하고 다음 차수는 전원을 초대한다. 기존 조회·응답·확정 API와 호환된다.
- 목록은 수동 확정 이후 참석 불가 대신 수동 확정·불참자 제외를 표시하고, 기존 초대 알림에서 참석자와 제외자에게 확정 결과를 안내한다. 공개 RPC는 invoker이며 익명 실행과 비공개 이력 직접 조회를 금지한다.
- 적용 전 함수 정의와 기존 회의·회차·초대 건수/해시는 `docs/backups/meeting-manual-confirmation-before-20261102.json`에 보관했다.
- 검증: Node 22 회의 DB 검증(권한·전원 응답·명단 변경·중복·차수 격리·가용 시간·알림·재조율), 수동 확정 브라우저 검증, 회의 목록·시작 알림 검증, diagnostics·lint·build. 공유 DB 적용과 운영 사이트 배포는 별도 단계다.
- 추가 확인: 기존 전체 회의 브라우저 검증은 예약 저장 실패 후 재시도 구간에서 실패했다. 수동 확정 전용 브라우저 검증은 현재 공유 상태에서 재실행해 통과했으며, 전체 검증 실패를 기능 합격으로 기록하지 않는다.
- 공유 DB 적용 검증: 회의 10건·회차 10건·멤버 연결 28건·초대 24건의 원본 해시가 모두 같았다. 기존 프로필 35건도 그대로였으며 검증 도중 별도로 생성된 프로필 1건은 변경하지 않았다. 실제 API에서 연결 완료와 익명/잘못된 회차 차단을 확인했고 업무 데이터를 시험 확정하지 않았다. 직전 스냅샷은 `docs/backups/meeting-manual-confirmation-before-apply-20261102.json`, 검증 기록은 `docs/backups/meeting-manual-confirmation-applied-20261102.json`에 보관한다. 보안 점검에서 새 WARN/ERROR는 없었고 새 비공개 표 2개의 RLS와 직원 직접 조회 차단을 확인했다. 운영 화면 배포는 포함하지 않는다.


### 2026-11-02 My home 알림·처리 대기 통합 (공유 DB 적용)

- 사용자 승인 후 `20261102081715_my_home_notification_queue.sql` 적용. 본인 읽음 표·신청 결과 표와 승인자 범위 조회, 회의 버전 검사 읽음·호스트 확인 API를 추가했다. 기존 표의 정책·ACL·함수 서명은 변경하지 않는다. 과거 결과 소급 발송은 없다.
- 적용 직후 기존 데이터 13개 영역, 함수 469개·표 권한 177개·정책 378개의 비교가 동일했다. 재직 계정 33개의 실제 authenticated 조회, 업무 읽음 3건·회의 읽음 17건·호스트 확인 1건을 롤백 검증했다. 검증 후 신규 읽음/결과 표 각 0건, 보안 진단 동일, 신규 표 Realtime 등록을 확인했다.
- 검증 중 발생한 수동 퇴근 17:18(KST) 운영 기록은 그대로 보존했다. 이번 변경은 출퇴근 원본에 쓰지 않는다. 증거는 로컬 `docs/backups/my-home-notifications-verification-20261102.json`에 보관한다.
- 화면 동작과 확장 계약은 `docs/architecture/MY_HOME_NOTIFICATIONS.md`를 따른다. 사용자 요청으로 이번 운영 적용 기록의 커밋·push는 보류하며 운영 사이트 화면 배포와 구분한다.


### 2026-11-02 직원 배치 드롭다운 목록 설정 (공유 DB 적용)

- 사용자 승인 후 `20261102115851_roster_choice_options.sql` 적용. 기존 `employee_roster_header_settings`에 `choice_options`·`choice_revision`과 저장 RPC를 추가하고 기존 RLS·ACL·헤더 표시명·숨김·직원 값은 유지했다.
- 운영지원 → 조직도 → 드롭다운 설정에서 기존 직책·직급과 은행명·근무지·근로형태·성별·근로일·근로시간·휴게시간·연봉기준 목록을 관리한다. 부서는 별도 부서 관리 화면을 사용하므로 드롭다운 설정에서 제외하며, 고정OT 유형 1·2의 업무 기준은 유지한다.
- 직책·직급과 같은 행별 목록에서 추가·수정·삭제·위/아래 순서 변경을 제공한다. 최대 100항목과 필드별 길이·중복을 검사한다. 목록 삭제·변경은 직원 값을 변경하지 않으며, 현재 값이 목록 밖이어도 직원 배치 선택란에 남긴다. 수정 버전 충돌 시 덮어쓰지 않고 입력 중인 내용을 보존한다.
- 실제 37개 재직 계정 역할에서 담당자 4명 저장 허용·일반 직원 33명 차단을 롤백 검증했다. 기존 직원·명부·직책/직급·추가 헤더/값·표시 설정 6개 영역과 기존 함수·정책·표 권한이 동일하고 신규 보안 경고는 없다. 설정 시험 행은 남기지 않았다.
- `npm run verify:roster-choices`로 기존 값/순서/검증, 격리 DB, 가짜 연결 브라우저를 검증한다. 운영 적용 증거는 로컬 `docs/backups/roster-choices-*-20261102.*`에 보관한다. GitHub 커밋·push와 운영 화면 배포는 보류한다.

- 사용자 요청에 따라 기존 직원 배치 입력값에서 항목을 추출해 선택 목록을 초기 등록했다. 은행명 8·근무지 2·근로형태 3·근로일 1·근로시간 2·휴게시간 2·연봉기준 1개, 총 19개다. 성별은 입력값이 없어 빈 목록으로 남겼다. 직원 명부 해시가 동일하고 원본 값 누락이 없음을 확인했다. 표기가 다른 값을 임의로 합치지 않았으며, 이후 조회 때 삭제한 항목을 자동으로 재등록하지 않는다. 증거는 로컬 `docs/backups/roster-choices-seed-*-20261102.*`에 보관한다.

### 2026-11-03 실제 입력 야근 집계 (공유 DB 적용)

- 외근 관리 목록과 승인된 야근의 실제 입력 집계를 로컬에 준비했다. 새 이력 표·invoker 최신 뷰·입력 RPC만 추가하는 `20261103081759_overtime_actual_reports.sql`은 사용자 승인 후 공유 DB에 적용했다.
- 기존 출퇴근·신청·연차·권한은 변경하지 않으며, 기존 퇴근 기록으로 실제 야근을 소급 생성하지 않는다. 상세 범위·검증은 [OVERTIME_ACTUALS.md](OVERTIME_ACTUALS.md)를 따른다.

### 2026-11-03 다음 날 종료 외근 (공유 DB 적용)

- 외근을 시작일 한 건으로 등록하고 다음 날 새벽 종료를 지원하는 `20261103081826_offsite_overnight_schedule.sql`을 준비했다. 기존 `end_next_day`를 사용하며 기존 행·RLS·권한·자동 처리 활성화 시각을 변경하지 않는다.
- 자정 이후 자동 퇴근·복귀·수동 퇴근·출근 안내·회의 불가 구간을 보완했다. 운영 DB 적용 전에는 다음 날 종료 저장을 차단하고 대기를 안내한다. 상세와 검증은 [OFFSITE_OVERNIGHT.md](OFFSITE_OVERNIGHT.md)를 따른다.

- 2026-11-03 사용자 승인 후 실제 야근·다음 날 종료 외근 두 변경을 적용했다. 서버 이력 번호에 맞춰 로컬 파일을 `20261103081759_overtime_actual_reports.sql`, `20261103081826_offsite_overnight_schedule.sql`으로 정리했다. 인사 원문/해시/건수의 로컬 반출은 자동 승인 검토에서 거절되어 실시하지 않았다. 데이터 보존 비교는 DB 내부 임시 표에서 수행·폐기했고, 기존 원본·RLS·권한·관련 없는 함수의 보존 검사를 통과했다. 코드 복구본·검증 SQL·성공 메타데이터만 로컬 `docs/backups/`에 보관한다.
- 실제 인증 직원의 다음 날 03시 종료 외근 즉시 등록, 기존 승인자의 야근 승인, 본인 실제 야근 입력, 버전 충돌·타인 쓰기·익명 접근 차단과 활성 계정의 원본 조회 범위 일치를 확인하고 모두 롤백했다. 시험 신청/알림이 남지 않았고, 적용 후 매분 자동 처리도 성공했다. 새 보안 지적은 없으며 main 화면 배포는 하지 않았다.

- 2026-11-03 외근 신청 입력은 체크박스 대신 실제 시작/종료 날짜·시각을 받도록 변경했다. 클라이언트가 기존 저장용 `to_date=from_date`와 `end_next_day`를 자동 계산하며 DB·원본·권한은 변경하지 않는다. 최대 24시간 제약과 기존 여러 날 반복 외근 조회를 유지한다.
