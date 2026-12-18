import { describe, expect, it } from 'vitest';
import { entryScriptName, isNewVersion } from '../src/core/app-version';

const html = (n: string) =>
  `<!doctype html><head><script type="module" crossorigin src="./assets/${n}"></script><link rel="modulepreload" href="./assets/three-AAA.js"></head>`;

describe('새 배포 감지', () => {
  it('index.html에서 시작 스크립트 이름을 찾는다', () => {
    expect(entryScriptName(html('index-BEnlz7qE.js'))).toBe('index-BEnlz7qE.js');
    expect(entryScriptName('<html></html>')).toBeNull();
  });
  it('이름이 다를 때만 새 버전', () => {
    const cur = 'https://x.github.io/homeplan-3d/assets/index-BEnlz7qE.js';
    expect(isNewVersion(cur, html('index-BEnlz7qE.js'))).toBe(false);
    expect(isNewVersion(cur, html('index-Zz9y8x7W.js'))).toBe(true);
    expect(isNewVersion(null, html('index-Zz9y8x7W.js'))).toBe(false);
    expect(isNewVersion(cur, 'offline page')).toBe(false);
  });
});
