import './styles/main.css';
import { cloneProject, type Project } from './core/project';
import { applyPhotoFixes } from './core/fixes';
import { applyUserMeasurements } from './core/measurements';
import { planReconcile } from './core/measure-solver';
import { browserKV, decideShared, fetchSharedProject, projectFingerprint, readSharedMeta, writeSharedMeta } from './storage/shared';
import { makeInviteLink, parseInvite, readCloudConfig } from './storage/cloud';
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
  // - 처음 여는 기기: 공유본을 기다렸다가 그것으로 시작
  // - 저장된 도면이 있으면: 바로 화면을 띄우고 공유본은 뒤에서 확인 (첫 화면 지연 없음)
  const kv = browserKV();
  // 실시간 공유: 초대 링크(#join=…)로 열었거나 이미 참여 중이면 공유본(정적 파일) 확인은 하지 않음
  const invite = parseInvite(location.hash);
  const cloudOn = !!invite || !!readCloudConfig(kv);
  const sharedPromise = loadError || cloudOn ? Promise.resolve(null) : fetchSharedProject();
  let sharedHandled = !!loadError || cloudOn;
  let firstShared: Project | null = null;
  if (!project && !loadError) {
    sharedHandled = true;
    const shared = await sharedPromise;
    if (shared && decideShared(null, shared, readSharedMeta(kv)) === 'use-shared') {
      project = shared;
      firstShared = cloneProject(shared);
      adapter.save(shared);
    }
  }
  if (!project) {
    project = loadDefaultProject();
    // 손상된 저장 데이터를 덮어쓰지 않도록 새 id 사용
    if (loadError) project.id = `prj_recovered_${Date.now().toString(36)}`;
    adapter.save(project);
  }
  // 공유본 판단은 자동 보정 전 상태(저장돼 있던 그대로)로
  const loaded = sharedHandled ? null : cloneProject(project);
  const app = new App(mount, adapter, persistent, project);
  (window as unknown as { homeplan: App }).homeplan = app;
  // 공유본을 받은 뒤 자동 보정까지 끝난 상태를 기준으로 기록
  // (그래야 다음 공유본이 나왔을 때 '사용자가 고친 것'으로 오해하지 않고 조용히 업데이트)
  const afterShared = (shared: Project) => {
    autoFixes(app);
    writeSharedMeta(kv, shared, app.store.project);
  };
  app.onSharedReplaced = afterShared;
  app.normalizeForCompare = withAutoFixes;
  if (firstShared) afterShared(firstShared);
  else autoFixes(app);
  if (invite) {
    // 주소창에서 키를 지움 (다시 열어도 묻지 않게, 화면 공유 시 노출 방지)
    history.replaceState(null, '', location.pathname + location.search);
    const joined = await app.joinCloud(makeInviteLink(location.href, invite));
    if (!joined) app.startCloudFromStorage();
  } else {
    app.startCloudFromStorage();
  }
  // 휴대폰 등에서 창을 켜 둔 채 다시 볼 때: 새 도면이 올라왔는지 확인 (최대 2분에 한 번)
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && app.cloudActive) return app.refreshCloud();
    if (document.hidden || Date.now() - lastCheck < 120_000) return;
    lastCheck = Date.now();
    app.updateFromShared(false);
  });
  if (loadError) {
    alertDialog(
      '저장된 프로젝트를 불러오지 못했습니다',
      `${loadError}\n\n기본 구조로 시작합니다. 손상된 데이터는 덮어쓰지 않고 새 프로젝트로 저장합니다.`,
    );
  }
  const shared = loaded ? await sharedPromise : null;
  const decision = shared && loaded ? decideShared(loaded, shared, readSharedMeta(kv)) : 'keep';
  // 받을 공유본에 같은 자동 보정을 적용하면 지금 도면과 같다면 → 이미 최신 (묻지 않음)
  const sameAfterFixes = shared ? projectFingerprint(withAutoFixes(shared)) === projectFingerprint(app.store.project) : false;
  if (shared && sameAfterFixes) {
    writeSharedMeta(kv, shared, app.store.project);
  } else if (shared && decision === 'use-shared') {
    app.replaceWithShared(shared, true);
    afterShared(shared);
  } else if (shared && decision === 'keep' && loaded && loaded.id !== shared.id && projectFingerprint(loaded) !== projectFingerprint(shared)) {
    // 다른 프로젝트를 열고 있음: 최신 도면이 있다고만 알림
    toast('작성자가 올린 최신 도면이 있습니다', 8000, { label: '받기', run: () => app.updateFromShared(true) });
  } else if (shared && decision === 'ask') {
    const ok = await confirmDialog(
      '새 공유본이 있습니다',
      `작성자가 "${shared.info.name}"을(를) 새로 올렸습니다.\n이 브라우저에서 고친 내용은 사라집니다. 최신 공유본으로 바꿀까요?\n(필요하면 먼저 메뉴 → JSON 저장으로 백업하세요)`,
      '최신으로 바꾸기',
      false,
      '내 것 유지',
    );
    if (ok) {
      app.replaceWithShared(shared);
      afterShared(shared);
    } else {
      writeSharedMeta(kv, shared, null);
    }
  }
  registerServiceWorker();
  requestPersistentStorage();
}

/** 공유본에 시작 시 자동 보정을 미리 적용한 사본 (비교용) */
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
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('서비스 워커 등록 실패', e));
}

boot();
