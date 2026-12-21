# AGENTS.md — HomePlan 3D 개발 가이드 (AI 코딩 에이전트용)

## 목적
실제 아파트(초기 데이터: 사용자 평면도) 구조를 2D/3D로 보고, mm 단위 실측값을 입력하고, 가구를 배치·검증하는 **개인용, 서버 없는** 웹 앱. 우선순위: 실행 속도 > 정확성 > 편집 편의성 > 그래픽.

## 절대 원칙
1. **런타임 의존성은 `three` 하나.** 새 라이브러리 추가 전 반드시 사용자 확인. CDN/외부 API/유료 서비스 금지 — 예외(사용자 결정 2026-12-14): 실시간 공유용 Supabase(무료 요금제, SDK 없이 REST RPC + Realtime WebSocket, 사용자가 켤 때만). 빌드 결과는 오프라인·하위 경로(`base: './'`)에서 동작해야 함.
2. **단위는 mm.** 3D에서만 ×0.001(m)로 변환 (`renderer3d.ts`의 `MM`).
3. **원본 데이터(`Project`)와 렌더링 분리.** 렌더러는 `Project`를 읽기만 하고 Three 객체/SVG 노드를 저장하지 않는다. 2D/3D는 같은 데이터를 사용한다.
4. **충돌/불일치 시 데이터를 자동 수정하지 않는다.** 경고(`Issue`, `PlacementIssue`)만 반환. 가구를 강제로 밀지 않는다.
   - 예외(사용자 결정): 사용자가 치수를 **입력할 때** `core/measure-solver.ts`가 모든 `measured` 치수를 만족하도록 형상을 바로 조정한다(추정 구간이 흡수). 실측끼리 모순되면 입력값 우선 + 모순 보고, 기록값은 수정하지 않는다. 앱 시작 시에는 `planReconcile`로 도면과 다른 실측값 반영 + 벽 밖으로 나간 문·창문(추정값만)을 벽에 맞추고, `store.commit` 한 번(되돌리기 가능) + 안내 토스트로 알린다(사용자 결정).
5. **공유 꼭짓점.** 벽(`a`,`b`)과 방(`vertexIds`)은 꼭짓점 id를 참조한다. 좌표를 복사하지 말 것. 벽을 분할하면 방 폴리곤에도 꼭짓점을 삽입한다(`splitWall`).
6. **모든 변경은 `store.commit(label, fn)`** (드래그는 `begin`→`live`→`end`). 그래야 undo/redo·자동 저장·재렌더가 일관된다.
7. **UI 문자열은 한국어.** 작동하지 않는 기능을 버튼만 만들어 두지 않는다.
8. **실측 상태**(`unmeasured|estimated|measured`)를 가진 값은 `Measured` 타입을 사용한다. `measured`인 값은 형상이 바뀌어도 값을 덮어쓰지 않는다(`syncWallLengths`).
9. 테스트하지 못한 환경(실기기 등)을 테스트 완료라고 README에 쓰지 않는다.

