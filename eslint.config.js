import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

const upperLayerPattern = String.raw`(^|\x2F)(pages|features|entities|app)(\x2F|$)`;
const sharedUpperLayerMessage = 'Shared modules must not import from pages, features, entities or app. Move reusable code to a shared module.';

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
  {
    files: ['src/shared/**/*.{js,jsx,mjs,ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ regex: upperLayerPattern, message: sharedUpperLayerMessage }],
      }],
      'no-restricted-syntax': ['error', {
        selector: 'ImportExpression[source.value=/' + upperLayerPattern + '/]',
        message: sharedUpperLayerMessage,
      }, {
        selector: 'ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.raw=/' + upperLayerPattern + '/]',
        message: sharedUpperLayerMessage,
      }],
    },
  },
  {
    files: ['api/**/*.js', 'server/**/*.js', 'tests/**/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: js.configs.recommended.rules,
  },
];
