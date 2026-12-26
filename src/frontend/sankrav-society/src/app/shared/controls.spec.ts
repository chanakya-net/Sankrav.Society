import { type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import * as ui from '@sankrav.society/ui';

function setup<T>(type: Type<T>, inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(type);
  const set = (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
  };
  set(inputs);
  return { fixture, ui: fixture.componentInstance, set, root: fixture.nativeElement as HTMLElement };
}

class ResizeObserverMock {
  observe(): void {
    // No-op in jsdom tests.
  }

  unobserve(): void {
    // No-op in jsdom tests.
  }

  disconnect(): void {
    // No-op in jsdom tests.
  }
}

beforeEach(() => vi.stubGlobal('ResizeObserver', ResizeObserverMock));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('localizes exact instants while preserving the machine-readable value', () => {
  const options = { locale: 'en-IN', timeZone: 'Asia/Kolkata', zoneLabel: 'IST' };
  const time = '2026-12-26T00:01:02.1234000Z';
  const { root, set } = setup(ui.ZonedInstantComponent, { ...options, fallback: 'None' });
  expect(root.textContent).toBe('None');
  set({ value: time });
  expect(root.querySelector('time')?.dateTime).toBe(time);
  expect(root.textContent).toContain('05:31 IST');
  expect(ui.formatZonedInstant('invalid', options)).toBeNull();
  expect(ui.formatZonedInstant(time, { ...options, precision: 'second' })).toContain('05:31:02 IST');
  const exact = { ...options, precision: 'exact' as const };
  expect(ui.formatZonedInstant(time, exact)).toContain('.1234000');
  expect(ui.formatZonedInstant(time, { ...exact, locale: 'bn-IN', trimFraction: true })).toContain('.১২৩৪ ');
  expect(ui.formatZonedInstant(time.replace('.1234000', ''), exact)).toContain('02 IST');
});

it('handles status, labels and notification actions', () => {
  expect(setup(ui.IbPageHeaderComponent, { title: 'Home' }).root.textContent).toContain('Home');
  expect(setup(ui.IbEmptyStateComponent, { title: 'Empty' }).root.textContent).toContain('Empty');
  expect(setup(ui.IbErrorBannerComponent, { message: 'Error' }).root.textContent).toContain('Error');
  expect(setup(ui.IbKpiStripComponent, { items: [{ label: 'Count', value: 1 }] }).root.textContent).toContain('Count');
  const tag = setup(ui.IbTagComponent);
  expect(tag.ui.hostClass()).toBe('ib-tag');
  tag.set({ tone: 'info' });
  expect(tag.ui.hostClass()).toContain('--info');
  vi.useFakeTimers();
  const toasts = TestBed.inject(ui.IbToastService);
  const onClick = vi.fn();
  const host = setup(ui.IbToastHostComponent);
  toasts.show('info', 'One');
  toasts.show('warn', 'Two', 'More', 0, { label: 'Retry', onClick });
  host.fixture.detectChanges();
  host.root.querySelector<HTMLButtonElement>('.ib-toast__action')?.click();
  expect(onClick).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(4500);
  expect(toasts.messages()).toEqual([]);
  toasts.show('success', 'Done');
  toasts.clear();
  expect(toasts.messages()).toEqual([]);
});

it('cancels superseded and dismissed confirmation requests', async () => {
  const confirm = TestBed.inject(ui.IbConfirmService);
  const host = setup(ui.IbConfirmHostComponent).ui;
  const request = { title: 'Title', message: 'Continue?', confirmLabel: 'Yes', cancelLabel: 'No' };
  const first = confirm.confirm(request);
  const next = confirm.confirm(request);
  expect(await first).toBe(false);
  host.onAlertClosed();
  expect(await next).toBe(false);
  host.onAlertClosed();
  confirm.respond(true);
  expect(confirm.active()).toBeNull();
});

it('respects disabled dismissal and restores focus after the opener disappears', () => {
  vi.useFakeTimers();
  const { ui: modal, set } = setup(ui.IbDialogComponent, { title: 'Details' });
  const closed = vi.fn();
  modal.closed.subscribe(closed);
  const heading = document.createElement('h1');
  document.body.append(heading);
  modal.onDialogClosed();
  vi.advanceTimersByTime(1);
  expect(document.activeElement).toBe(heading);
  heading.blur();
  expect(modal.modalClass()).toBe('ib-modal');
  set({ open: true, size: 'full', flushBody: true, panelClass: 'extra', busy: true });
  expect(modal.overlayPaneClass()).toContain('extra');
  expect(modal.modalClass()).toContain('flush');
  expect(modal.overlayBackdropClass()).toContain('locked');
  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  expect(esc()).toBe(false);
  modal.requestClose();
  expect(closed).not.toHaveBeenCalled();
  set({ busy: false, dismissible: false });
  expect(esc()).toBe(false);
  modal.requestClose();
  modal.onDialogClosed();
  vi.advanceTimersByTime(1);
  expect(closed).toHaveBeenCalled();
  set({ open: false });
  vi.advanceTimersByTime(1);
  heading.remove();
});

it('clamps page changes and ignores unsupported sizes', () => {
  const pager = setup(ui.IbPaginationComponent, { page: 1, pageSize: 20, total: 41 }).ui;
  const page = vi.fn();
  const size = vi.fn();
  pager.pageChange.subscribe(page);
  pager.pageSizeChange.subscribe(size);
  pager.goTo(-1);
  pager.goTo(9);
  expect(page.mock.calls).toEqual([[3]]);
  for (const value of ['20', '7', '50']) pager.changePageSize(value);
  expect(size.mock.calls).toEqual([[50]]);
});

it('emits only changed choices', () => {
  const options = [{ label: 'First', value: 'a' }, { label: 'Second', value: 'b' }];
  const select = setup(ui.IbSelectComponent, { options, value: 'a' }).ui;
  const segmented = setup(ui.IbSegmentedControlComponent, { options, value: 'a' }).ui;
  const changed = vi.fn();
  select.valueChange.subscribe(changed);
  segmented.valueChange.subscribe(changed);
  expect(select.resolveLabel('a')).toBe('First');
  expect(select.resolveLabel('other')).toBe('other');
  for (const item of [null, undefined, 'a', 'b']) select.onSelected(item);
  segmented.onValueChange('a');
  segmented.onValueChange('b');
  expect(changed.mock.calls).toEqual([['b'], ['b']]);
});

it('sorts dates, numbers and text with nulls last and preserves manual ordering', () => {
  const rows = [3, 1, 1, 2];
  const columns = [
    { id: 'n', cell: (n: number) => n }, { id: 's', cell: String },
    { id: 'd', sortKey: (n: number) => new Date(n) }, { id: 'empty' },
    { id: 'some', cell: (n: number) => n === 1 ? undefined : n === 2 ? null : n },
  ];
  const { ui: table, set } = setup(ui.IbDataTableComponent, { rows, columns });
  expect(table.skeletonRows()).toHaveLength(5);
  expect(table.trackRow(3, 0)).toBe(0);
  expect(table.ariaSort('n')).toBe('none');
  for (const id of ['n', 's', 'd']) {
    table.toggleSort(id);
    expect(table.displayedRows()).toEqual([1, 1, 2, 3]);
    expect(table.ariaSort(id)).toBe('ascending');
    table.toggleSort(id);
    expect(table.displayedRows()).toEqual([3, 2, 1, 1]);
    expect(table.ariaSort(id)).toBe('descending');
    table.toggleSort(id);
    expect(table.displayedRows()).toEqual(rows);
  }
  table.toggleSort('some');
  expect(table.displayedRows()[0]).toBe(3);
  for (const id of ['empty', 'missing']) {
    table.toggleSort(id);
    expect(table.displayedRows()).toEqual(rows);
  }
  const clicked = vi.fn();
  table.rowClick.subscribe(clicked);
  table.onRowClick(3);
  set({ manualSort: true, clickable: true, trackBy: (n: number, i: number) => n + i });
  table.onRowClick(3);
  expect(clicked).toHaveBeenCalledOnce();
  expect(table.trackRow(3, 0)).toBe(3);
  expect(table.displayedRows()).toEqual(rows);
});
