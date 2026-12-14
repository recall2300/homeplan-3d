/** 왼쪽 패널: 공간 / 가구 / 설비 / 경고 목록 (모바일에서는 시트) */
import type { Vec2 } from '../core/geometry';
import { m2ToPyeong } from '../core/geometry';
import {
  activeScenario,
  FIXTURE_TYPE_LABEL,
  type Fixture,
  type FixtureType,
  ROOM_TYPE_LABEL,
  uid,
} from '../core/project';
import { MY_FURNITURE } from '../furniture/presets';
import { createFurniture } from '../models/furniture';
import { roomAreaM2, roomAt } from '../models/room';
import { confirmDialog, promptDialog } from './dialogs';
import { clear, h, icon, put } from './dom';
import { button, fold, select } from './fields';
import type { InspectorCtx } from './inspector';

export interface SidebarCtx extends InspectorCtx {
  viewCenter(): Vec2;
  closePanels(): void;
  updateShared(): void;
}

type Tab = 'rooms' | 'furniture' | 'fixtures' | 'issues';

export class Sidebar {
  readonly el: HTMLElement;
  private tab: Tab = 'rooms';
  private tabsEl: HTMLElement;
  private summaryEl: HTMLElement;
  private body: HTMLElement;

  constructor(private readonly ctx: SidebarCtx) {
    this.summaryEl = h('div', { class: 'side-summary' });
    this.tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    this.body = h('div', { class: 'side-body' });
    const head = h(
      'div',
      { class: 'side-head' },
      h('h2', null, '목록'),
      button(icon('close'), () => ctx.store.setUI({ panel: 'none' }), { class: 'icon-btn', title: '닫기', 'aria-label': '목록 닫기' }),
    );
    this.el = h('nav', { class: 'sidebar', 'aria-label': '목록' }, head, this.summaryEl, this.tabsEl, this.body);
  }

  setTab(t: Tab): void {
    this.tab = t;
    this.render();
  }

