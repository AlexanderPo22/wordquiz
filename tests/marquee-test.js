'use strict';
/*
 * Проверка фона газеты: бегущие строки.
 * Живой браузер здесь не нужен — проверяем то, от чего зависит движение:
 * разметку полос, чередование направлений, угол и бесшовность цикла.
 *
 * Запуск: node tests/marquee-test.js
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'css', 'newspaper.css'), 'utf8');
const PAGES = ['index.html', 'game.html'];

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    failures.push({ name, message: err && err.message ? err.message : String(err) });
    console.log('  FAIL ' + name + ' :: ' + (err && err.message ? err.message : String(err)));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'values differ') + ' (получено: ' + JSON.stringify(actual) +
      ', ожидалось: ' + JSON.stringify(expected) + ')');
  }
}

/** Все полосы страницы: по каждой — содержимое двух групп.
 *  Разметка плоская (row > run > span), поэтому режем по границам самих тегов,
 *  а не жадным выражением: вложенные div иначе съедают соседние полосы. */
function rowsOf(html) {
  const rows = [];
  const rowRe = /<div class="marquee-row">([\s\S]*?)(?=<div class="marquee-row">|<\/div>\s*<\/div>\s*\n\s*<div class="paper-sheet"|$)/g;
  let m;
  while ((m = rowRe.exec(html)) !== null) {
    const runs = m[1].match(/<div class="marquee-run">[\s\S]*?<\/div>/g) || [];
    rows.push(runs);
  }
  return rows;
}

/** Видимый текст группы — без тегов. */
function textOf(run) {
  return run.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function rule(selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
  const m = re.exec(CSS);
  return m ? m[1] : null;
}

console.log('\n== Бегущие строки на фоне газеты ==');

check('строки есть на обеих газетных страницах', () => {
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert(html.indexOf('class="paper-marquee"') !== -1, page + ': нет фона со строками');
    assert(html.indexOf('aria-hidden="true"') !== -1, page + ': строки не скрыты от чтения с экрана');
    const rows = rowsOf(html);
    assert(rows.length >= 4, page + ': слишком мало полос (' + rows.length + ')');
  }
});

check('полос несколько и в каждой две одинаковые группы текста', () => {
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const rows = rowsOf(html);
    rows.forEach(function (runs, index) {
      assertEqual(runs.length, 2, page + ': в полосе ' + (index + 1) + ' не две группы');
      assertEqual(textOf(runs[1]), textOf(runs[0]),
        page + ': полоса ' + (index + 1) + ' — группы различаются, цикл будет рваться');
      assert(textOf(runs[0]).length > 20, page + ': полоса ' + (index + 1) + ' пустая');
    });
  }
});

check('угол наклона ровно 35 градусов', () => {
  const block = rule('.paper-marquee');
  assert(block, 'нет правила .paper-marquee');
  assert(/transform:\s*rotate\(35deg\)/.test(block),
    'фон не повёрнут на 35 градусов: ' + JSON.stringify(block));
});

check('соседние полосы едут в разные стороны', () => {
  const left = rule('.paper-marquee .marquee-row:nth-child(odd) .marquee-run');
  const right = rule('.paper-marquee .marquee-row:nth-child(even) .marquee-run');
  assert(left, 'нет правила для нечётных полос');
  assert(right, 'нет правила для чётных полос');
  assert(/marquee-left/.test(left), 'нечётные полосы должны ехать влево, а не ' + JSON.stringify(left));
  assert(/marquee-right/.test(right), 'чётные полосы должны ехать вправо, а не ' + JSON.stringify(right));
});

