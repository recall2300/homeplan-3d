/** JSON 파일 내보내기/불러오기 (브라우저 전용) */
import type { Project } from '../core/project';
import { parseProjectJson, serializeProject } from './storage';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'homeplan';
}

export function exportProjectFile(p: Project): void {
  const date = new Date().toISOString().slice(0, 10);
  downloadBlob(
    new Blob([serializeProject(p)], { type: 'application/json' }),
    `${safeFileName(p.info.name)}_${date}.homeplan.json`,
  );
}

/** 파일 선택 → 검증된 프로젝트. 취소 시 null */
export function pickProjectFile(): Promise<Project | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        const text = await file.text();
        resolve(parseProjectJson(text));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}
