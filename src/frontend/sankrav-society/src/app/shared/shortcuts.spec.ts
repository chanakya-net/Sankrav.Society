import { DOCUMENT, DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IbCommandPaletteComponent, IbKbdComponent, IbShortcutRegistryService, IbShortcutsDialogComponent } from '@sankrav.society/ui';

function setup() {
  const registry = TestBed.inject(IbShortcutRegistryService);
  const run = vi.fn();
  const entry = { id: 'open', label: 'Open', group: 'Tools', keys: 'O', run };
  const press = (key: string, options: KeyboardEventInit = {}, target: EventTarget = window) => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...options });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { registry, run, entry, press };
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  if (originalScrollIntoView) {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
  vi.restoreAllMocks();
});

it('groups commands, formats keys and cleans up replaced entries', () => {
  const { registry, run, entry } = setup();
  const ref = TestBed.inject(DestroyRef);
  registry.registerMany([entry], ref);
  const clear = registry.registerMany([entry, { ...entry, id: 'edit', displayKeys: ['E'] }]);
  expect(registry.groupedShortcuts()[0].items.map(i => i.displayKeys)).toEqual([['O'], ['E']]);
  clear();
  expect(registry.groupedShortcuts()).toEqual([]);
  registry.registerCommands([entry], ref);
  const remove = registry.registerCommands([entry, { ...entry, id: 'new' }]);
  const palette = TestBed.createComponent(IbCommandPaletteComponent);
  const p = palette.componentInstance;
  palette.detectChanges();
  expect(p.groupedCommands()[0].items).toHaveLength(2);
  expect(p.searchValue(entry)).toBe('Open Tools');
  expect(p.searchValue({ ...entry, keywords: ['find'] })).toContain('find');
  p.search.set('old');
  registry.openPalette();
  palette.detectChanges();
  expect(p.search()).toBe('');
  p.onDialogClosed();
  p.onDialogClosed();
  p.execute(entry);
  expect(run).toHaveBeenCalledOnce();
  remove();
  expect(registry.commands()).toEqual([]);
  const kbd = TestBed.createComponent(IbKbdComponent);
  kbd.componentRef.setInput('keys', 'Ctrl + k');
  expect(kbd.componentInstance.tokens()).toEqual(['Ctrl', 'K']);
  kbd.componentRef.setInput('keys', ['Enter']);
  expect(kbd.componentInstance.tokens()).toEqual(['↵']);
  TestBed.createComponent(IbShortcutsDialogComponent).detectChanges();
});

it('handles global commands, input focus and physical keyboard layouts', () => {
  const { registry, press, entry, run } = setup();
  const combos = ['o', 'Alt+Shift+A', 'F2', '1', '/', '?', 'Control+B', 'Enter'];
  registry.registerMany(combos.map(keys => ({ ...entry, keys, id: keys })));
  registry.register({ ...entry, enabled: () => false });
  const input = document.createElement('input');
  document.body.append(input);
  expect(press('o', {}, input)).toBe(false);
  expect(press('x', { code: 'F2' }, input)).toBe(true);
  input.remove();
  expect(press('ø', { code: 'KeyO' }, document.body)).toBe(true);
  expect(press('!', { code: 'Digit1' })).toBe(true);
  expect(press('a', { altKey: true, shiftKey: true })).toBe(true);
  expect(press('a', { altKey: true })).toBe(false);
  expect(press('a')).toBe(false);
  expect(press('/')).toBe(true);
  expect(run).toHaveBeenCalledTimes(5);
  expect(press('k', { ctrlKey: true })).toBe(true);
  expect(press('o')).toBe(false);
  press('k', { ctrlKey: true });
  registry.openPalette();
  press('Escape');
  expect(registry.paletteOpen()).toBe(false);
  press('?');
  expect(press('o')).toBe(false);
  press('?');
  press('?');
  press('Escape');
  expect(registry.cheatsheetOpen()).toBe(false);
  expect(press('Escape')).toBe(false);
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    press('?', modifier);
    expect(registry.cheatsheetOpen()).toBe(false);
  }
  const ignored = new KeyboardEvent('keydown', { key: '?', cancelable: true });
  ignored.preventDefault();
  window.dispatchEvent(ignored);
  expect(registry.cheatsheetOpen()).toBe(false);
  expect(registry.formatCombo('Mod+Ctrl+Escape+Alt+Shift+F1')).toEqual(['Ctrl', 'Ctrl', 'Esc', 'Alt', 'Shift', 'F1']);
});

it('uses the platform-specific command and control modifiers on Mac', () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const { registry, press, entry } = setup();
  expect(registry.formatCombo('Cmd+Ctrl+Option+Shift')).toEqual(['⌘', '⌃', '⌥', '⇧']);
  registry.register({ ...entry, keys: 'Ctrl+O' });
  expect(press('o')).toBe(false);
  expect(press('o', { ctrlKey: true })).toBe(true);
  expect(press('k', { metaKey: true })).toBe(true);
});

it('allows non-browser rendering', () => {
  TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: document.implementation.createHTMLDocument() }] });
  expect(setup().registry.isMac).toBe(false);
});