## 아키텍처
```
main.ts → ui/app.ts (App: 레이아웃·메뉴·자동저장·단축키)
  ├─ core/store.ts       상태(project, selection, ui) + 이벤트 + History
  ├─ renderers/renderer2d.ts  SVG (viewBox=mm), 라벨 크기는 CSS 변수 --u(=mm/px)
  ├─ editors/interaction2d.ts  pointer events (마우스/터치/핀치/휠)
  ├─ renderers/renderer3d.ts  dynamic import, 온디맨드 렌더, OrbitControls, 품질(high 고화질/realistic 기본/simple 저사양), 걸어보기
  │    textures3d.ts         캔버스로 만든 바닥 질감 (외부 이미지 금지)
  ├─ furniture/shapes.ts      프리셋별 3D 부품(상자/원기둥) = basic 모델 + 선택용 대리 메시 — 순수 데이터, 치수 상자 안
  ├─ furniture/models.ts      가구별 모델 방식 등록(MODEL_SPECS)·품질별 선택(chooseModel)·GLB 치수 검증(fitGlb) — 순수 로직
  │    renderers/procedural3d.ts  파라메트릭 모델(RoundedBox·Lathe 등, 재질 슬롯별 병합, m 단위 박스 UV)
  │    renderers/materials3d.ts   PBR 재질 라이브러리 13종(가죽·패브릭·오크·월넛·도장·금속·유리·화면), 질감은 texgen.ts(코드 생성)
  │    renderers/glb3d.ts         GLB 지연 로딩(GLTFLoader+Meshopt, 동적 import)·바닥 중심 정규화·캐시
  ├─ models/walk.ts           걸어보기 이동/벽 충돌 (순수 함수)
  ├─ ui/inspector.ts     선택 객체 속성 편집 (모바일: 하단 시트)
  ├─ ui/sidebar.ts       공간/가구/설비/경고 목록, 시나리오
  ├─ validation/placement.ts  가구 배치 검증 (순수 함수)
  └─ storage/*           StorageAdapter(LocalStorage), JSON 검증·마이그레이션, 파일 I/O,
                         cloud.ts (실시간 공유 `CloudSync`: 서버 무관 동기화, rev 낙관적 잠금) + supabase.ts (`SupabaseBackend`, 서버 SQL은 supabase/setup.sql)
```
- `core/`, `models/`, `validation/`, `storage/{storage,validate,migrate}.ts` 는 **DOM 비의존 순수 로직** → vitest(node)로 테스트.
- 3D 모듈은 `App.ensure3D()`에서만 import (지연 로딩). 2D 코드에서 three를 import하지 말 것.
- `Store` 이벤트: `project | selection | ui | replace`. App이 검증 캐시를 무효화하고 2D/3D/패널을 rAF로 갱신.

## 데이터 모델 (`src/core/project.ts`, schemaVersion 1)
| 필드 | 설명 |
| --- | --- |
| `vertices[] {id,x,y}` | 공유 꼭짓점 (평면 좌표 +x 오른쪽, +y 아래) |
| `walls[] {id,a,b,kind,thickness,height,length}` | 중심선 벽. `kind: exterior/interior/virtual(벽 없는 경계)`. `length`는 기록값(Measured) |
| `rooms[] {id,name,type,vertexIds,ceilingHeight,trayCeiling,innerWidth,innerDepth,measuredArea}` | 다각형 방. 면적은 저장하지 않고 계산 |
| `openings[] {id,type,wallId,offset,width,height,sill,hinge,side}` | 문/창. `offset`=벽 a에서 개구부 시작까지, `side`=벽 a→b 기준 +90° 법선 쪽(1) / 반대(-1) |
| `fixtures[]` | 고정 설비(중심 x,y / 하단 z / w,d,h / rotation). outlet·lan·switch는 충돌 제외 |
| `scenarios[] {id,name,furniture[]}`, `activeScenarioId` | 가구는 시나리오 단위 |
| `furniture {x,y=중심, z=하단, w,d,h, rotation(°, 화면 시계방향), locked, clearanceCheck, ignoreCollisionWith[]}` | |
| `referenceImage` | 원본 평면도 오버레이 (mm 위치/크기) |
| `settings` | 표시·스냅·3D 시각화 옵션. `wallDisplayHeight`는 **시각화 전용** |

### 실제 집 확인에 따른 구조 보정
사진·실측으로 기본 도면이 틀린 것이 확인되면: (1) `scripts/build-default-project.ts` 수정·재생성 (2) 기존 사용자 데이터용 보정을 `core/fixes.ts`에 **멱등 함수**로 추가(조건이 맞을 때만, 꼭짓점·실측값은 건드리지 않음) → `main.ts`에서 시작 시 `store.commit`으로 1회 적용(되돌리기 가능) (3) `tests/fixes.test.ts`에 이전 형식 → 새 기본 도면 일치 테스트.

