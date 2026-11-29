'use strict';
/*
 * Проверяет, что в собранном словаре нет слов из чёрного списка,
 * и заодно — что пометки частей речи записаны для реальных слов словаря.
 * Исходные списки проверяются для справки: там такие слова есть по определению,
 * их отсекает сборка. Запуск: node tools/check-blocklist.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BLOCK = require('./blocklist.js');

function wordsOf(file) {
  if (!fs.existsSync(file)) return new Set();
  return new Set(
    fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map(function (line) { return line.trim().toLowerCase(); })
      .filter(function (word) { return /^[a-z]{3,10}$/.test(word); })
  );
}

function literalsBetween(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to);
  if (start === -1 || end === -1) return '';
  return (source.slice(start, end).match(/'[^']*'/g) || [])
    .map(function (lit) { return lit.slice(1, -1); })
    .join('');
}

function wordsOfBuilt(file) {
  const source = fs.readFileSync(file, 'utf8');
  return new Set(literalsBetween(source, 'var RAW =', 'var TAGS =').split(/\s+/).filter(Boolean));
}

/** Пометки частей речи: сколько слов с тегом и нет ли тега у чужого слова. */
function checkTags(file, words) {
  const source = fs.readFileSync(file, 'utf8');
  const text = literalsBetween(source, 'var TAGS =', 'var words = RAW').trim();
  const problems = [];
  const seen = new Set();
  let tagged = 0;
  for (const pair of text.split(/\s+/).filter(Boolean)) {
    const parts = pair.split(':');
    if (parts.length !== 2) { problems.push('битая пометка «' + pair + '»'); continue; }
    if (!words.has(parts[0])) problems.push('пометка для слова вне словаря «' + parts[0] + '»');
    if (!/^[nvar]{1,4}$/.test(parts[1])) problems.push('неизвестная часть речи у «' + parts[0] + '»: ' + parts[1]);
    if (seen.has(parts[0])) problems.push('пометка продублирована у «' + parts[0] + '»');
    seen.add(parts[0]);
    tagged++;
  }
  console.log(file + ': пометок частей речи ' + tagged + ' из ' + words.size + ' слов' +
    (problems.length ? ', ошибок: ' + problems.length + ' → ' + problems.slice(0, 5).join('; ') : ''));
  return problems.length;
}

let errors = 0;
const targets = [
  { rel: 'tools/raw-clean.txt', built: false },
  { rel: 'js/wordlist.js', built: true }
];

for (const target of targets) {
  const file = path.join(ROOT, target.rel);
  if (!fs.existsSync(file)) continue;
  const set = target.built ? wordsOfBuilt(file) : wordsOf(file);
  const hits = BLOCK.filter(function (word) { return set.has(word); });
  if (target.built) errors += hits.length;
  console.log(target.rel + ': слов ' + set.size + ', из чёрного списка: ' + hits.length +
    (hits.length ? ' → ' + hits.slice(0, 12).join(', ') + (hits.length > 12 ? ' …' : '') : ''));
  if (target.built) errors += checkTags(file, set);
}

console.log(errors === 0
  ? '\nВ собранном словаре нежелательных слов нет, пометки частей речи корректны.'
  : '\nВ собранном словаре проблемы: ' + errors);
process.exit(errors === 0 ? 0 : 1);
