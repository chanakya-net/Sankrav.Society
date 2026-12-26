// Shared workspace packages live outside the Angular project root.
// @lucide/angular ships 2,200+ partially compiled icon components in one FESM file;
// deferring ɵcmp JIT compilation until an icon is used avoids compiling unused icons per worker.
const lazyLucidePlugin = {
  name: 'lazy-lucide-angular',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('@lucide/angular') && !id.includes('lucide-angular.mjs')) {
      return null;
    }

    let transformed = code;
    if (transformed.includes('const lucideIconTemplate =')) {
      const inlineTemplate = transformed.match(
        /template: "@if \(title\(\); as titleValue\)[\s\S]*?<ng-content \/>"/,
      );
      if (inlineTemplate) {
        transformed = transformed.replaceAll(inlineTemplate[0], 'template: lucideIconTemplate');
      }
    }

    transformed = transformed.replaceAll(
      /static ɵcmp = i0\.ɵɵngDeclareComponent\(([\s\S]*?)\n\t\}\);/g,
      [
        'static get ɵcmp() {',
        '\tconst cmp = i0.ɵɵngDeclareComponent($1\n\t});',
        '\tObject.defineProperty(this, "ɵcmp", { value: cmp, configurable: true, writable: true });',
        '\treturn cmp;',
        '}',
      ].join('\n'),
    );

    return transformed === code ? null : { code: transformed, map: null };
  },
};

export default {
  plugins: [lazyLucidePlugin],
  test: {
    testTimeout: 15000,
    coverage: { allowExternal: true },
    server: { deps: { inline: ['@lucide/angular'] } },
  },
};
