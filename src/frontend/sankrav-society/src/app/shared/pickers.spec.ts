import { TestBed } from '@angular/core/testing';
import { IbAutocompleteComponent, IbPeriodPickerComponent, IbRecordPickerComponent, type IbRecordChoicePage } from '@sankrav.society/ui';
import { of, Subject, throwError, type Observable } from 'rxjs';

const key = (key: string) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('navigates bounded fiscal months and quarters and reports changes once', () => {
  const fixture = TestBed.createComponent(IbPeriodPickerComponent);
  const picker = fixture.componentInstance;
  const set = (values: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(values)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  };
  const year = vi.fn();
  const value = vi.fn();
  picker.valueChange.subscribe(value);
  picker.yearChange.subscribe(year);
  set({ fiscalYear: 2026 });
  expect(picker['cells']()).toHaveLength(12);
  picker['goToPreviousYear']();
  picker['goToNextYear']();
  expect(year.mock.calls).toEqual([[2025], [2027]]);
  for (const invalid of ['abc', '2026-13', '2026-00']) {
    set({ value: invalid, fiscalYearStartMonth: 0 });
    expect(picker['cells']().some(cell => cell.selected)).toBe(false);
  }
  set({ value: '2026-08', min: '2026-05', max: '2027-02', monthLabels: ['April'], fiscalYearStartMonth: 4 });
  const cells = picker['cells']();
  expect(cells[4].tabIndex).toBe(0);
  picker['goToPreviousYear']();
  picker['goToNextYear']();
  expect(year).toHaveBeenCalledTimes(2);
  for (const index of [0, 4, 6]) picker['selectCell'](cells[index]);
  expect(value.mock.calls).toEqual([['2026-10']]);
  picker['onCellFocus'](2);
  expect(picker['cells']()[2].tabIndex).toBe(0);
  for (const name of ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Other']) {
    const event = key(name);
    picker['onCellKeydown'](event, 1);
    expect(event.defaultPrevented).toBe(name !== 'Other');
  }
  set({ mode: 'quarter', yearLabel: 'FY', previousYearLabel: 'Prev', nextYearLabel: 'Next', ariaLabel: 'Pick' });
  expect(picker['cells']()[1].selected).toBe(true);
  picker['onCellKeydown'](key('ArrowDown'), 1);
  set({ min: '2028-01' });
  for (const name of ['Home', 'End', 'ArrowRight']) picker['onCellKeydown'](key(name), 0);
  expect(picker['cells']().every(cell => cell.disabled)).toBe(true);
});

it('filters typed choices and wraps autocomplete keyboard navigation', async () => {
  const fixture = TestBed.createComponent(IbAutocompleteComponent);
  const picker = fixture.componentInstance;
  const selected = vi.fn();
  picker.selected.subscribe(selected);
  const press = (name: string) => picker.onKeydown(key(name));
  picker.openMenu();
  picker.closeMenu();
  press('ArrowDown');
  const options = ['West', 'North'];
  fixture.componentRef.setInput('options', options);
  fixture.componentRef.setInput('value', null);
  fixture.detectChanges();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 230, 20));
  picker.onInput(new Event('input'));
  const input = document.createElement('input');
  input.addEventListener('input', e => picker.onInput(e));
  input.value = 'nor';
  input.dispatchEvent(new Event('input'));
  expect(picker.filteredOptions()).toEqual(['North']);
  expect(picker.panelWidth()).toBe(230);
  input.value = 'NORTH';
  input.dispatchEvent(new Event('input'));
  expect(picker.filteredOptions()).toEqual(options);
  picker.toggleMenu();
  const list = document.createElement('div');
  list.id = picker.listId();
  const option = document.createElement('div');
  option.dataset['optionIndex'] = '1';
  option.scrollIntoView = vi.fn();
  list.append(option);
  document.body.append(list);
  for (const name of ['Home', 'Enter', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']) press(name);
  expect(selected).toHaveBeenCalledWith('North');
  await Promise.resolve();
  expect(option.scrollIntoView).toHaveBeenCalled();
  list.remove();
  press('ArrowDown');
  press('Escape');
  picker.toggleMenu();
  press('Tab');
  picker.openMenu();
  picker.onFocusOut(new FocusEvent('focusout', { relatedTarget: fixture.nativeElement.querySelector('button') }));
  picker.onFocusOut(new FocusEvent('focusout'));
  picker.onPopoverClosed();
  picker.openMenu();
  picker.onPopoverClosed();
  fixture.componentRef.setInput('disabled', true);
  fixture.componentRef.setInput('filterLocally', false);
  expect(picker.filteredOptions()).toEqual(options);
  picker.openMenu();
  picker.toggleMenu();
  expect(picker.isOpen()).toBe(false);
});

