'use strict';
/*
 * Собирает js/wordlist.js — словарь игры: частотные английские слова
 * длиной 3–10 букв вместе с пометками частей речи.
 * Запуск: node tools/build-wordlist.js
 *
 * Откуда слова. Ядро — частотный список google-10000-english
 * (tools/raw-clean.txt). К нему добавляются слова, которые:
 *   * есть в орфографическом списке tools/raw-words-alpha.txt;
 *   * встречаются в частотном списке субтитров tools/raw-frequency.txt
 *     (в среднем хотя бы 5 раз на 90 миллионов слов, либо 60 раз при редкой
 *     первой букве — иначе слова на q, x, z не попали бы никогда);
 *   * не короче 3 и не длиннее 10 букв.
 *
 * Пометки частей речи берутся из tools/raw-pos.txt (WordNet, собирается
 * tools/build-pos.js): в файле у каждого слова набор букв n/v/a/r.
 * Если слова в WordNet нет (имена, аббревиатуры, свежие заимствования),
 * пометка пустая: оно попадает в «любые», но не в конкретную часть речи.
 *
 * Формат готового файла (его читает и браузер, и тесты):
 *   var RAW = '... слова через пробел ...';
 *   var TAGS = 'слово:теги слово:теги ...';   // только для слов с пометкой
 *   root.Dictionary = { words, index, byLength, pos, byPos, ... }
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INPUTS = ['tools/raw-clean.txt'];
const FREQUENCY = 'tools/raw-frequency.txt';
const SPELLING = 'tools/raw-words-alpha.txt';
const POS = 'tools/raw-pos.txt';
const OUTPUT = path.join(ROOT, 'js', 'wordlist.js');

const MIN_LEN = 3;
const MAX_LEN = 10;

const BLOCK = new Set(require('./blocklist.js'));

/* Порог частоты и «бонус» для редких первых букв — см. шапку файла. */
const MIN_FREQ = 30;
const MIN_FREQ_COMMON = 15;
const COMMON_FIRST = 'etaoinshrdlucm';

function readLines(rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, 'utf8').split(/\r?\n/);
}

/** Частотное ядро: слова из google-10000-english. */
function collectCore() {
  const found = new Set();
  for (const rel of INPUTS) {
    const lines = readLines(rel);
    if (!lines) continue;
    for (const rawLine of lines) {
      const word = rawLine.trim().toLowerCase();
      if (!/^[a-z]+$/.test(word)) continue;
      if (word.length < MIN_LEN || word.length > MAX_LEN) continue;
      if (BLOCK.has(word)) continue;
      found.add(word);
    }
  }
  return found;
}

