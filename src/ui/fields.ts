/** 속성 편집용 입력 위젯 */
import { MEASURE_STATUS_LABEL, type Measured, type MeasureStatus } from '../core/project';
import { h } from './dom';

export function row(label: string, ...controls: (HTMLElement | string)[]): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-ctl' }, ...controls));
}

export interface NumOpts {
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  title?: string;
}

/** 숫자 입력: Enter/포커스 해제 시 commit. 잘못된 값은 원래 값으로 복구 */
export function numInput(value: number, onCommit: (v: number) => void, o: NumOpts = {}): HTMLElement {
  const input = h('input', {
    type: 'number',
    inputMode: 'decimal',
    value: String(Math.round(value * 100) / 100),
    step: String(o.step ?? 1),
    disabled: o.disabled,
    title: o.title,
  }) as HTMLInputElement;
  if (o.min !== undefined) input.min = String(o.min);
  if (o.max !== undefined) input.max = String(o.max);
  const commit = () => {
    const v = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(v) || (o.min !== undefined && v < o.min) || (o.max !== undefined && v > o.max)) {
      input.value = String(Math.round(value * 100) / 100);
      input.classList.add('invalid');
      setTimeout(() => input.classList.remove('invalid'), 900);
      return;
    }
    if (Math.abs(v - value) > 1e-9) onCommit(v);
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    e.stopPropagation();
  });
  return o.unit ? h('span', { class: 'num-wrap' }, input, h('span', { class: 'unit' }, o.unit)) : input;
}

export function textInput(value: string, onCommit: (v: string) => void, placeholder = ''): HTMLInputElement {
  const input = h('input', { type: 'text', value, placeholder }) as HTMLInputElement;
  input.addEventListener('change', () => onCommit(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    e.stopPropagation();
  });
  return input;
}

export function textArea(value: string, onCommit: (v: string) => void, placeholder = ''): HTMLTextAreaElement {
  const ta = h('textarea', { rows: 2, placeholder }) as HTMLTextAreaElement;
  ta.value = value;
  ta.addEventListener('change', () => onCommit(ta.value));
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  return ta;
}

export function select<T extends string>(value: T, options: Record<T, string> | [T, string][], onChange: (v: T) => void): HTMLSelectElement {
  const sel = h('select') as HTMLSelectElement;
  const entries = Array.isArray(options) ? options : (Object.entries(options) as [T, string][]);
  for (const [k, label] of entries) {
    const opt = h('option', { value: k }, label) as HTMLOptionElement;
    if (k === value) opt.selected = true;
    sel.append(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value as T));
  return sel;
}

export function checkbox(checked: boolean, onChange: (v: boolean) => void, label?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', checked }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(input.checked));
  return label ? h('label', { class: 'check' }, input, h('span', null, label)) : input;
}

export function colorInput(value: string, onCommit: (v: string) => void): HTMLInputElement {
  const input = h('input', { type: 'color', value }) as HTMLInputElement;
  input.addEventListener('change', () => onCommit(input.value));
  return input;
}

/** 실측 상태 선택 칩 */
export function statusSelect(status: MeasureStatus, onChange: (s: MeasureStatus) => void): HTMLSelectElement {
  const sel = select(status, MEASURE_STATUS_LABEL, onChange);
  sel.className = `status-select st-${status}`;
  sel.title = '실측 상태';
  return sel;
}

/** Measured 값 한 줄: 숫자 + 상태. 숫자를 바꾸면 상태는 '실측 완료'로 제안하지 않고 그대로 둔다 */
export function measuredRow(
  label: string,
  m: Measured,
  onValue: (v: number) => void,
  onStatus: (s: MeasureStatus) => void,
  o: NumOpts = { unit: 'mm', min: 0 },
): HTMLElement {
  return row(label, numInput(m.value, onValue, { unit: 'mm', min: 0, ...o }), statusSelect(m.status, onStatus));
}

export function button(
  label: string | Node,
  onClick: () => void,
  o: { class?: string; title?: string; disabled?: boolean; 'aria-label'?: string; 'aria-pressed'?: string } = {},
): HTMLButtonElement {
  const b = h('button', { type: 'button', class: o.class ?? 'btn', title: o.title, disabled: o.disabled, 'aria-label': o['aria-label'], 'aria-pressed': o['aria-pressed'] }, label) as HTMLButtonElement;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function section(title: string, ...children: (HTMLElement | null | false)[]): HTMLElement {
  return h('section', { class: 'insp-section' }, h('h3', null, title), ...children.filter(Boolean));
}

/** 접을 수 있는 섹션 (부가 항목용) */
export function fold(title: string, ...children: (HTMLElement | null | false)[]): HTMLElement {
  const d = h('details', { class: 'insp-section fold' }, h('summary', null, title), ...children.filter(Boolean));
  return d;
}

/** 읽기 전용 정보 행 */
export function info(rows: [string, string | Node | null | undefined][]): HTMLElement {
  const dl = h('dl', { class: 'info' });
  for (const [k, v] of rows) {
    if (v === null || v === undefined || v === '') continue;
    dl.append(h('dt', null, k), h('dd', null, v));
  }
  return dl;
}
