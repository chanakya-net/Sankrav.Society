import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  IB_THEME_APP_ID, IB_THEME_STORAGE_KEY, IbThemeService, IbThemeToggleComponent, ibPaletteStorageKey,
} from '@sankrav.society/ui';

const palette = ibPaletteStorageKey('society');
const change = (key: string | null, storageArea: Storage | null = null) =>
  window.dispatchEvent(new StorageEvent('storage', { key, storageArea }));

function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: IB_THEME_APP_ID, useValue: 'society' }] });
  return TestBed.inject(IbThemeService);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('syncs persisted and system themes while ignoring other storage areas', () => {
  const query = new EventTarget();
  vi.stubGlobal('matchMedia', () => query);
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  document.head.append(meta);
  localStorage.setItem(IB_THEME_STORAGE_KEY, 'light');
  localStorage.setItem(palette, 'cobalt');
  const service = setup();
  expect(service.palette()).toBe('cobalt');
  expect(service.preference()).toBe('light');
  expect(meta.content).toBe('#edf2fc');
  localStorage.setItem(palette, 'lagoon');
  change(palette, sessionStorage);
  expect(service.palette()).toBe('cobalt');
  change(palette, localStorage);
  expect(service.palette()).toBe('lagoon');
  localStorage.setItem(IB_THEME_STORAGE_KEY, 'dark');
  change(IB_THEME_STORAGE_KEY);
  expect(service.isDark()).toBe(true);
  localStorage.clear();
  change(null);
  expect(service.preference()).toBe('system');
  expect(service.palette()).toBe('ib-default');
  query.dispatchEvent(Object.assign(new Event('change'), { matches: true }));
  expect(service.isDark()).toBe(true);
  change('unrelated');
  meta.remove();
});

it('works without persistent storage or a window', () => {
  const storage = localStorage;
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new Error('blocked');
  });
  const service = setup();
  service.setPreference('dark');
  service.setPalette('graphite');
  change(null);
  change(palette);
  change(IB_THEME_STORAGE_KEY);
  change(null, storage);
  expect(service.palette()).toBe('graphite');
  expect(service.isDark()).toBe(true);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: document.implementation.createHTMLDocument() }] });
  const offline = TestBed.inject(IbThemeService);
  offline.setPalette('lagoon');
  offline.setPreference('light');
  expect(offline.paletteEnabled).toBe(false);
});

it('cycles all modes, selects palettes and supports keyboard navigation', () => {
  const service = setup();
  const fixture = TestBed.createComponent(IbThemeToggleComponent);
  const toggle = fixture.componentInstance;
  expect(toggle.cycleAriaLabel()).toBe('');
  for (const key of ['system', 'dark', 'light'])
    fixture.componentRef.setInput(key + 'Label', key);
  fixture.componentRef.setInput('ariaLabel', 'Mode');
  fixture.detectChanges();
  expect(toggle.resolvedAppearanceLabel()).toBe('Mode');
  for (const value of ['light', 'dark', 'system']) {
    expect(service.cyclePreference()).toBe(value);
    expect(toggle.cycleAriaLabel()).toContain(value);
  }
  fixture.componentRef.setInput('appearanceLabel', 'Appearance');
  expect(toggle.resolvedAppearanceLabel()).toBe('Appearance');
  fixture.componentRef.setInput('mode', 'segmented');
  fixture.componentRef.setInput('paletteLabel', 'Palette');
  fixture.detectChanges();
  toggle.onPaletteChange('cobalt');
  toggle.onPaletteChange('cobalt');
  expect(toggle.selectedPaletteName()).toBe('Cobalt');
  toggle.onPaletteKeydown(new KeyboardEvent('keydown'));
  const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll('button[title]');
  expect(buttons.length).toBeGreaterThanOrEqual(5);
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'End', 'Home', 'Enter']) {
    buttons[buttons.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }
  expect(document.activeElement?.getAttribute('title')).toBe('IB-Default');
  toggle.onPopoverStateChanged('open');
  toggle.onPopoverStateChanged('open');
  toggle.onPopoverClosed();
  toggle.onPopoverClosed();
});
