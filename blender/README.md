# 블렌더 장면 (homeplan-3d → Blender)

이 앱의 도면 데이터를 Blender 4.0 장면으로 옮긴 결과입니다. 웹 앱 빌드·배포와는 관계없는 폴더입니다.

## 파일
- `homeplan-3d-v2.blend` — 장면 (단위 m). 가구·가전은 '가구 모델 (원본)' 컬렉션(화면에서 제외)의 모델을 인스턴스로 배치 → 원본 모델 하나를 고치면 집 안과 비교 스튜디오에 같이 반영. 재질 이름은 `제품명_부위`.
- `renders/v2-01-aerial.png` 조감, `v2-02-top.png` 위에서, `v2-03-living.png` 거실 눈높이, `v2-04-kitchen.png` 주방 눈높이
- `renders/v2-closeup-NN-*.png` — 가구·가전 단독 렌더
- `scripts/`
  - `export_project.ts` → `project_v2.json` (기본 도면 + 사진 보정 + 실측, 앱과 같은 방식) — 여기에 주방 아일랜드·냉장고장 실측을 더함
  - `export_scene.ts` → `scene_v2.json` (앱의 벽 조각·문·창·설비 규칙으로 상자 목록 생성)
  - `furniture_models.py` — 가구 9개 + 삼성 가전 5개 모델. 함수마다 [치수]·[사진]·[메일]·[추정] 출처 주석
  - `build_blender_scene_v2.py` — 장면·렌더 생성
  - `furniture-exact.json` — 공유 도면의 가구 위치·크기, `appliances.json` — 가전 위치(추정)

## 다시 만들기
```
cd blender/scripts
node --experimental-transform-types --import ./register.mjs export_scene.ts ../../src project_v2.json furniture-exact.json scene_v2.json
blender -b -P build_blender_scene_v2.py -- scene_v2.json furniture-exact.json 출력폴더 --extra appliances.json --render --samples 128 [--only 파일이름 일부]
```

## 추정값
- 칼락스 위 드뢰나 상자 자리, 매트리스 색, 엘렌트 다리 색·유리문 위치, 침대 서랍 쪽, 소파 쿠션 두께, 의자 등판 곡률
- 냉장고장 위치(다용도실 문 옆 벽), 가전 위치 전부, 세탁건조기 크기(같은 계열 사양), 정수기·로봇청소기 스테이션 크기

## 비교안: 양문형 냉장고 RS80F64J3F
- 912×1786×716mm, 623L, 젠틀블랙, 얼음정수기 (판매 사이트 사양). 냉장고장 칸(폭 1060·깊이 620·높이 1900)에 넣은 렌더: `renders/v2-04-kitchen-rs80f.png`, `renders/v2-closeup-09-fridge-rs80f64j3f-rs80f.png`
- `blender -b -P build_blender_scene_v2.py -- scene_v2.json furniture-exact.json 출력폴더 --extra appliances_rs80f.json --render --only v2-04 --suffix -rs80f`

## 사이트 고화질 보기용 GLB
- `scripts/export_glb.py` → `public/models/<프리셋 키>.glb` 14개 (가구 9 + 가전 5). 절차적 질감은 평균 색으로 바꾸고, 면이 많은 부품은 줄여서 내보냄.
- 앱의 `src/furniture/models.ts` `MODEL_SPECS`에 등록 → 3D 품질을 '고화질'로 하면 이 모델로 보임 (기본 보기는 기존 모델).
- `blender -b -P export_glb.py -- furniture-exact.json appliances.json ../../public/models`
