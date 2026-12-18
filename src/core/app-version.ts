/**
 * 새 배포 감지 (순수 로직): index.html 안의 시작 스크립트 이름(assets/index-해시.js)이
 * 지금 실행 중인 것과 다르면 새 버전이 배포된 것.
 */
export function entryScriptName(html: string): string | null {
  const m = html.match(/<script[^>]*\ssrc="([^"]*assets\/index-[^"/]+\.js)"/);
  return m ? (m[1].split('/').pop() ?? null) : null;
}

/** 실행 중인 스크립트 주소(전체 URL 가능)와 서버 index.html 비교. 판단할 수 없으면 false */
export function isNewVersion(currentSrc: string | null, serverHtml: string): boolean {
  if (!currentSrc) return false;
  const cur = currentSrc.split(/[?#]/)[0].split('/').pop();
  const next = entryScriptName(serverHtml);
  return !!cur && !!next && cur !== next;
}
