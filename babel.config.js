const fs = require('node:fs');
const path = require('node:path');

const LUCIDE_ICONS_DIR = path.join(
  __dirname,
  'node_modules',
  'lucide-react-native',
  'dist',
  'esm',
  'icons',
);

function toKebabCase(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
    .toLowerCase();
}

/**
 * Rewrites `import { Sun, Moon } from 'lucide-react-native'` into direct
 * `lucide-react-native/icons/sun` imports so Metro never bundles 2,100+ unused icons.
 */
function lucideTreeShakePlugin({ types: t }) {
  return {
    name: 'lucide-direct-icons',
    visitor: {
      ImportDeclaration(importPath) {
        if (importPath.node.source.value !== 'lucide-react-native') return;
        const specifiers = importPath.node.specifiers;
        if (!specifiers.length) return;

        const replacements = [];
        const remaining = [];

        for (const spec of specifiers) {
          if (t.isImportSpecifier(spec) && spec.importKind !== 'type') {
            const kebab = toKebabCase(spec.imported.name);
            const iconFile = path.join(LUCIDE_ICONS_DIR, `${kebab}.mjs`);
            if (fs.existsSync(iconFile)) {
              replacements.push(
                t.importDeclaration(
                  [t.importDefaultSpecifier(spec.local)],
                  t.stringLiteral(`lucide-react-native/icons/${kebab}`),
                ),
              );
              continue;
            }
          }
          remaining.push(spec);
        }

        if (replacements.length > 0) {
          if (remaining.length > 0) {
            replacements.push(
              t.importDeclaration(
                remaining,
                t.stringLiteral('lucide-react-native'),
              ),
            );
          }
          importPath.replaceWithMultiple(replacements);
        }
      },
    },
  };
}

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [lucideTreeShakePlugin],
  };
};
