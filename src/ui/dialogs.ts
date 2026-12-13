/** 모달 대화상자 (alert/confirm/영향 미리보기) */
import type { Impact } from '../core/constraints';
import { h } from './dom';

function modal(title: string, body: HTMLElement, buttons: { label: string; primary?: boolean; danger?: boolean; value: string }[]): Promise<string> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const close = (v: string) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      prevFocus?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close('cancel');
      }
    };
    const btnEls = buttons.map((b) =>
      h('button', { type: 'button', class: `btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}`, onclick: () => close(b.value) }, b.label),
    );
    const overlay = h(
      'div',
      { class: 'modal-overlay', onclick: (e: Event) => e.target === overlay && close('cancel') },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), body, h('div', { class: 'modal-actions' }, ...btnEls)),
    );
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    (btnEls.find((_, i) => buttons[i].primary) ?? btnEls[0])?.focus();
  });
}

export async function alertDialog(title: string, message: string): Promise<void> {
  await modal(title, h('div', { class: 'modal-body pre' }, message), [{ label: '확인', primary: true, value: 'ok' }]);
}

export async function confirmDialog(title: string, message: string, okLabel = '확인', danger = false, cancelLabel = '취소'): Promise<boolean> {
  const r = await modal(title, h('div', { class: 'modal-body pre' }, message), [
    { label: cancelLabel, value: 'cancel' },
    { label: okLabel, primary: !danger, danger, value: 'ok' },
  ]);
  return r === 'ok';
}

export async function promptDialog(title: string, label: string, value: string): Promise<string | null> {
  const input = h('input', { type: 'text', value, class: 'full' }) as HTMLInputElement;
  const body = h('div', { class: 'modal-body' }, h('label', { class: 'field col' }, h('span', null, label), input));
  setTimeout(() => input.select(), 0);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (body.closest('.modal')?.querySelector('.btn.primary') as HTMLButtonElement)?.click();
  });
  const r = await modal(title, body, [
    { label: '취소', value: 'cancel' },
    { label: '확인', primary: true, value: 'ok' },
  ]);
  return r === 'ok' ? input.value : null;
}

const f = (n: number) => Math.round(n).toLocaleString('ko-KR');

/** 구조 변경 영향 미리보기 → 적용 여부 */
export async function impactDialog(title: string, impact: Impact, wallName: (id: string) => string): Promise<boolean> {
  const body = h('div', { class: 'modal-body impact' });
  body.append(h('p', null, `이동하는 꼭짓점 ${impact.movedVertices}개`));
  if (impact.walls.length) {
    body.append(
      h('h4', null, `길이가 바뀌는 벽 ${impact.walls.length}개`),
      h(
        'ul',
        null,
        ...impact.walls.slice(0, 20).map((w) =>
          h('li', { class: w.measured ? 'warn' : '' }, `${wallName(w.id)}: ${f(w.before)} → ${f(w.after)} mm${w.measured ? ' (실측 완료 값!)' : ''}`),
        ),
        impact.walls.length > 20 ? h('li', null, `… 외 ${impact.walls.length - 20}개`) : null,
      ),
    );
  }
  if (impact.rooms.length) {
    body.append(
      h('h4', null, `영향 받는 방 ${impact.rooms.length}개`),
      h(
        'ul',
        null,
        ...impact.rooms.map((r) =>
          h(
            'li',
            null,
            `${r.name}: ${f(r.widthBefore)}×${f(r.depthBefore)} → ${f(r.widthAfter)}×${f(r.depthAfter)} mm, ${r.areaBefore.toFixed(2)} → ${r.areaAfter.toFixed(2)}㎡`,
          ),
        ),
      ),
    );
  }
  if (impact.conflicts.length) {
    body.append(
      h('h4', { class: 'warn' }, `⚠ 충돌/경고 ${impact.conflicts.length}개 (자동 수정하지 않음)`),
      h('ul', null, ...impact.conflicts.map((c) => h('li', { class: 'warn' }, c.message))),
    );
  }
  if (!impact.walls.length && !impact.rooms.length) body.append(h('p', null, '변경 사항이 없습니다.'));
  const r = await modal(title, body, [
    { label: '취소', value: 'cancel' },
    { label: impact.conflicts.length ? '경고 무시하고 적용' : '적용', primary: true, value: 'ok' },
  ]);
  return r === 'ok';
}

export function toast(message: string, ms = 2200, action?: { label: string; run: () => void }): void {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = h('div', { class: 'toast-host', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const t = h('div', { class: 'toast' }, h('span', { class: 'toast-msg' }, message));
  const remove = () => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 180);
  };
  if (action) {
    t.append(
      h('button', {
        type: 'button',
        class: 'toast-act',
        onclick: () => {
          action.run();
          remove();
        },
      }, action.label),
    );
  }
  host.append(t);
  setTimeout(remove, ms);
}
