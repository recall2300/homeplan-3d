/**
 * 실행 취소/다시 실행: 직렬화된 프로젝트 스냅샷 스택.
 * 수십 KB 규모 JSON이므로 100단계 스냅샷도 메모리 부담이 작다.
 */
export class History {
  private undoStack: { label: string; snap: string }[] = [];
  private redoStack: { label: string; snap: string }[] = [];

  constructor(private readonly limit = 100) {}

  /** 변경 직전 상태를 기록 */
  record(label: string, snapshotBefore: string): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.snap === snapshotBefore) return;
    this.undoStack.push({ label, snap: snapshotBefore });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** current: 현재 상태 스냅샷. 되돌릴 스냅샷 반환 */
  undo(current: string): string | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push({ label: e.label, snap: current });
    return e.snap;
  }

  redo(current: string): string | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push({ label: e.label, snap: current });
    return e.snap;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  get undoLabel(): string | undefined {
    return this.undoStack[this.undoStack.length - 1]?.label;
  }
  get redoLabel(): string | undefined {
    return this.redoStack[this.redoStack.length - 1]?.label;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
