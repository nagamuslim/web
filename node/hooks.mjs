// Maps the page's import map onto the shipped runtime (runtime files stay unmodified).
const rt = new URL('../runtime/', import.meta.url);
const map = {
  '@lowland/bytes': 'bytes/index.js',
  '@lowland/kernel': 'dist/index.js',
  '@lowland/kernel/plugin': 'dist/plugin.js',
};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(map, specifier)) return { url: new URL(map[specifier], rt).href, format: 'module', shortCircuit: true };
  return next(specifier, context);
}
