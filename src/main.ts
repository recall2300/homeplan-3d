import './styles/main.css';
import { cloneProject, type Project } from './core/project';
import { applyPhotoFixes } from './core/fixes';
import { applyUserMeasurements } from './core/measurements';
import { planReconcile } from './core/measure-solver';
import { isNewVersion } from './core/app-version';
import { makeInviteLink, parseDefaultShare, parseInvite } from './storage/cloud';
import { createDefaultStorage } from './storage/storage';
import { alertDialog, toast } from './ui/dialogs';
import { App, loadDefaultProject } from './ui/app';

async function boot(): Promise<void> {
  const mount = document.getElementById('app')!;
  const { adapter, persistent } = createDefaultStorage();
  let project: Project | null = null;
  let loadError: string | null = null;
  const lastId = adapter.getLastOpenedId() ?? adapter.list()[0]?.id ?? null;
  if (lastId) {
    try {
      project = adapter.load(lastId);
    } catch (e) {
      loadError = (e as Error).message;
    }
  }
  if (!project) {
    project = loadDefaultProject();
    // 손상된 저장 데이터를 덮어쓰지 않도록 새 id 사용
    if (loadError) project.id = `prj_recovered_${Date.now().toString(36)}`;
    adapter.save(project);
  }
  const app = new App(mount, adapter, persistent, project);
  (window as unknown as { homeplan: App }).homeplan = app;
  app.normalizeForCompare = withAutoFixes;
  autoFixes(app);
  // 실시간 공유: 초대 링크(#join=…)로 열었으면 참여, 아니면 저장된 공유 설정으로 연결
  const invite = parseInvite(location.hash);
  if (invite) {
    // 주소창에서 키를 지움 (다시 열어도 묻지 않게, 화면 공유 시 노출 방지)
    history.replaceState(null, '', location.pathname + location.search);
    const joined = await app.joinCloud(makeInviteLink(location.href, invite));
    if (!joined) app.startCloudFromStorage();
  } else if (!app.startCloudFromStorage()) {
    // 초대 링크 없이 주소만으로 열어도 우리집 공유 도면에 바로 연결 (사용자 결정 2026-12-21, 공유 설정은 배포 시 주입)
    const def = parseDefaultShare(import.meta.env.VITE_HOME_SHARE as string | undefined);
    if (def) app.startCloud({ ...def, rev: 0, syncedFp: '' });
  }
  // 휴대폰 등에서 창을 켜 둔 채 다시 볼 때: 서버 최신본 확인 (실시간 신호가 끊겼을 수 있음)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && app.cloudActive) app.refreshCloud();
    if (!document.hidden) void checkForUpdate();
  });
  setInterval(() => {
    if (!document.hidden) void checkForUpdate();
  }, 5 * 60_000);
  if (loadError) {
    alertDialog(
      '저장된 프로젝트를 불러오지 못했습니다',
      `${loadError}\n\n기본 구조로 시작합니다. 손상된 데이터는 덮어쓰지 않고 새 프로젝트로 저장합니다.`,
    );
  }
  registerServiceWorker();
  requestPersistentStorage();
}

/** 서버 도면에 시작 시 자동 보정을 미리 적용한 사본 (비교용: 보정만 다르면 충돌로 보지 않음) */
function withAutoFixes(p: Project): Project {
  const c = cloneProject(p);
  applyPhotoFixes(c);
  applyUserMeasurements(c);
  planReconcile(c)?.apply(c);
  return c;
}

/**
 * 시작 시 자동 보정 (해당될 때만, 되돌리기 가능)
 * 1) 실제 집 사진으로 확인한 구조 보정 2) 도면과 다른 실측값·벽 밖으로 나간 문/창문 정리
 */
function autoFixes(app: App): void {
  const notes: string[] = [];
  const fixPreview = applyPhotoFixes(cloneProject(app.store.project));
  if (fixPreview.length) {
    app.store.commit('사진 기준 구조 보정', (p) => {
      applyPhotoFixes(p);
    });
    notes.push(`사진 기준 보정 ${fixPreview.length}건`);
    console.info('사진 기준 보정:', fixPreview.join(', '));
  }
  const measPreview = applyUserMeasurements(cloneProject(app.store.project));
  if (measPreview.length) {
    app.store.commit('실측값 반영', (p) => {
      applyUserMeasurements(p);
    });
    notes.push(`실측값 ${measPreview.length}건`);
    console.info('실측값 반영:', measPreview.join(', '));
  }
  const rec = planReconcile(app.store.project);
  if (rec) {
    app.store.commit('실측값 자동 반영', (p) => rec.apply(p));
    notes.push(rec.summary.join(' · '));
  }
  if (notes.length) {
    const steps = notes.length;
    toast(`${notes.join(' · ')}을 적용했습니다`, 6000, {
      label: '되돌리기',
      run: () => {
        for (let i = 0; i < steps; i++) app.store.undo();
      },
    });
  }
}

/** 브라우저가 저장 공간이 부족할 때 이 사이트 데이터를 임의로 지우지 않도록 요청 (지원 브라우저만, 실패해도 무시) */
function requestPersistentStorage(): void {
  try {
    navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    /* 미지원 */
  }
}

/** PWA 오프라인 지원: HTTPS 또는 localhost 에서만 동작 (일반 LAN http 접속에서는 등록되지 않음) */
/** 새 배포가 있으면 새로고침 안내 (한 번만). 도면은 자동 저장·실시간 공유라 새로고침해도 잃지 않음 */
let updateNotified = false;
async function checkForUpdate(): Promise<void> {
  if (!import.meta.env.PROD || updateNotified || !navigator.onLine) return;
  const cur = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/index-"]')?.src ?? null;
  try {
    const res = await fetch('./index.html', { cache: 'no-store' });
    if (!res.ok || !isNewVersion(cur, await res.text()) || updateNotified) return;
    updateNotified = true;
    toast('새 버전이 배포됐어요', 20_000, { label: '새로고침', run: () => location.reload() });
  } catch {
    /* 오프라인 등: 다음에 다시 확인 */
  }
}

function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('서비스 워커 등록 실패', e));
}

boot();
