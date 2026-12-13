import './styles/main.css';
import { cloneProject, type Project } from './core/project';
import { fixDressroomFromPhotos } from './core/fixes';
import { planReconcile } from './core/measure-solver';
import { browserKV, decideShared, fetchSharedProject, readSharedMeta, writeSharedMeta } from './storage/shared';
import { createDefaultStorage } from './storage/storage';
import { alertDialog, confirmDialog, toast } from './ui/dialogs';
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
  // 배포된 공유본(작성자가 올린 최신 배치) 확인
  const kv = browserKV();
  let askShared: Project | null = null;
  if (!loadError) {
    const shared = await fetchSharedProject();
    if (shared) {
      const decision = decideShared(project, shared, readSharedMeta(kv));
      if (decision === 'use-shared') {
        project = shared;
        adapter.save(shared);
        writeSharedMeta(kv, shared, shared);
      } else if (decision === 'ask') {
        askShared = shared;
      }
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
  // 실제 집 사진으로 확인한 구조 보정 (해당될 때만 1회, 되돌리기 가능)
  const fixPreview = fixDressroomFromPhotos(cloneProject(app.store.project));
  if (fixPreview.length) {
    app.store.commit('사진 기준 구조 보정', (p) => {
      fixDressroomFromPhotos(p);
    });
    toast(`사진 기준으로 구조를 고쳤습니다: ${fixPreview.join(', ')} (되돌리기 Ctrl+Z)`, 7000);
  }
  if (loadError) {
    alertDialog(
      '저장된 프로젝트를 불러오지 못했습니다',
      `${loadError}\n\n기본 구조로 시작합니다. 손상된 데이터는 덮어쓰지 않고 새 프로젝트로 저장합니다.`,
    );
  }
  if (askShared) {
    const shared = askShared;
    const ok = await confirmDialog(
      '새 공유본이 있습니다',
      `작성자가 "${shared.info.name}"을(를) 새로 올렸습니다.\n이 브라우저에서 고친 내용은 사라집니다. 최신 공유본으로 바꿀까요?\n(필요하면 먼저 메뉴 → JSON 저장으로 백업하세요)`,
      '최신으로 바꾸기',
      false,
      '내 것 유지',
    );
    if (ok) {
      app.replaceWithShared(shared);
    } else {
      writeSharedMeta(kv, shared, null);
    }
  }
  // 도면과 다른 실측값·벽 밖으로 나간 문/창문 자동 정리 (되돌리기 가능)
  const rec = planReconcile(app.store.project);
  if (rec) {
    app.store.commit('실측값 자동 반영', (p) => rec.apply(p));
    setTimeout(() => toast(`${rec.summary.join(' · ')} (되돌리기 Ctrl+Z)`, 6000), fixPreview.length ? 7200 : 0);
  }
  registerServiceWorker();
  requestPersistentStorage();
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
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('서비스 워커 등록 실패', e));
}

boot();