### 사용자 실측값 (채팅으로 받은 값 = 기준)
사용자가 알려 준 실측값은 `core/measurements.ts`(`USER_MEASUREMENTS`·`USER_CEILINGS`·`USER_FIXTURES`·`USER_MEMOS`, 방은 **id**로 지정)에 **받은 순서대로** 추가한다. 기본 도면(`loadDefaultProject` = 기본 JSON + 사진 보정 + 실측)과 각 기기 저장 도면(시작 시 `autoFixes`) 모두에 `solveMeasurements`로 멱등 적용된다 — 기기마다 따로 고칠 필요 없음. 이 값들은 속성 패널에서 잠김("실측 기준값").
- 구조 결정(주방·거실 경계 이동, 안방·발코니 벽 110)도 같은 파일에 멱등 함수로 둔다.
- 실측으로 방이 줄면 `applySolve`가 추정 설비의 양 끝을 함께 옮기고, `core/fit-fixtures.ts`가 벽을 뚫은 설비를 벽면까지 줄인다(실측·벽 속·벽걸이·배관·기둥 제외).
- `tests/fixtures/old-saved-project.json`(예전 배포 공유본 = 기기 저장 데이터 예시)에도 보정·실측이 맞게 적용되는지 `tests/measurements.test.ts`가 검사.
- 모순되는 실측(같은 벽 줄을 쓰는 방 등)은 추측하지 말고 사용자에게 확인.

### 스키마 변경 절차
1. `SCHEMA_VERSION` 증가 2. `storage/migrate.ts`의 `MIGRATIONS[이전버전]` 추가 3. `storage/validate.ts` 갱신 4. 이전 버전 JSON 불러오기 테스트 추가 5. `scripts/build-default-project.ts` 출력 갱신.

## UI 원칙
- 기본은 **보기 모드**: 선택 시 `Inspector.renderSummary`(읽기 전용 카드). 편집 양식은 편집 모드에서만.
- 레이아웃(데스크톱): 상단 바(로고·2D/3D·편집 토글·메뉴) + 왼쪽 사이드바(집 요약 카드·탭·목록) + 평면도. 속성은 평면도 위 **떠 있는 카드**(선택 시, 편집 모드에선 항상) — `updateSheet`가 `r2d.insetRight`를 맞춰 전체 보기가 카드에 가리지 않게 함. 확대/축소 버튼은 평면도 오른쪽 아래(`.zoom-ctl`).
- 디자인 토큰은 `styles/main.css` `:root`(밝은 테마만 — 다크모드는 2026-12-18 사용자 결정으로 제거). 새 색은 토큰으로 추가하고 직접 색 지정은 피한다.
- 2D 콘센트·스위치는 작은 점, 확대(k≥0.11)하거나 선택했을 때만 기호 표시.
- 시작 속도: 저장된 도면을 바로 그리고 실시간 공유 서버는 뒤에서 확인(`main.ts`). 2D 데이터 레이어는 확대 단계(LOD)가 바뀔 때만 다시 그림. 드래그 중에는 속성 패널만 갱신.
- 2D 라벨은 최소화: 평소 방 이름·면적만, 상세 치수는 선택 시. 확대 배율에 따라 라벨 생략(LOD).
- 버튼은 아이콘만 두지 말고 글자를 붙인다. 부가 편집 항목은 `fold()`로 접어 둔다.
- 모바일: 선택 시 하단 시트에 가려지지 않게 `revealSelection()`으로 화면 이동.

## 가구 3D 모델 (basic / procedural / glb)
- 품질별: 저사양 = basic(기존 상자 부품) / 기본 = procedural(등록된 가구), 나머지 basic / 고화질 = GLB가 준비·치수 일치하면 glb, 아니면 procedural. 로딩 중·실패 시 대체 모델.
- **기존 프리셋을 일괄 변경하지 않는다.** 새 모델은 `MODEL_SPECS`에 등록한 가구에만 적용. Furniture 데이터(w/d/h/x/y/z/rotation)는 세 방식이 똑같이 사용 → 저장 형식 변화 없음.
- procedural 추가: `procedural3d.ts`의 `BUILDERS[key]` 작성(부품은 w×d×h 상자 안, 원점 = 바닥 중심, +z = 앞) + `MODEL_SPECS[key] = { procedural: true, contact }` → `tests/procedural.test.ts`가 외곽(상자 안·97% 이상 채움)·슬롯 수·삼각형 수 검사. 치수가 바뀌면 부품 길이만 늘이고 두께·반경은 실제 값 유지(비균등 스케일 금지).
- GLB 추가: `public/models/<key>.glb`(glTF 정면 +Z, Y 위, 가능하면 `gltfpack -cc`로 Meshopt 압축) + `MODEL_SPECS[key].glb = { url: 'models/<key>.glb', unit: 'm' }`. 단위 변환 후 외곽이 등록 치수와 3%(tolerance) 넘게 다르면 늘리지 않고 procedural로 표시 + 콘솔 경고. Draco·KTX2는 디코더 파일이 필요해 아직 미사용.
- 선택(클릭)은 보이는 메시가 아니라 basic 부품 상자를 합친 보이지 않는 대리 메시(`pickRoot`, 렌더링 안 함). 바닥 접촉 그림자는 `contact` 값(다리 있는 가구는 낮게).
- 확인용: 콘솔에서 `homeplan.r3d.stats()` → 그리기 호출·삼각형·메모리·모델 방식별 개수·GLB 로딩 시간.

