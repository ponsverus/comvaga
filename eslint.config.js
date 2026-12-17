import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

const sourceRoot = fileURLToPath(new URL('./src/', import.meta.url));

function restrictedLayerImports(files, layers) {
  const pattern = String.raw`(^|\x2F)(${layers.join('|')})(\x2F|$)`;
  const message = 'This layer must not import from ' + layers.join(', ') + '.';
  return {
    files,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex: pattern, message }] }],
      'no-restricted-syntax': ['error', {
        selector: 'ImportExpression[source.value=/' + pattern + '/]',
        message,
      }, {
        selector: 'ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.raw=/' + pattern + '/]',
        message,
      }],
    },
  };
}

const architecture = {
  rules: {
    'module-boundaries': {
      meta: {
        schema: [],
        messages: {
          appEntry: 'Only the application entry point should import App.',
          entryPoint: 'Application entry points must not be imported by lower layers.',
          pageApp: 'Pages must not import from app. Move reusable code to a lower layer.',
          crossPage: 'Keep {{from}} independent of {{to}}. Move reusable code to a lower layer.',
        },
      },
      create(context) {
        const [currentLayer, currentPage] = relative(sourceRoot, context.filename).split(sep);

        function check(node) {
          const source = node.source;
          const specifier = source?.type === 'Literal' ? source.value
            : source?.type === 'TemplateLiteral' && source.expressions.length === 0
              ? source.quasis[0].value.cooked : null;
          if (typeof specifier !== 'string') return;
          const path = specifier.split(/[?#]/, 1)[0];
          const destination = path.startsWith('.')
            ? resolve(dirname(context.filename), path)
            : path.startsWith('/src/') ? resolve(sourceRoot, path.slice('/src/'.length)) : null;
          if (!destination) return;

          const target = relative(sourceRoot, destination);
          if (target === 'App' || target === 'App.jsx') {
            context.report({ node: source, messageId: 'appEntry' });
            return;
          }
          if (['main', 'main.jsx', 'entry-server', 'entry-server.jsx'].includes(target)) {
            context.report({ node: source, messageId: 'entryPoint' });
            return;
          }
          if (currentLayer !== 'pages') return;

          const [targetLayer, targetPage] = target.split(sep);
          if (targetLayer === 'app') {
            context.report({ node: source, messageId: 'pageApp' });
          } else if (targetLayer === 'pages' && targetPage && currentPage !== targetPage) {
            context.report({ node: source, messageId: 'crossPage', data: { from: currentPage, to: targetPage } });
          }
        }

        return {
          ImportDeclaration: check,
          ExportNamedDeclaration: check,
          ExportAllDeclaration: check,
          ImportExpression: check,
        };
      },
    },
  },
};

export default [
  {
    ignores: ['dist/**', 'node_modules/**'],
  },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      react,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      'no-unused-vars': 'warn',
      'no-empty': 'warn',
      'react/prop-types': 'off',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  restrictedLayerImports(['src/shared/**/*.{js,jsx,mjs}'], ['app', 'pages', 'features', 'entities', 'feedback']),
  restrictedLayerImports(['src/feedback/**/*.{js,jsx,mjs}'], ['app', 'pages', 'features', 'entities']),
  restrictedLayerImports(['src/entities/**/*.{js,jsx,mjs}'], ['app', 'pages', 'features', 'feedback']),
  restrictedLayerImports(['src/features/**/*.{js,jsx,mjs}'], ['app', 'pages']),
  {
    files: ['src/{pages,features,entities,feedback,shared}/**/*.{js,jsx,mjs}'],
    plugins: { architecture },
    rules: { 'architecture/module-boundaries': 'error' },
  },
  {
    files: ['api/**/*.js', 'server/**/*.js', 'tests/**/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: js.configs.recommended.rules,
  },
];
