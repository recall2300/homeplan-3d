import './styles/main.css';
import type { Project } from './core/project';
import { fetchSharedProject } from './storage/shared';
import { createDefaultStorage } from './storage/storage';
import { alertDialog } from './ui/dialogs';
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
  if (!project && !loadError) {
    // 처음 방문: 배포된 공유본이 있으면 그것으로 시작
    project = await fetchSharedProject();
    if (project) adapter.save(project);
  }
  if (!project) {
    project = loadDefaultProject();
    // 손상된 저장 데이터를 덮어쓰지 않도록 새 id 사용
    if (loadError) project.id = `prj_recovered_${Date.now().toString(36)}`;
    adapter.save(project);
  }
  const app = new App(mount, adapter, persistent, project);
  (window as unknown as { homeplan: App }).homeplan = app;
  if (loadError) {
    alertDialog(
      '저장된 프로젝트를 불러오지 못했습니다',
      `${loadError}\n\n기본 구조로 시작합니다. 손상된 데이터는 덮어쓰지 않고 새 프로젝트로 저장합니다.`,
    );
  }
  registerServiceWorker();
}

/** PWA 오프라인 지원: HTTPS 또는 localhost 에서만 동작 (일반 LAN http 접속에서는 등록되지 않음) */
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('서비스 워커 등록 실패', e));
}

boot();