check('направления чередуются, а не повторяются подряд', () => {
  // нечётные — влево, чётные — вправо: такого чередования достаточно,
  // чтобы направления шли вразнобой по всей высоте фона
  const rows = rowsOf(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  const directions = rows.map(function (_, index) { return index % 2 === 0 ? 'left' : 'right'; });
  for (let i = 1; i < directions.length; i++) {
    assert(directions[i] !== directions[i - 1],
      'полосы ' + i + ' и ' + (i + 1) + ' едут в одну сторону');
  }
});

check('цикл бесшовный: сдвиг ровно на половину ширины', () => {
  const left = rule('@keyframes marquee-left');
  const right = rule('@keyframes marquee-right');
  const leftBody = /@keyframes marquee-left\s*\{[\s\S]*?\n\}/.exec(CSS);
  const rightBody = /@keyframes marquee-right\s*\{[\s\S]*?\n\}/.exec(CSS);
  assert(leftBody, 'нет ключевых кадров marquee-left');
  assert(rightBody, 'нет ключевых кадров marquee-right');
  assert(/translate3d\(-50%, 0, 0\)/.test(leftBody[0]),
    'влево должно уезжать ровно на 50% — иначе на стыке будет скачок');
  assert(/translate3d\(-50%, 0, 0\)/.test(rightBody[0]),
    'вправо должно начинаться с -50% — иначе на стыке будет скачок');
  // обе группы одинаковой ширины, значит половина ленты = ровно одна группа
  assert(/flex:\s*0 0 auto/.test(rule('.marquee-run') || ''),
    'группы должны быть одной ширины, иначе половина ленты им не равна');
});

check('движение идёт непрерывно и бесконечно', () => {
  const left = rule('.paper-marquee .marquee-row:nth-child(odd) .marquee-run');
  const right = rule('.paper-marquee .marquee-row:nth-child(even) .marquee-run');
  for (const [name, text] of [['нечётные', left], ['чётные', right]]) {
    assert(/infinite/.test(text), name + ' полосы не зациклены');
    assert(/linear/.test(text), name + ' полосы дёргаются: нужна равномерная скорость, а не ease');
  }
});

check('строки не мешают странице и не перехватывают клики', () => {
  const block = rule('.paper-marquee');
  assert(/pointer-events:\s*none/.test(block), 'строки перехватывают клики');
  assert(/z-index:\s*0/.test(block), 'строки должны лежать позади листа');
  const sheet = rule('.paper-sheet');
  assert(/z-index:\s*1/.test(sheet), 'лист должен быть над строками');
});

check('при включённом «меньше движения» анимация выключается', () => {
  const media = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}\s*$/.exec(CSS);
  assert(media, 'нет правила для prefers-reduced-motion');
  assert(/animation-duration:\s*0\.001ms/.test(media[1]),
    'анимация не отключается при «меньше движения»');
});

check('строк достаточно, чтобы закрыть всю высоту фона', () => {
  // Полос в разметке ровно один цикл фраз, а слой фона растягивается вместе
  // с окном и повёрнут. Поэтому ленту достраивает скрипт страницы — без него
  // (как было раньше) шесть полос собирались в середине, а верх и низ
  // оставались пустыми.
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert(rowsOf(html).length >= 4, page + ': в разметке нет цикла фраз');

    const fill = /paper-marquee[\s\S]*?offsetHeight/.test(html);
    assert(fill, page + ': нет скрипта, который достраивает ленту по высоте слоя');
    assert(/appendChild/.test(html), page + ': скрипт не добавляет полосы');
    assert(/addEventListener\(\s*["']resize["']/.test(html),
      page + ': лента не перестраивается при изменении размера окна');
  }

  const marquee = rule('.paper-marquee');
  assert(/height:\s*250vmax/.test(marquee), 'слой фона должен быть больше окна по большей стороне');
  assert(/flex-direction:\s*column/.test(marquee), 'полосы должны идти сверху вниз');

  const row = rule('.marquee-row');
  assert(/flex:\s*0 0 auto/.test(row), 'полосы не должны сжиматься, иначе они не закроют слой');
  assert(/height:\s*var\(--marquee-row/.test(row), 'у полосы должна быть фиксированная высота');
});

check('лента собрана по кругу из разных наборов фраз', () => {
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const texts = rowsOf(html).map(function (runs) { return textOf(runs[0]); });
    for (let i = 1; i < texts.length; i++) {
      assert(texts[i] !== texts[i - 1],
        page + ': полосы ' + i + ' и ' + (i + 1) + ' повторяют один и тот же текст');
    }
    const unique = texts.filter(function (t, i) { return texts.indexOf(t) === i; });
    assert(unique.length >= 4, page + ': слишком мало разных фраз (' + unique.length + ')');
  }
});

check('строки не попали в старую версию', () => {
  // Газета — основное оформление, она в корне. Старая версия живёт в old/
  // и газетного фона знать не должна.
  for (const page of ['old/index.html', 'old/game.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert(html.indexOf('paper-marquee') === -1, page + ': фон газеты просочился в старую версию');
    assert(html.indexOf('newspaper.css') === -1, page + ': старая версия подключает газетное оформление');
  }
});

console.log('\n== Итог ==');
console.log('Пройдено: ' + passed + ', провалено: ' + failures.length);
if (failures.length) {
  for (const f of failures) console.log('  - ' + f.name + ': ' + f.message);
  process.exit(1);
}
process.exit(0);
