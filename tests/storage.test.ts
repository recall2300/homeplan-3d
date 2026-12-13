import { describe, expect, it } from 'vitest';
import { History } from '../src/core/history';
import { Store } from '../src/core/store';
import { activeFurniture, SCHEMA_VERSION } from '../src/core/project';
import { createFurniture, presetByKey } from '../src/models/furniture';
import { LocalStorageAdapter, MemoryKV, duplicateProject, parseProjectJson, serializeProject } from '../src/storage/storage';
import { validateProject } from '../src/storage/validate';
import { loadDefault } from './helpers';

describe('저장 및 복원', () => {
  it('JSON 내보내기 → 불러오기 시 동일 프로젝트', () => {
    const p = loadDefault();
    activeFurniture(p).push(createFurniture(presetByKey('sofa')!, 6000, 7000));
    const text = serializeProject(p);
    const back = parseProjectJson(text);
    expect(back).toEqual(p);
  });

  it('LocalStorage 어댑터 저장/목록/불러오기/삭제', () => {
    const kv = new MemoryKV();
    const s = new LocalStorageAdapter(kv);
    const p = loadDefault();
    s.save(p);
    s.setLastOpenedId(p.id);
    const s2 = new LocalStorageAdapter(kv); // 새로고침 가정
    expect(s2.getLastOpenedId()).toBe(p.id);
    expect(s2.list()[0].id).toBe(p.id);
    expect(s2.load(p.id)).toEqual(p);
    const c = duplicateProject(p);
    s2.save(c);
    expect(s2.list().length).toBe(2);
    expect(c.id).not.toBe(p.id);
    s2.remove(p.id);
    expect(s2.list().map((x) => x.id)).toEqual([c.id]);
  });

  it('손상된 JSON은 오류', () => {
    expect(() => parseProjectJson('{ "schemaVersion": 1, ')).toThrow(/손상/);
    expect(() => parseProjectJson('{"schemaVersion":1}')).toThrow(/올바르지 않습니다/);
    const p = loadDefault();
    p.walls[0].a = 'missing';
    expect(validateProject(p).ok).toBe(false);
  });

  it('미래 스키마 버전은 거부', () => {
    const p = loadDefault();
    p.schemaVersion = SCHEMA_VERSION + 1;
    expect(() => parseProjectJson(JSON.stringify(p))).toThrow(/새로운 버전/);
  });

  it('누락된 설정값은 기본값으로 보완 (하위 호환)', () => {
    const p = loadDefault() as unknown as { settings: Record<string, unknown> };
    delete p.settings.clearanceMin;
    const back = parseProjectJson(JSON.stringify(p));
    expect(back.settings.clearanceMin).toBe(600);
  });
});

describe('실행 취소 / 다시 실행', () => {
  it('History 스택', () => {
    const h = new History(2);
    h.record('a', '1');
    h.record('b', '2');
    h.record('c', '3');
    expect(h.undo('4')).toBe('3');
    expect(h.undo('3')).toBe('2');
    expect(h.undo('2')).toBe(null); // limit 2
    expect(h.redo('2')).toBe('3');
  });

  it('Store commit/transaction 과 undo/redo', () => {
    const st = new Store(loadDefault());
    const x0 = st.project.vertices[0].x;
    st.commit('move', (p) => {
      p.vertices[0].x += 100;
    });
    st.begin('drag');
    st.live((p) => (p.vertices[0].x += 10));
    st.live((p) => (p.vertices[0].x += 10));
    st.end();
    expect(st.project.vertices[0].x).toBe(x0 + 120);
    st.undo(); // 드래그 전체가 1단계
    expect(st.project.vertices[0].x).toBe(x0 + 100);
    st.undo();
    expect(st.project.vertices[0].x).toBe(x0);
    st.redo();
    expect(st.project.vertices[0].x).toBe(x0 + 100);
  });
});