/** Частоты по субтитрам: слово → сколько раз встретилось. */
function readFrequencies() {
  const map = new Map();
  const lines = readLines(FREQUENCY);
  if (!lines) return map;
  for (const line of lines) {
    const match = /^([a-z][a-z'-]*)\s+(\d+)/.exec(line.trim().toLowerCase());
    if (!match) continue;
    const word = match[1].replace(/[^a-z]/g, '');
    if (!word) continue;
    map.set(word, (map.get(word) || 0) + Number(match[2]));
  }
  return map;
}

/** Добавка к ядру: английские слова, которые действительно встречаются в речи. */
function collectExtra(core, frequencies) {
  const lines = readLines(SPELLING);
  if (!lines || frequencies.size === 0) return [];
  const extra = [];
  for (const rawLine of lines) {
    const word = rawLine.trim().toLowerCase();
    if (!/^[a-z]+$/.test(word)) continue;
    if (word.length < MIN_LEN || word.length > MAX_LEN) continue;
    if (core.has(word) || BLOCK.has(word)) continue;
    const weight = frequencies.get(word) || 0;
    const threshold = COMMON_FIRST.indexOf(word.charAt(0)) === -1 ? MIN_FREQ_COMMON : MIN_FREQ;
    if (weight < threshold) continue;
    extra.push(word);
  }
  return extra;
}

/** Пометки частей речи: слово → 'n', 'nv', 'a' и т. п. */
function readPos() {
  const map = new Map();
  const lines = readLines(POS);
  if (!lines) return map;
  for (const line of lines) {
    const match = /^([a-z]{3,10}) ([nvar]{1,4})$/.exec(line.trim().toLowerCase());
    if (!match) continue;
    map.set(match[1], match[2].split('').sort().join(''));
  }
  return map;
}

function collectWords(pos) {
  const core = collectCore();
  const frequencies = readFrequencies();
  const extra = collectExtra(core, frequencies);
  const known = new Set([...core, ...extra]);
  const spelling = new Set((readLines(SPELLING) || []).map(line => line.trim()));
  for (const [word, tags] of Array.from(pos)) {
    if (!known.has(word) || !tags.includes('n')) continue;
    const plural = /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies'
      : word + (/(s|x|z|ch|sh)$/.test(word) ? 'es' : 's');
    if (plural.length > MAX_LEN || known.has(plural) || BLOCK.has(plural) || !spelling.has(plural)) continue;
    extra.push(plural);
    known.add(plural);
    pos.set(plural, 'n');
  }
  const all = Array.from(core).concat(extra).sort(function (a, b) {
    return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  });
  return all;
}

/** Разбивает длинную строку на куски — иначе получится одна строка на мегабайт. */
function chunksOf(text, perLine, indent) {
  const parts = text.split(' ');
  const lines = [];
  for (let i = 0; i < parts.length; i += perLine) {
    lines.push(indent + "'" + parts.slice(i, i + perLine).join(' ') + " '");
  }
  return lines;
}

function joinChunks(lines) {
  return lines.map(function (line, index) {
    return line + (index === lines.length - 1 ? ';' : ' +');
  }).join('\n');
}

function render(words, pos) {
  const stats = {};
  for (const w of words) stats[w.length] = (stats[w.length] || 0) + 1;
  const meta = Object.keys(stats)
    .sort(function (a, b) { return a - b; })
    .map(function (len) { return len + ':' + stats[len]; })
    .join(', ');

  const tagged = words.filter(function (w) { return pos.has(w); });
  const posStats = { n: 0, v: 0, a: 0, r: 0 };
  for (const w of tagged) for (const tag of pos.get(w)) posStats[tag]++;
  const posMeta = 'n:' + posStats.n + ', v:' + posStats.v +
    ', a:' + posStats.a + ', r:' + posStats.r;

  const tagText = tagged.map(function (w) { return w + ':' + pos.get(w); }).join(' ');

  return [
    '/* Сгенерировано автоматически: node tools/build-wordlist.js. Не править вручную. */',
    '/* Слов: ' + words.length + '. По длинам: ' + meta + ' */',
    '/* Части речи (WordNet): ' + tagged.length + ' слов с пометкой — ' + posMeta + ' */',
    '/* Переводы на русский приписывает tools/build-translations.js: здесь их нет. */',
    '(function (root) {',
    "  'use strict';",
    '  var RAW =',
    joinChunks(chunksOf(words.join(' '), 14, '  ')),
    '  var TAGS =',
    joinChunks(chunksOf(tagText, 8, '  ')),
    "  var words = RAW.split(/\\s+/).filter(Boolean);",
    '  var index = Object.create(null);',
    '  var byLength = Object.create(null);',
    '  var pos = Object.create(null);',
    '  var byPos = Object.create(null);',
    '  for (var i = 0; i < words.length; i++) {',
    '    var w = words[i];',
    '    index[w] = true;',
    '    (byLength[w.length] || (byLength[w.length] = [])).push(w);',
    '  }',
    "  var tagged = TAGS.split(/\\s+/).filter(Boolean);",
    '  for (var t = 0; t < tagged.length; t++) {',
    "    var pair = tagged[t].split(':');",
    '    if (pair.length !== 2 || !index[pair[0]]) continue;',
    '    pos[pair[0]] = pair[1];',
    '    for (var k = 0; k < pair[1].length; k++) {',
    '      var code = pair[1].charAt(k);',
    '      (byPos[code] || (byPos[code] = [])).push(pair[0]);',
    '    }',
    '  }',
    '  var ru = Object.create(null);',
    "  var RU = '';",
    '  var ruPairs = RU.split(/\\s+/).filter(Boolean);',
    '  for (var r = 0; r < ruPairs.length; r++) {',
    "    var ruPair = ruPairs[r].split('|');",
    '    if (ruPair.length !== 2 || !index[ruPair[0]]) continue;',
    '    ru[ruPair[0]] = ruPair[1];',
    '  }',
    '  root.Dictionary = {',
    '    words: words,',
    '    index: index,',
    '    byLength: byLength,',
    '    pos: pos,',
    '    byPos: byPos,',
    '    translations: ru,',
    '    minLength: ' + MIN_LEN + ',',
    '    maxLength: ' + MAX_LEN + ',',
    '    has: function (word) { return index[String(word).toLowerCase()] === true; },',
    '    byLengthSorted: function (len) { return (byLength[len] || []).slice(); },',
    '    /** Коды частей речи слова: например «свет» — «anrv». Пустая строка, если пометки нет. */',
    '    tagsOf: function (word) { return pos[String(word).toLowerCase()] || \'\'; },',
    '    hasPos: function (word, code) { return (pos[String(word).toLowerCase()] || \'\').indexOf(code) !== -1; },',
    '    /** Слова с этой частью речи; для неизвестного кода — пустой список. */',
    '    withPos: function (code) { return (byPos[code] || []).slice(); },',
    '    /** Перевод на русский или пустая строка. */',
    "    translationOf: function (word) { return ru[String(word).toLowerCase()] || ''; }",
    '  };',
    '})(typeof window !== "undefined" ? window : globalThis);',
    ''
  ].join('\n');
}

const pos = readPos();
const words = collectWords(pos);
fs.writeFileSync(OUTPUT, render(words, pos), 'utf8');

/*
 * Обратная проверка: читаем готовый файл, вытаскиваем строковые литералы,
 * склеиваем и сверяем со исходным списком. Ловит склейку слов на границах
 * кусков строки — именно так в словарь когда-то попало «activeactors».
 */
function literalsBetween(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('проверка не пройдена: не найдено объявление ' + from + ' в ' + OUTPUT);
  }
  const literals = source.slice(start, end).match(/'[^']*'/g) || [];
  return literals.map(function (lit) { return lit.slice(1, -1); }).join('');
}

function verify(expected) {
  const source = fs.readFileSync(OUTPUT, 'utf8');
  const decoded = literalsBetween(source, 'var RAW =', 'var TAGS =').split(/\s+/).filter(Boolean);
  const expectedSet = new Set(expected);
  const decodedSet = new Set(decoded);
  if (decoded.length !== expected.length) {
    throw new Error('проверка не пройдена: слов в файле ' + decoded.length + ', ожидалось ' + expected.length);
  }
  for (const word of decoded) {
    if (!expectedSet.has(word)) throw new Error('проверка не пройдена: лишнее слово «' + word + '»');
  }
  for (const word of expected) {
    if (!decodedSet.has(word)) throw new Error('проверка не пройдена: потеряно слово «' + word + '»');
  }
}

/** Пометки тоже сверяем: иначе опечатка в теге тихо испортит фильтр частей речи. */
function verifyTags(expectedWords) {
  const source = fs.readFileSync(OUTPUT, 'utf8');
  const text = literalsBetween(source, 'var TAGS =', 'var words = RAW').trim();
  const known = new Set(expectedWords);
  const seen = new Set();
  if (!text) throw new Error('проверка не пройдена: пометки частей речи не записаны');
  for (const pair of text.split(/\s+/)) {
    const parts = pair.split(':');
    if (parts.length !== 2) throw new Error('проверка не пройдена: битая пометка «' + pair + '»');
    if (!known.has(parts[0])) throw new Error('проверка не пройдена: пометка для чужого слова «' + parts[0] + '»');
    if (!/^[nvar]{1,4}$/.test(parts[1])) throw new Error('проверка не пройдена: неизвестная часть речи «' + parts[1] + '»');
    if (seen.has(parts[0])) throw new Error('проверка не пройдена: пометка продублирована у «' + parts[0] + '»');
    seen.add(parts[0]);
  }
  const withoutTags = expectedWords.filter(function (w) { return !seen.has(w); });
  console.log('Слов без пометки части речи: ' + withoutTags.length + ' (имена, аббревиатуры и т. п.)');
}

verify(words);
verifyTags(words);

/*
 * Переводы живут в отдельной заготовке (tools/translations.txt) и
 * приписываются к готовому файлу командой tools/build-translations.js:
 * держать их здесь неудобно — их правят гораздо чаще, чем список слов.
 */
console.log('Слов записано: ' + words.length);
console.log('Файл: ' + OUTPUT);
console.log('Обратная проверка: ок');