## 주요 알고리즘
- 실측 자동 반영: `solveMeasurements`(x·y 기준선별 가중 최소 변경, 조건은 우선순위 순 가우스 소거로 독립/모순 판정) → `applySolve`(꼭짓점·설비·개구부 이동, 기록값 동기화). 직교 벽/방 치수에 사용.
- 기울어진 벽 길이 변경: `planWallLength` → `VertexMoves` → `analyzeMoves`(복제본에 적용해 영향/충돌 계산) → 사용자 확인 → `applyVertexMoves`. `stretch`는 기준선 너머 모든 꼭짓점 평행 이동(직교 유지), `vertex`는 끝점만.
- 3D 벽: `wallPieces3D`가 개구부 기준으로 상자 조각(문 상부, 창 하부/상부) 생성. 끝 조각은 두께/2 연장.
- 충돌: OBB 꼭짓점(`rectCorners`) + SAT(`convexOverlapDepth`), 1mm 이하 겹침은 접촉. 높이 구간(`rangesOverlap`) 겹칠 때만. 벽은 문/개구부 구간을 뺀 조각(`wallCollisionPolygons`). 문 열림은 부채꼴 볼록 다각형.
- 스냅: `editors/snap.ts` (격자, 벽면, 꼭짓점 정렬).

## 개발 / 테스트 규칙
- 변경 후 반드시: `npm run typecheck && npm test && npm run build`
- 순수 로직(기하·검증·저장·구조 편집)을 바꾸면 `tests/`에 테스트 추가. 기본 평면도 무결성 테스트(`walls.test.ts`)를 깨뜨리지 말 것.
- 초기 구조를 바꿀 때는 JSON을 직접 고치지 말고 `scripts/build-default-project.ts`를 수정 후 `node scripts/build-default-project.ts` 실행.
- 성능: 연속 렌더 루프 금지(`requestRender` 사용), Geometry/Material 재사용, 새 Three 리소스는 `destroy()`/`clearRoot()`에서 dispose.
- 터치 영역 최소 44px, `touch-action: none`은 캔버스/SVG에만.
- 기존 사용자 데이터 보호: 손상 데이터 덮어쓰기 금지, 파괴적 작업은 `confirmDialog`.

