import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint } from 'eslint';

test('o lint preserva a direção dos imports da aplicação', async () => {
  const eslint = new ESLint();
  const cases = [
    ['src/pages/dashboard/example.js', "import '../../app/useAppSession.js';", 'pageApp'],
    ['src/pages/dashboard/example.js', "import '../../App.jsx';", 'appEntry'],
    ['src/shared/lib/example.js', "export { default } from '../../App';", 'appEntry'],
    ['src/shared/lib/example.js', 'void import(`/src/App.jsx?raw`);', 'appEntry'],
    ['src/pages/dashboard/example.js', "import '../showcase/Showcase.jsx';", 'crossPage'],
    ['src/pages/dashboard/example.js', "import './Dashboard.jsx';", null],
    ['src/pages/dashboard/example.js', "import '../../shared/lib/date/formatDateBR.js';", null],
    ['src/main.jsx', "import './App.jsx';", null],
  ];

  for (const layer of ['pages', 'shared', 'features', 'feedback', 'entities']) {
    for (const entry of ['main', 'entry-server']) {
      for (const code of [
        `import '../../${entry}.jsx';`,
        `export * from '../../${entry}';`,
        'void import(`/src/' + entry + '.jsx?raw`);',
      ]) {
        cases.push([`src/${layer}/example/check.js`, code, 'entryPoint']);
      }
    }
  }

  for (const [filePath, code, messageId] of cases) {
    const [result] = await eslint.lintText(code, { filePath });
    const errors = result.messages.filter((message) => message.severity === 2);
    if (messageId) {
      assert.ok(errors.some((message) => (
        message.ruleId === 'architecture/module-boundaries' && message.messageId === messageId
      )), code);
    } else {
      assert.deepEqual(errors, [], code);
    }
  }
});
