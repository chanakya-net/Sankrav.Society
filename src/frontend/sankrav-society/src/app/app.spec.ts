import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { appConfig } from './app.config';

describe('App', () => {
  it('renders the translated product name', async () => {
    TestBed.configureTestingModule({ imports: [App], providers: appConfig.providers });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('h1 img')?.getAttribute('alt')).toBe('Sankrav Society');
  });
});
