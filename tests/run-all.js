'use strict';
/*
 * Запускает все проверки подряд: логику, страницы и чистоту словаря.
 * Запуск: node tests/run-all.js
 */

const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const steps = [
  { title: 'Словарь: сборка и обратная проверка', file: 'tools/build-wordlist.js' },
  { title: 'Словарь: переводы на русский', file: 'tools/build-translations.js' },
  { title: 'Словарь: чёрный список', file: 'tools/check-blocklist.js' },
  { title: 'Газета: сборка бегущих строк', file: 'tools/build-marquee.js' },
  { title: 'Логика игры', file: 'tests/run-tests.js' },
  { title: 'Страницы: настройки и игра', file: 'tests/pages-test.js' },
  { title: 'Страницы: газетные копии', file: 'tests/newspaper-test.js' },
  { title: 'Газета: бегущие строки на фоне', file: 'tests/marquee-test.js' },
  { title: 'Газета: движение строк в браузере', file: 'tests/marquee-live.js' },
  { title: 'Газета: покрытие фона строками', file: 'tests/marquee-cover.js' },
  { title: 'Газета: поведение страницы в браузере', file: 'tests/paper-live.js' },
  { title: 'Газета: вёрстка на телефоне', file: 'tests/paper-mobile.js' }
];

let failed = 0;
for (const step of steps) {
  console.log('\n### ' + step.title + ' (' + step.file + ')');
  const result = spawnSync(process.execPath, [path.join(ROOT, step.file)], {
    stdio: 'inherit',
    cwd: ROOT
  });
  if (result.status !== 0) {
    failed++;
    console.log('!!! шаг завершился с кодом ' + result.status);
  }
}

console.log('\n' + (failed === 0
  ? 'Все проверки пройдены.'
  : 'Провалено шагов: ' + failed));
process.exit(failed === 0 ? 0 : 1);