## 현재 진행 상황 (2026-12-14 기준)
- 배포: GitHub `recall2300/homeplan-3d` main에 push → Actions가 테스트·빌드 후 Pages(https://recall2300.github.io/homeplan-3d/)에 자동 배포. 기기 간 공유는 **실시간 공유(Supabase)만** 사용(2026-12-14 사용자 결정: 정적 공유본·여러 프로젝트 관리·JSON 불러오기·평면도 이미지 교체·공유 시작/끊기 UI 제거). 전용 Supabase 프로젝트 `homeplan`(서울), 초대 링크는 작성자가 만들어 전달. 2026-12-21 사용자 결정: 초대 링크 없이 사이트 주소만으로 열어도 같은 공유 도면 — Actions 비밀값 `HOME_SHARE`(ref~공개키~공유키)를 빌드 때 `VITE_HOME_SHARE`로 주입, 저장된 공유 설정이 없을 때 확인 없이 연결(`parseDefaultShare`). 소스에는 키를 넣지 않지만 배포 JS에는 포함됨(주소를 알면 누구나 편집 가능 — 사용자 수용). 공유 키·토큰은 저장소에 넣지 말 것. 앱 밖(스크립트)에서 `home_put`으로 고쳤으면 `POST <url>/realtime/v1/api/broadcast`(헤더 apikey=공개 키, `{messages:[{topic:'home:<키>',event:'rev',payload:{rev},private:false}]}`)로 신호를 보내야 열린 기기에 바로 반영된다(앱끼리는 저장 후 자동 신호). 새 배포는 창을 다시 볼 때·5분마다 확인해 '새 버전이 배포됐어요 · 새로고침' 안내(`core/app-version.ts`).
- 사진 반영 완료: 안방(마감·문·스위치·콘센트·에어컨 단자), 드레스룸(입구 문, 안방 욕실 문 위치, 대피공간, 흰 붙박이장, 스위치). 모두 `core/fixes.ts` `fixDressroomFromPhotos`로 기존 데이터에도 1회 보정.
- 사진 반영 완료(2026-12-14): 거실(우물천장, 타일 아트월 메모, 월패드·스위치·콘센트·TV/랜 단자, 안방 문 옆 스위치·온도조절기), 주방(서쪽 키큰장, 싱크대 길이, 아일랜드, 상부장, 동쪽 냉장고장 빈 칸 2개 + 유리 장식장, 콘센트), 다용도실(싱크대 끝 접이식 유리문 — 모델엔 `sliding`, 가스 계량기, 세탁기 수전). `fixLivingKitchenFromPhotos`(묶음별 첫 1회), 시작 시 `applyPhotoFixes`로 전체 적용.
- 작은방1(2026-12-14): 창 크기(창턱 550·높이 1650), 문 오른쪽 온도조절기·스위치, 서·동쪽 벽 콘센트(랜·TV 단자 포함) — `fixBed1FromPhotos`.
- 작은방2(2026-12-14): 붙박이장(문 옆~동쪽 벽, 흰 문 3짝·옆면 거울), 창(창턱 600·높이 1600), 온도조절기·스위치, 서·동쪽 벽 콘센트 — `fixBed2FromPhotos`.
- 미반영/확인 필요: 다른 방(욕실·현관) 사진, 주방 싱크대 시작 위치(후드 왼쪽 빈 벽 폭)·아일랜드 크기·냉장고장 칸 폭 실측, 우물천장 높이(3D 미표시), 다용도실 바닥 단차(모델 없음), 안방 남·서쪽 벽 콘센트, 드레스룸 끝 대피공간 앞 벽 꺾임, 설비 위치는 사진 원근 추정(±10~30cm).
- 사진 작업 규칙: 구조(문·벽)뿐 아니라 **보이는 콘센트·스위치·단자도 `fixtures`로 추가**. 불확실하면 추측하지 말고 사용자에게 확인. 기본 도면 스크립트 + fixes 보정 + 테스트 세트로.
- 가구: 사이트에는 가구 추가 기능이 없다(작성자가 추가). 사용자가 가진/살 가구는 `furniture/presets.ts`에 `mine: true`로 넣으면 가구 탭 '우리 가구 목록'에 표시. 누르면 화면 가운데에 놓기(편집 모드 전환), 이미 놓았으면 선택.
- 사용자 응답·UI는 항상 한국어. 개인정보(이메일, 호수) 노출 금지 — git 작성자는 noreply 주소.

- **프로젝트 이름은 '우리집'**(주소 비공개, 사용자 결정 — 예전 주소 형태 이름은 시작 시 자동 변경). 코드·문서에도 주소를 쓰지 말 것. 기본 도면 구조를 고치면 `core/fixes.ts` 보정으로 공유 도면에도 적용되게 할 것(시작 시 자동 보정 → 서버로 올라감). 공개 저장소이므로 호수·개인정보를 넣지 말 것.

## 향후 작업 후보
- NAS 동기화 어댑터 (`StorageAdapter` 구현: WebDAV/간단한 REST), 충돌 시 버전 비교
- PDF 내보내기, 실제 GLB 가구 파일 제작·등록(로더는 구현됨), 우물천장 3D 표시, 방위 표시
- 측정 결과 저장, 치수선(dimension line) 객체
