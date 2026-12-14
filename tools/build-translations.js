'use strict';
/*
 * Переводит слова словаря на русский язык по заготовке переводов
 * и приписывает их к js/wordlist.js.
 *
 * Заготовка — tools/translations.txt, по строке на слово:
 *
 *   light — свет
 *   bank — банк, берег
 *
 * Слово и перевод разделены длинным тире (—), разные значения — точкой с запятой.
 * Одна строка может задавать сразу несколько форм, они пишутся через слеш:
 *
 *   eat/eats — есть, кушать
 *
 * Слова, которых нет в словаре, просто пропускаются (о них скрипт сообщает).
 *
 * Запуск: node tools/build-translations.js
 * Скрипт можно запускать сколько угодно раз подряд: файл не растёт.
 * После пересборки словаря (tools/build-wordlist.js) переводы нужно
 * применить заново — в свежем файле их ещё нет.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'tools', 'translations.txt');
const WORDLIST = path.join(ROOT, 'js', 'wordlist.js');

/*
 * Границы блока переводов в готовом словаре: от строки-комментария
 * до объявления самого словаря, после которого идёт его «оглавление»
 * (words, index, byLength, …). Эти строки есть только в приписке переводов,
 * поэтому искать их можно и без начала блока.
 */
const BLOCK_START = '  /* Переводы на русский';
const BLOCK_END = '  root.Dictionary = {';

/** Слова готового словаря: вытаскиваем их из строки RAW. */
function readDictionary() {
  const text = fs.readFileSync(WORDLIST, 'utf8');
  const start = text.indexOf('var RAW =');
  const end = text.indexOf('var TAGS =');
  if (start === -1 || end === -1) throw new Error('в js/wordlist.js не найдены исходные строки');
  const literals = text.slice(start, end).match(/'[^']*'/g) || [];
  return new Set(literals.map(function (lit) { return lit.slice(1, -1); }).join('').split(/\s+/).filter(Boolean));
}

/**
 * Заготовка → список пар «слово → перевод».
 * Перевод не может содержать «|» и «'»: он попадает в строку JS.
 */
function readTranslations() {
  if (!fs.existsSync(SOURCE)) throw new Error('нет файла ' + SOURCE);
  const pairs = [];
  const problems = [];
  const phrases = [];
  const lines = fs.readFileSync(SOURCE, 'utf8').split(/\r?\n/);
  lines.forEach(function (line, index) {
    const text = line.trim();
    if (!text || text.charAt(0) === '#') return;
    const sep = text.indexOf('—');
    if (sep === -1) { problems.push('строка ' + (index + 1) + ': нет длинного тире'); return; }
    const head = text.slice(0, sep).trim().toLowerCase();
    const body = text.slice(sep + 1).trim();
    if (!head || !body) { problems.push('строка ' + (index + 1) + ': пустое слово или перевод'); return; }
    if (/['|]/.test(body)) { problems.push('строка ' + (index + 1) + ': в переводе нельзя использовать \' и |'); return; }
    for (const word of head.split('/')) {
      const clean = word.trim();
      if (!/^[a-z]{1,12}$/.test(clean)) {
        // Словарь хранит только одиночные слова без пробелов, поэтому
        // словосочетания («wake up») сюда не попадут — это не ошибка заготовки.
        phrases.push(clean);
        continue;
      }
      pairs.push({ word: clean, ru: body });
    }
  });
  return { pairs: pairs, problems: problems, phrases: phrases };
}

/** Текст блока переводов: комментарий, объявление RU и разбор строки. */
function buildBlock(pairs) {
  const entries = pairs.map(function (pair) { return pair.word + '|' + pair.ru.replace(/ /g, '_'); });
  const chunks = [];
  for (let i = 0; i < entries.length; i += 6) {
    chunks.push("  '" + entries.slice(i, i + 6).join(' ') + " '");
  }
  const listText = chunks.map(function (line, index) {
    return line + (index === chunks.length - 1 ? ';' : ' +');
  }).join('\n');
  return [
    BLOCK_START + ': «слово|перевод слово|перевод …». */',
    '  var RU =',
    chunks.length ? listText : "  '';",
    '  var ru = Object.create(null);',
    "  var ruPairs = RU.split(/\\s+/).filter(Boolean);",
    '  for (var r = 0; r < ruPairs.length; r++) {',
    "    var ruPair = ruPairs[r].split('|');",
    '    if (ruPair.length !== 2 || !index[ruPair[0]]) continue;',
    "    ru[ruPair[0]] = ruPair[1].replace(/_/g, ' ');",
    '  }',
    ''
  ].join('\n') + '\n';
}

/*
 * Убирает из файла уже записанный блок переводов: от комментария
 * до начала блока. Если перевода раньше не было, файл не меняется.
 */
function stripBlock(text) {
  const at = text.indexOf(BLOCK_START);
  if (at === -1) return text;
  const listAt = text.indexOf(BLOCK_END, at);
  if (listAt === -1) throw new Error('не удалось найти конец блока переводов в js/wordlist.js');
  let tail = text.slice(listAt);
  while (tail.charAt(0) === '\n') tail = tail.slice(1);
  return text.slice(0, at) + tail;
}

function render(pairs) {
  const text = stripBlock(fs.readFileSync(WORDLIST, 'utf8'));
  const listAt = text.indexOf(BLOCK_END);
  if (listAt === -1) throw new Error('в js/wordlist.js не найден блок переводов');

  let out = text.slice(0, listAt) + buildBlock(pairs) + '\n' + text.slice(listAt);
  // ссылка на переводы в самом словаре ставится один раз
  if (out.indexOf('translationOf:') === -1) {
    out = out.replace('\n' + BLOCK_END + '\n', '\n' + BLOCK_END + '\n' +
      '    /** Перевод на русский или пустая строка. */\n' +
      "    translationOf: function (word) { return ru[String(word).toLowerCase()] || ''; },\n" +
      '    translations: ru,\n');
  }
  fs.writeFileSync(WORDLIST, out, 'utf8');
}

const dictionary = readDictionary();
const prepared = readTranslations();
const pairs = [];
const seen = new Set();
const unknown = [];
for (const pair of prepared.pairs) {
  if (!dictionary.has(pair.word)) { unknown.push(pair.word); continue; }
  if (seen.has(pair.word)) continue; // побеждает первая строка заготовки
  seen.add(pair.word);
  pairs.push(pair);
}

render(pairs);

if (prepared.problems.length) {
  console.log('Ошибки в заготовке:');
  for (const problem of prepared.problems.slice(0, 20)) console.log('  - ' + problem);
}
if (prepared.phrases.length) {
  console.log('Словосочетания пропущены, словарь хранит только отдельные слова (' +
    prepared.phrases.length + '): ' + prepared.phrases.slice(0, 10).join(', ') +
    (prepared.phrases.length > 10 ? ' …' : ''));
}
if (unknown.length) {
  console.log('Слов из заготовки нет в словаре (' + unknown.length + '): ' + unknown.slice(0, 40).join(', ') +
    (unknown.length > 40 ? ' …' : ''));
}
console.log('\nПереводов записано: ' + pairs.length + ' из ' + dictionary.size + ' слов');
console.log('Файл: ' + WORDLIST);

if (prepared.problems.length) process.exit(1);
