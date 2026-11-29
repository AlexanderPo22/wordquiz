'use strict';
/*
 * Собирает tools/raw-pos.txt — леммы WordNet с пометками частей речи.
 *
 * Откуда берётся: english-wordnet (проект Princeton WordNet) в формате LMF,
 * по файлу на букву: src/yaml/entries-a.yaml … entries-z.yaml.
 * Каждая запись выглядит так:
 *
 *   light:
 *     a:
 *       sense: ...
 *     n:
 *       sense: ...
 *     v:
 *       sense: ...
 *
 * Одна буква у существительного, две у прилагательного (a — прилагательное,
 * s — прилагательное-спутник), r — наречие, v — глагол.
 *
 * На выходе — обычный текстовый файл, по строке на слово:
 *
 *   light na
 *   run nv
 *   quickly r
 *
 * Запуск: node tools/build-pos.js
 * Если файлы WordNet не скачаны, работает на кэше tools/raw-wordnet/.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const CACHE = path.join(ROOT, 'tools', 'raw-wordnet');
const OUTPUT = path.join(ROOT, 'tools', 'raw-pos.txt');

const BASE = 'https://raw.githubusercontent.com/globalwordnet/english-wordnet/main/src/yaml/';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');

/* Код части речи; буква как её пишет WordNet, а не как её зовут в словаре. */
const POS_CODE = {
  n: 'n', // существительное
  v: 'v', // глагол
  a: 'a', // прилагательное
  s: 'a', // прилагательное-спутник: показывается в промах, но тегается как «прил.»
  r: 'r' // наречие
};

function download(url, redirects) {
  return new Promise(function (resolve, reject) {
    https.get(url, { headers: { 'user-agent': 'wordquiz-build' } }, function (response) {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        if ((redirects || 0) > 5) { reject(new Error('слишком много перенаправлений')); return; }
        response.resume();
        download(new URL(response.headers.location, url).toString(), (redirects || 0) + 1).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) { reject(new Error('HTTP ' + response.statusCode)); return; }
      const chunks = [];
      response.on('data', function (chunk) { chunks.push(chunk); });
      response.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    }).on('error', reject);
  });
}

/** Разбор одного файла: возвращает { word: 'nv' } для английских слов из a–z. */
function parseEntries(yaml, into) {
  let current = null;
  for (const rawLine of yaml.split(/\r?\n/)) {
    if (!rawLine) continue;
    // запись: строка без отступа, заканчивается двоеточием
    if (/^[^\s#][^:]*:\s*$/.test(rawLine)) {
      const key = rawLine.slice(0, -1).trim();
      // нам нужны только простые слова: строчные буквы, без пробелов и дефисов
      current = /^[a-z]{3,10}$/.test(key) ? key : null;
      continue;
    }
    if (!current) continue;
    // часть речи: отступ ровно два пробела, одна буква и двоеточие
    const match = /^ {2}([nvarsp]):\s*$/.exec(rawLine);
    if (!match) continue;
    const code = POS_CODE[match[1]];
    if (!code) continue;
    const before = into[current] || '';
    if (before.indexOf(code) === -1) into[current] = before + code;
  }
}

async function main() {
  const into = Object.create(null);
  let fromCache = 0;
  for (const letter of LETTERS) {
    const file = path.join(CACHE, 'entries-' + letter + '.yaml');
    let text = null;
    if (fs.existsSync(file) && !process.env.REFRESH) {
      text = fs.readFileSync(file, 'utf8');
      fromCache++;
    } else {
      try {
        text = await download(BASE + 'entries-' + letter + '.yaml', 0);
        fs.mkdirSync(CACHE, { recursive: true });
        fs.writeFileSync(file, text, 'utf8');
        console.log('entries-' + letter + '.yaml: скачано ' + text.length + ' символов');
      } catch (err) {
        if (fs.existsSync(file)) {
          text = fs.readFileSync(file, 'utf8');
          fromCache++;
        } else {
          console.log('entries-' + letter + '.yaml: пропущено (' + err.message + ')');
          continue;
        }
      }
    }
    parseEntries(text, into);
  }

  const words = Object.keys(into).sort();
  const lines = words.map(function (word) { return word + ' ' + into[word]; });
  const header = [
    'Пометки частей речи из WordNet 3.1 (english-wordnet).',
    'Формат строки: слово и набор букв частей речи без пробелов:',
    'n — существительное, v — глагол, a — прилагательное, r — наречие.',
    'Собрано tools/build-pos.js. Не править вручную.',
    ''
  ];
  fs.writeFileSync(OUTPUT, header.concat(lines).join('\n') + '\n', 'utf8');

  const counts = { n: 0, v: 0, a: 0, r: 0, multi: 0 };
  for (const word of words) {
    const tags = into[word];
    for (const tag of tags) counts[tag]++;
    if (tags.length > 1) counts.multi++;
  }
  console.log('\nСлов с пометками: ' + words.length + ' (из кэша: ' + fromCache + ' файлов из ' + LETTERS.length + ')');
  console.log('сущ.: ' + counts.n + ', глаголов: ' + counts.v + ', прил.: ' + counts.a +
    ', наречий: ' + counts.r + ', слов сразу нескольких частей речи: ' + counts.multi);
  console.log('Файл: ' + OUTPUT);
}

main().catch(function (err) {
  console.error('Сборка пометок не удалась: ' + (err && err.message ? err.message : err));
  process.exit(1);
});