const first = { id: '1', label: 'One' };
const second = { id: '2', label: 'Two' };
function setup() {
  const load = vi.fn((_query: string, cursor: string | null): Observable<IbRecordChoicePage> =>
    of(cursor ? { items: [first, second], nextCursor: null } : { items: [first], nextCursor: 'more' }));
  const fixture = TestBed.createComponent(IbRecordPickerComponent);
  const picker = fixture.componentInstance;
  const set = (values: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(values)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  };
  const labels = { choose: 'Choose', filter: 'Filter', more: 'More', empty: 'Empty', retry: 'Retry', clear: 'Clear' };
  set({ labels, scope: 'all', load });
  return { set, picker, fixture, load };
}

it('deduplicates record pages, refreshes to the same depth and handles keyboard selection', async () => {
  const { picker, fixture, set, load } = setup();
  const picked = vi.fn();
  picker.picked.subscribe(picked);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20));
  picker['onTriggerKeydown'](key('ArrowDown'));
  picker['onPanelKeydown'](key('ArrowDown'));
  picker['select'](first);
  await fixture.whenStable();
  await picker['fetch']();
  fixture.detectChanges();
  expect(picker['rows']()).toEqual([first, second]);
  for (const name of ['ArrowUp', 'ArrowUp', 'ArrowDown', 'Other']) picker['onPanelKeydown'](key(name));
  expect(picker['activeIndex']()).toBe(1);
  set({ refreshVersion: 1 });
  await vi.waitFor(() => expect(picker['pending']()).toBe(false));
  await fixture.whenStable();
  expect(load).toHaveBeenLastCalledWith('', 'more');
  const filter = document.querySelector('input.ib-record-picker__search-input');
  expect(filter).toBeTruthy();
  filter?.dispatchEvent(key('Enter'));
  expect(picked).toHaveBeenCalledWith(second);
  set({ value: second.id, clearable: true });
  expect(picker['displayLabel']()).toBe('Two');
  picker['clearInline'](new Event('click'));
  expect(picked).toHaveBeenLastCalledWith(null);
  picker['toggle']();
  picker['toggle']();
  picker['onTriggerKeydown'](key('ArrowUp'));
  picker['onTriggerKeydown'](key('Escape'));
  picker['onPanelKeydown'](key('Escape'));
  picker['onPopoverClosed']();
  picker['toggle']();
  picker['onPopoverClosed']();
  set({ disabled: true });
  picker['onTriggerKeydown'](key('ArrowUp'));
  picker['toggle']();
  picker['clearInline'](new Event('click'));
  expect(picker['open']()).toBe(false);
});

it('discards stale labels and reports unresolved selections and failed refreshes', async () => {
  const { set, picker, load, fixture } = setup();
  const resolved = vi.fn();
  picker.resolved.subscribe(resolved);
  const waiting = new Subject<IbRecordChoicePage>();
  load.mockReturnValueOnce(waiting);
  set({ resolveValue: true, value: 'stale' });
  set({ value: '1' });
  await fixture.whenStable();
  expect(resolved).toHaveBeenCalledWith(first);
  set({ value: 'missing' });
  await fixture.whenStable();
  expect(resolved).toHaveBeenLastCalledWith(null);
  load.mockReturnValueOnce(throwError(() => new Error('offline')));
  set({ value: 'failed' });
  await fixture.whenStable();
  expect(resolved).toHaveBeenCalledTimes(3);
  set({ resolveValue: false, retainSelection: false, valueLabel: 'Known' });
  picker['toggle']();
  await fixture.whenStable();
  picker['onPanelKeydown'](key('ArrowDown'));
  load.mockReturnValueOnce(of({ items: [], nextCursor: null }));
  await picker['fetch'](true);
  expect(picker['activeIndex']()).toBe(-1);
  load.mockReturnValueOnce(throwError(() => new Error('offline')));
  await picker['fetch'](true);
  expect(picker['failed']()).toBe(true);
  picker['select'](first);
  expect(picker['selection']()).toBeNull();
  vi.useFakeTimers();
  picker['filter'](' west ');
  vi.advanceTimersByTime(201);
  await Promise.resolve();
  expect(load).toHaveBeenLastCalledWith('west', null);
  set({ scope: 'new' });
  expect(picker['rows']()).toEqual([]);
});
