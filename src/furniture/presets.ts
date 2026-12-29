/** 기본 가구 프리셋 (일반적인 시판 제품 기준 대략적인 치수, mm) */
export interface FurniturePreset {
  key: string;
  name: string;
  category: '거실' | '침실' | '주방' | '서재' | '가전' | '기타';
  w: number;
  d: number;
  h: number;
  z?: number;
  color: string;
  clearanceCheck?: boolean;
  /** 다른 가구를 올리는 받침 높이 (헤드보드처럼 전체 높이와 다를 때) */
  supportHeight?: number;
  /** 이 프리셋 위에 올려 쓰는 가구면 받침 프리셋 키 목록 (충돌 예외) */
  stacksOn?: string[];
  /** 실제로 가진(살) 가구: 가구 탭 '우리 가구' 목록에 표시 */
  mine?: boolean;
}

export const PRESETS: FurniturePreset[] = [
  { key: 'sofa', name: '소파 (3인)', category: '거실', w: 2100, d: 900, h: 850, color: '#8a9bb0' },
  { key: 'sofa-table', name: '소파 테이블', category: '거실', w: 1100, d: 550, h: 400, color: '#b9926b' },
  { key: 'tv', name: 'TV (65인치)', category: '거실', w: 1450, d: 80, h: 840, z: 500, color: '#2b2b2b' },
  { key: 'tv-stand', name: 'TV장', category: '거실', w: 1800, d: 400, h: 450, color: '#c8b49a' },
  { key: 'bed-queen', name: '퀸 침대', category: '침실', w: 1500, d: 2000, h: 450, color: '#d9cbb6' },
  { key: 'bed-king', name: '킹 침대', category: '침실', w: 1600, d: 2000, h: 450, color: '#d9cbb6' },
  { key: 'bed-frame', name: '침대 프레임 (퀸)', category: '침실', w: 1600, d: 2150, h: 250, color: '#a07c5a' },
  { key: 'mattress-king', name: '매트리스 (킹, 지누스 얼티마 30cm)', category: '침실', w: 1650, d: 2000, h: 300, color: '#f1ece2', mine: true, stacksOn: ['bed-poem-king', 'bed-frame', 'bed-king'] },
  { key: 'tv-qnf95-75', name: 'TV 75인치 (삼성 Neo QLED QNF95 KQ75QNF95AFXKR, 스탠드형)', category: '거실', w: 1670, d: 301, h: 1017, z: 0, color: '#2b2b2b', mine: true, stacksOn: ['tvstand-legato-candidate', 'tvstand-superhome-candidate', 'tv-stand'] },
  { key: 'chair-livart-technic', name: '사무용 의자 (리바트하움 뉴 테크닉, 블랙)', category: '서재', w: 690, d: 565, h: 1215, color: '#3a3d42', mine: true },
  { key: 'kallax-4x3', name: '선반 (이케아 칼락스 4×3 + 하부프레임, 드뢰나 수납함 4개)', category: '서재', w: 1470, d: 390, h: 1290, color: '#f4f4f2', mine: true },
  { key: 'desk-utespelare', name: '게이밍 책상 (이케아 우테스펠라레 160×80)', category: '서재', w: 1600, d: 800, h: 750, color: '#d9cdb8', mine: true },
  { key: 'fridge-rm70f63r2w', name: '냉장고 (삼성 비스포크 AI 키친핏 Max 4도어 640L RM70F63R2W, 클린화이트)', category: '가전', w: 912, d: 697, h: 1853, color: '#f1f0ec', mine: true },
  { key: 'washer-combo-wd90h25', name: '세탁건조기 (삼성 비스포크 AI 콤보 25/20kg WD90H25AHTN1, 실버스틸, 수납함 포함)', category: '가전', w: 686, d: 875, h: 1110, color: '#a9adb0', mine: true },
  { key: 'purifier-rwp70f15', name: '정수기 (삼성 비스포크 AI 냉온정 RWP70F15BNWF)', category: '가전', w: 170, d: 480, h: 500, color: '#f3f2ee', mine: true, clearanceCheck: false },
  { key: 'induction-nz63db607', name: '인덕션 (삼성 비스포크 AI 3구 NZ63DB607CFH, 글램화이트)', category: '가전', w: 590, d: 520, h: 10, color: '#ecebe7', mine: true, clearanceCheck: false },
  { key: 'airdresser-df90h24r5c', name: '에어드레서 (삼성 비스포크 AI 대용량 5~9벌 DF90H24R5C, 크리스탈 미러)', category: '가전', w: 595, d: 595, h: 1960, color: '#b8bdc2', mine: true },
  { key: 'robot-steam-ultra', name: '로봇청소기 (삼성 비스포크 AI 스팀, 스테이션 + 본체)', category: '가전', w: 444, d: 510, h: 520, color: '#e9e9e6', mine: true, clearanceCheck: false },
  { key: 'bed-poem-king', name: '침대 프레임 (한샘 포엠 호텔침대 킹 기본형+서랍, 내추럴오크)', category: '침실', w: 1650, d: 2147, h: 912, color: '#c9a578', mine: true, supportHeight: 245 },
  { key: 'tvstand-legato-candidate', name: '[후보] 거실장 (일룸 레가토 2000폭 AV장, 다크우드+그레이매트, 권장하중 50kg)', category: '거실', w: 2000, d: 411, h: 400, color: '#4a3428', mine: true },
  { key: 'tvstand-superhome-candidate', name: '[후보] 거실장 (슈퍼홈 그란데W 2000, 월넛, 하중 미표기)', category: '거실', w: 1996, d: 420, h: 420, color: '#5d4030', mine: true },
  { key: 'sofa-jesto-4', name: '4인 소파 (까사미아 벨로씨 제스토, 앰버브라운)', category: '거실', w: 2700, d: 920, h: 780, color: '#975535', mine: true },
  { key: 'sofa-kivik', name: '3인 소파 (이케아 쉬비크, 그란/봄스타드 블랙 가죽)', category: '거실', w: 2280, d: 950, h: 830, color: '#1f1f21', mine: true },
  { key: 'table-stockholm', name: '커피테이블 (이케아 스톡홀름 180×59, 호두나무무늬목)', category: '거실', w: 1800, d: 590, h: 400, color: '#6b4a33', mine: true },
  { key: 'sofa-pave-cloud-3-white', name: '3인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 웜화이트)', category: '거실', w: 2100, d: 1050, h: 760, color: '#e6ded0', mine: true },
  { key: 'sofa-pave-cloud-3-black', name: '3인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 매트블랙)', category: '거실', w: 2100, d: 1050, h: 760, color: '#262627', mine: true },
  { key: 'sofa-pave-cloud-3-tan', name: '3인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 탠브라운)', category: '거실', w: 2100, d: 1050, h: 760, color: '#8d5532', mine: true },
  { key: 'sofa-pave-cloud-4-white', name: '4인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 웜화이트)', category: '거실', w: 2850, d: 1050, h: 760, color: '#e6ded0', mine: true },
  { key: 'sofa-pave-cloud-4-black', name: '4인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 매트블랙)', category: '거실', w: 2850, d: 1050, h: 760, color: '#262627', mine: true },
  { key: 'sofa-pave-cloud-4-tan', name: '4인 소파 (오늘의집 레이어 페이브 클라우드 천연가죽, 탠브라운)', category: '거실', w: 2850, d: 1050, h: 760, color: '#8d5532', mine: true },
  { key: 'sofa-landskrona', name: '3인 소파 (이케아 란스크로나, 다크베이지)', category: '거실', w: 2040, d: 890, h: 780, color: '#a8917d', mine: true },
  { key: 'mattress', name: '매트리스 (퀸)', category: '침실', w: 1500, d: 2000, h: 250, color: '#f1ece2' },
  { key: 'desk', name: '컴퓨터 책상', category: '서재', w: 1400, d: 700, h: 730, color: '#c9a77c' },
  { key: 'chair', name: '의자', category: '서재', w: 600, d: 600, h: 1100, color: '#555c66', clearanceCheck: false },
  { key: 'bookshelf', name: '책장', category: '서재', w: 800, d: 300, h: 1800, color: '#b48c64' },
  { key: 'dining-table', name: '식탁 (4인)', category: '주방', w: 1400, d: 800, h: 750, color: '#b98a5e' },
  { key: 'dining-chair', name: '식탁 의자', category: '주방', w: 450, d: 500, h: 850, color: '#8c6a4c', clearanceCheck: false },
  { key: 'drawer', name: '서랍장', category: '침실', w: 1000, d: 450, h: 900, color: '#c2a585' },
  { key: 'wardrobe', name: '옷장', category: '침실', w: 1200, d: 600, h: 2100, color: '#d2c3ae' },
  { key: 'fridge', name: '냉장고 (양문형)', category: '가전', w: 915, d: 930, h: 1800, color: '#c7ccd1' },
  { key: 'washer', name: '세탁기', category: '가전', w: 690, d: 800, h: 1000, color: '#e4e7ea' },
  { key: 'dryer', name: '건조기', category: '가전', w: 690, d: 800, h: 1000, color: '#dfe2e6' },
  { key: 'robot-vacuum', name: '로봇청소기 (스테이션)', category: '가전', w: 450, d: 500, h: 550, color: '#3d4047', clearanceCheck: false },
  { key: 'custom', name: '사용자 정의 가구', category: '기타', w: 1000, d: 600, h: 800, color: '#9aa7a0' },
];

/** 우리 가구 (도면에 아직 놓지 않은 것 포함) */
export const MY_FURNITURE: FurniturePreset[] = PRESETS.filter((p) => p.mine);