  render(): void {
    const tabs: [Tab, string][] = [
      ['rooms', '공간'],
      ['furniture', '가구'],
      ['fixtures', '설비'],
      ['issues', '경고'],
    ];
    this.renderSummary();
    clear(this.tabsEl);
    const issueCount = this.ctx.validation().issues.length / 1 + this.ctx.structureIssues().length;
    for (const [k, label] of tabs) {
      this.tabsEl.append(
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: `tab${this.tab === k ? ' active' : ''}`,
            'aria-selected': String(this.tab === k),
            onclick: () => this.setTab(k),
          },
          label,
          k === 'issues' && issueCount ? h('span', { class: 'badge' }, String(issueCount)) : null,
        ),
      );
    }
    clear(this.body);
    if (this.tab === 'rooms') this.renderRooms();
    else if (this.tab === 'furniture') this.renderFurniture();
    else if (this.tab === 'fixtures') this.renderFixtures();
    else this.renderIssues();
  }

  /** 집 전체 요약 (면적·방 수·천장 높이) */
  private renderSummary(): void {
    const p = this.ctx.store.project;
    const total = p.rooms.reduce((a, r) => a + roomAreaM2(p, r), 0);
    // 천장: 방별 값의 범위 (실측 방이 있으면 함께 반영)
    const chs = p.rooms.map((r) => r.ceilingHeight);
    const lo = Math.min(...chs.map((c) => c.value));
    const hi = Math.max(...chs.map((c) => c.value));
    const allMeasured = chs.length > 0 && chs.every((c) => c.status === 'measured');
    const chText = lo === hi ? (lo / 1000).toFixed(2) : `${(lo / 1000).toFixed(2)}~${(hi / 1000).toFixed(2)}`;
    clear(this.summaryEl);
    put(
      this.summaryEl,
      h('div', { class: 'sum-label' }, '실내 면적'),
      h('div', { class: 'sum-big' }, h('b', null, total.toFixed(1)), h('span', null, '㎡'), h('em', null, `${m2ToPyeong(total).toFixed(1)}평`)),
      h(
        'div',
        { class: 'sum-stats' },
        h('div', null, h('b', null, String(p.rooms.length)), h('span', null, '공간')),
        h('div', { title: allMeasured ? '모든 방 실측' : '실측한 방과 추정값이 섞여 있음' }, h('b', { class: lo === hi ? '' : 'narrow' }, chText), h('span', null, `천장 m${allMeasured ? '' : ' · 일부 추정'}`)),
        h('div', null, h('b', null, String(activeScenario(p).furniture.length)), h('span', null, '가구')),
      ),
      button(h('span', null, icon('refresh', 16), '최신 도면 받기'), () => this.ctx.updateShared(), {
        class: 'btn sum-update',
        title: '작성자가 올린 최신 도면(실측값 포함)으로 바꿉니다',
      }),
    );
  }

  private renderRooms(): void {
    const { store } = this.ctx;
    const p = store.project;
    const sel = store.selection;
    const list = h('ul', { class: 'item-list' });
    for (const r of p.rooms) {
      const a = roomAreaM2(p, r);
      list.append(
        h(
          'li',
          null,
          h(
            'button',
            {
              type: 'button',
              class: `item${sel?.kind === 'room' && sel.id === r.id ? ' active' : ''}`,
              onclick: () => {
                store.select({ kind: 'room', id: r.id });
                this.ctx.closePanels();
              },
            },
            h('span', { class: `type-dot rt-${r.type}`, title: ROOM_TYPE_LABEL[r.type] }),
            h('span', { class: 'item-name' }, r.name),
            h('span', { class: 'item-sub num' }, `${a.toFixed(1)}㎡`, h('small', null, ` ${m2ToPyeong(a).toFixed(1)}평`)),
          ),
        ),
      );
    }
    const focus = store.ui.focusRoomId;
    put(
      this.body,
      list,
      focus ? button('3D 방 집중 해제', () => this.ctx.focusRoom(null), { class: 'btn full' }) : null,
      h('p', { class: 'side-foot' }, '방을 누르면 치수·천장 높이를 볼 수 있습니다. 치수 뒤 * 는 추정, ? 는 미측정.'),
    );
  }

  private renderFurniture(): void {
    const { store } = this.ctx;
    const p = store.project;
    const sc = activeScenario(p);
    const sel = store.selection;
    // 시나리오
    const scSel = select(sc.id, p.scenarios.map((s) => [s.id, `${s.name} (${s.furniture.length})`] as [string, string]), (id) => {
      store.commit('시나리오 전환', (pp) => (pp.activeScenarioId = id));
      store.select(null);
    });
    const scenarioBox = h(
      'div',
      { class: 'scenario' },
      h('label', { class: 'field col' }, h('span', { class: 'field-label' }, '배치 시나리오'), scSel),
      h(
        'div',
        { class: 'btn-row' },
        button('새 안', async () => {
          const name = await promptDialog('새 시나리오', '이름', `${String.fromCharCode(65 + p.scenarios.length)}안`);
          if (!name) return;
          store.commit('시나리오 추가', (pp) => {
            const id = uid('sc');
            pp.scenarios.push({ id, name, furniture: [] });
            pp.activeScenarioId = id;
          });
        }),
        button('복제', () => {
          store.commit('시나리오 복제', (pp) => {
            const cur = activeScenario(pp);
            const id = uid('sc');
            const idMap = new Map<string, string>();
            const furniture = cur.furniture.map((f) => {
              const nid = uid('f');
              idMap.set(f.id, nid);
              return { ...JSON.parse(JSON.stringify(f)), id: nid };
            });
            for (const f of furniture) f.ignoreCollisionWith = f.ignoreCollisionWith.map((x: string) => idMap.get(x) ?? x);
            pp.scenarios.push({ id, name: `${cur.name} 복사`, furniture });
            pp.activeScenarioId = id;
          });
        }),
        button('이름', async () => {
          const name = await promptDialog('시나리오 이름 변경', '이름', sc.name);
          if (name) store.commit('시나리오 이름', (pp) => (activeScenario(pp).name = name));
        }),
        button('삭제', async () => {
          if (p.scenarios.length <= 1) return;
          if (!(await confirmDialog('시나리오 삭제', `"${sc.name}" 시나리오와 가구 ${sc.furniture.length}개를 삭제할까요?`, '삭제', true))) return;
          store.commit('시나리오 삭제', (pp) => {
            pp.scenarios = pp.scenarios.filter((s) => s.id !== sc.id);
            pp.activeScenarioId = pp.scenarios[0].id;
          });
          store.select(null);
        }, { class: 'btn danger', disabled: p.scenarios.length <= 1 }),
      ),
    );

    const list = h('ul', { class: 'item-list' });
    for (const f of sc.furniture) {
      const issues = this.ctx.validation().byFurniture.get(f.id) ?? [];
      list.append(
        h(
          'li',
          null,
          h(
            'button',
            {
              type: 'button',
              class: `item${sel?.kind === 'furniture' && sel.id === f.id ? ' active' : ''}`,
              onclick: () => {
                store.select({ kind: 'furniture', id: f.id });
                this.ctx.closePanels();
              },
            },
            h('span', { class: 'swatch', style: `background:${f.color}` }),
            h('span', { class: 'item-name' }, f.name, f.locked ? ' 🔒' : '', issues.length ? h('span', { class: issues.some((i) => i.severity === 'error') ? 'dot err' : 'dot warn' }) : null),
            h('span', { class: 'item-sub' }, `${f.w}×${f.d}×${f.h}`),
          ),
        ),
      );
    }
    const simple = p.scenarios.length <= 1 && sc.furniture.length === 0;
    this.body.append(
      simple ? fold('배치안 관리', scenarioBox) : scenarioBox,
      h('h3', { class: 'side-h' }, `배치된 가구 (${sc.furniture.length})`),
      sc.furniture.length ? list : h('p', { class: 'muted' }, '아직 가구가 없습니다. 가구는 작성자가 사진을 보고 추가합니다.'),
      h('h3', { class: 'side-h' }, `우리 가구 목록 (${MY_FURNITURE.length})`),
      h('p', { class: 'muted small' }, '가지고 있거나 살 가구입니다. 누르면 지금 보이는 평면도 가운데에 놓입니다. 놓은 뒤 끌어서 옮기고, R 키나 속성 카드에서 돌릴 수 있습니다.'),
      h(
        'ul',
        { class: 'item-list' },
        ...MY_FURNITURE.map((pr) => {
          const placed = sc.furniture.find((f) => f.presetKey === pr.key);
          return h(
            'li',
            null,
            h(
              'button',
              {
                type: 'button',
                class: 'item',
                title: placed ? '도면에서 이 가구 선택' : '도면에 놓기',
                onclick: () => {
                  if (placed) {
                    store.select({ kind: 'furniture', id: placed.id });
                  } else {
                    const c = this.ctx.viewCenter();
                    const f = createFurniture(pr, Math.round(c.x / 50) * 50, Math.round(c.y / 50) * 50);
                    store.commit(`${pr.name} 놓기`, (pp) => activeScenario(pp).furniture.push(f));
                    store.setUI({ mode: 'edit' });
                    store.select({ kind: 'furniture', id: f.id });
                  }
                  this.ctx.closePanels();
                },
              },
              h('span', { class: 'swatch', style: `background:${pr.color}` }),
              h('span', { class: 'item-name' }, pr.name),
              h('span', { class: 'item-sub' }, placed ? '놓음 · 선택' : `${pr.w}×${pr.d}×${pr.h} · 놓기`),
            ),
          );
        }),
      ),
    );
  }

  private renderFixtures(): void {
    const { store } = this.ctx;
    const p = store.project;
    const sel = store.selection;
    let addType: FixtureType = 'outlet';
    const typeSel = select(addType, FIXTURE_TYPE_LABEL, (v) => (addType = v));
    const add = button('추가', () => {
      const c = this.ctx.viewCenter();
      const small = ['outlet', 'lan', 'switch'].includes(addType);
      const dims: Record<FixtureType, [number, number, number, number]> = {
        outlet: [120, 40, 80, 300],
        lan: [120, 40, 80, 300],
        switch: [80, 40, 120, 1200],
        aircon: [900, 250, 300, 1900],
        closet: [1200, 600, 2300, 0],
        counter: [1800, 600, 850, 0],
        pipe: [300, 300, 2300, 0],
        column: [400, 400, 2300, 0],
        other: [500, 500, 500, 0],
      };
      const [w, d, hh, z] = dims[addType];
      const fx: Fixture = {
        id: uid('fx'),
        type: addType,
        name: FIXTURE_TYPE_LABEL[addType],
        x: Math.round(c.x),
        y: Math.round(c.y),
        z,
        w,
        d,
        h: hh,
        rotation: 0,
        color: small ? '#f6b26b' : addType === 'column' ? '#9a9a9a' : '#d8cdb9',
        status: 'unmeasured',
      };
      store.commit('설비 추가', (pp) => pp.fixtures.push(fx));
      store.select({ kind: 'fixture', id: fx.id });
      this.ctx.closePanels();
    });
    // 방별로 묶어 표시 (방 밖 설비는 '기타')
    const groups = new Map<string, Fixture[]>();
    for (const fx of p.fixtures) {
      const name = roomAt(p, { x: fx.x, y: fx.y })?.name ?? '기타';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(fx);
    }
    const order = [...p.rooms.map((r) => r.name), '기타'].filter((n) => groups.has(n));
    const list = h('div', { class: 'fx-groups' });
    for (const name of order) {
      const items = groups.get(name)!;
      const ul = h('ul', { class: 'item-list' });
      for (const fx of items) {
        ul.append(
          h(
            'li',
            null,
            h(
              'button',
              {
                type: 'button',
                class: `item${sel?.kind === 'fixture' && sel.id === fx.id ? ' active' : ''}`,
                onclick: () => {
                  store.select({ kind: 'fixture', id: fx.id });
                  this.ctx.closePanels();
                },
              },
              h('span', { class: `type-dot ft-${fx.type}` }),
              h('span', { class: 'item-name' }, fx.name),
              h('span', { class: 'item-sub' }, FIXTURE_TYPE_LABEL[fx.type]),
            ),
          ),
        );
      }
      list.append(h('h3', { class: 'side-h' }, `${name} `, h('span', { class: 'muted' }, String(items.length))), ul);
    }
    // 설비 추가는 편집 모드에서만
    const edit = store.ui.mode === 'edit';
    put(
      this.body,
      edit ? h('div', { class: 'add-row' }, typeSel, add) : null,
      edit ? h('p', { class: 'muted small' }, '콘센트·랜포트·스위치·에어컨·붙박이장·배관·기둥 등. 추가 후 위치와 높이를 입력하세요. 콘센트·랜·스위치는 가구 충돌 검사에서 제외됩니다.') : null,
      list,
    );
  }

  private renderIssues(): void {
    const { store } = this.ctx;
    const st = this.ctx.structureIssues();
    const pl = this.ctx.validation().issues;
    const seen = new Set<string>();
    const list = h('ul', { class: 'item-list' });
    for (const i of pl) {
      if (seen.has(i.message)) continue;
      seen.add(i.message);
      list.append(
        h(
          'li',
          null,
          h(
            'button',
            {
              type: 'button',
              class: `item issue ${i.severity}`,
              onclick: () => {
                store.select({ kind: 'furniture', id: i.furnitureId });
                this.ctx.closePanels();
              },
            },
            h('span', { class: 'item-name' }, i.message),
          ),
        ),
      );
    }
    for (const i of st) {
      const ref = i.refs[0];
      list.append(
        h(
          'li',
          null,
          h(
            'button',
            {
              type: 'button',
              class: `item issue ${i.severity}`,
              onclick: () => {
                if (ref) store.select({ kind: ref.kind, id: ref.id });
                this.ctx.closePanels();
              },
            },
            h('span', { class: 'item-name' }, i.message),
          ),
        ),
      );
    }
    this.body.append(list.children.length ? list : h('p', { class: 'ok' }, '경고가 없습니다.'));
  }
}
