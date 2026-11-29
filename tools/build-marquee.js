'use strict';
/*
 * Готовит разметку бегущих строк для газетных страниц.
 *
 * Полос много (слой фона выше экрана в 2 раза и повёрнут), поэтому держать
 * их в HTML руками неудобно. Скрипт собирает сплошную ленту из набора фраз
 * и подставляет её в обе газетные страницы между метками.
 *
 * Запуск: node tools/build-marquee.js
 * Повторный запуск не меняет файлы (скрипт идемпотентный).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PAGES = [
  { file: 'index.html', rows: 26 },
  { file: 'game.html', rows: 26 }
];
const START = '<!-- marquee:start -->';
const END = '<!-- marquee:end -->';

/* Наборы фраз. Их повторяем по кругу, пока не наберётся нужное число полос:
   соседние полосы всегда с разным текстом и едут в разные стороны. */
const SETS = {
  settings: [
    ['The Daily Word', 'Выпуск для настроек', 'Лондон, редакция', 'Соберите слова', 'Одно слово в день', 'Кроссворд утреннего выпуска'],
    ['Словарь английского языка', 'Поле из букв', 'Очки за длину слова', 'Скорость и внимание', 'Каждое слово на счёт'],
    ['Часть речи', 'Существительное', 'Глагол', 'Прилагательное', 'Наречие', 'Перевод'],
    ['Три уровня сложности', 'Три пресета', 'Поле от 4 до 10', 'Время раунда', 'Настройки применяются сразу'],
    ['Режим «Рядом»', 'Режим «Любые»', 'Режим «Найди слово»', 'Режим «Выучить слова» — скоро'],
    ['The Daily Word', 'Цена: одно слово', 'Печатается в Лондоне', 'Специальный выпуск', 'Крупным шрифтом']
  ],
  game: [
    ['The Daily Word', 'Игровой выпуск', 'Соберите слова', 'Одно слово в день', 'Поле из букв', 'Очки за длину слова'],
    ['Найдите слово', 'Буквы по всему полю', 'Время добавляется за находку', 'Каждое слово на счёт', 'Скорость и внимание'],
    ['Рядом', 'Любые', 'Найди слово', 'Выучить слова — скоро', 'Перевод под словом'],
    ['Словарь английского языка', 'Кнопка «Заново»', 'Раунд по таймеру', 'Итоги в конце выпуска', 'Печатается в Лондоне'],
    ['The Daily Word', 'Цена: одно слово', 'Крупным шрифтом', 'Специальный выпуск', 'Редакция рекомендует'],
    ['Одно слово в день', 'Проверка по словарю', 'Поле от 4 до 10', 'Три уровня сложности', 'Три пресета']
  ]
};

/** Одна группа текста внутри полосы. */
function run(words) {
  return '<div class="marquee-run">' +
    words.map(function (word) { return '<span>' + word + '</span>'; }).join('') +
    '</div>';
}

/**
 * Полоса целиком: текст повторён дважды.
 * Именно поэтому сдвиг на 50% ширины проходит без шва.
 */
function row(words) {
  const group = run(words);
  return '  <div class="marquee-row">' + group + group + '</div>';
}

function buildMarquee(kind, count) {
  const sets = SETS[kind];
  if (!sets) throw new Error('неизвестный набор фраз: ' + kind);
  // В разметке лежит ровно один цикл фраз. Сколько полос нужно на самом деле,
  // зависит от размера окна, поэтому лента повторяется скриптом страницы:
  // он клонирует эти полосы, пока они не закроют слой целиком.
  const rows = sets.map(row);
  const needed = Math.max(count, 0);
  return [
    '<!-- Бегущие строки на фоне: полосы под 35°, соседние едут в разные стороны.',
    '     Текст в каждой полосе повторён дважды — на этом и держится бесшовный цикл.',
    '     Здесь лежит один цикл фраз; сколько полос нужно, зависит от размера окна,',
    '     поэтому лента достраивается скриптом внизу страницы (см. newspaper-marquee).',
    '     aria-hidden: это оформление, читать его не нужно. -->',
    '<div class="paper-marquee" aria-hidden="true">',
    rows.join('\n'),
    '</div>',
    '<script>',
    '  /* Достраивает ленту полос, пока она не закроет весь слой фона. */',
    '  (function () {',
    '    var layer = document.querySelector(".paper-marquee");',
    '    if (!layer) return;',
    '    var originals = Array.prototype.slice.call(layer.children);',
    '    if (!originals.length) return;',
    '    function fill() {',
    '      /* offsetHeight, а не getBoundingClientRect: слой повёрнут на 35°,',
    '         и прямоугольник описывает повёрнутый слой целиком. */',
    '      var rowHeight = originals[0].offsetHeight;',
    '      if (!rowHeight) return;',
    '      /* Полосы должны закрыть слой ЦЕЛИКОМ по его собственной высоте.',
    '         Слой больше окна (250vmax), поэтому полос нужно много. */',
    '      var need = Math.ceil(layer.offsetHeight / rowHeight) + 2;',
    '      var index = 0;',
    '      var guard = need * 3;',
    '      while (layer.children.length < need && index < guard) {',
    '        layer.appendChild(originals[index % originals.length].cloneNode(true));',
    '        index++;',
    '      }',
    '    }',
    '    fill();',
    '    window.addEventListener("resize", fill);',
    '  })();',
    '</script>'
  ].join('\n');
}

/** Вставляет готовую ленту между метками (или вместо старого блока). */
function applyTo(text, block) {
  if (text.indexOf(START) !== -1 && text.indexOf(END) !== -1) {
    const from = text.indexOf(START);
    const to = text.indexOf(END) + END.length;
    return text.slice(0, from) + START + '\n' + block + '\n' + END + text.slice(to);
  }
  // первый запуск: заменяем прежний блок целиком
  const old = /<!-- Бегущие строки на фоне:[\s\S]*?<div class="paper-marquee"[\s\S]*?\n<\/div>/;
  if (!old.test(text)) throw new Error('не найдено место для ленты строк');
  return text.replace(old, START + '\n' + block + '\n' + END);
}

let changed = 0;
for (const page of PAGES) {
  const file = path.join(ROOT, page.file);
  const before = fs.readFileSync(file, 'utf8');
  const kind = page.file.indexOf('game') !== -1 ? 'game' : 'settings';
  const after = applyTo(before, buildMarquee(kind, page.rows));
  if (after !== before) {
    fs.writeFileSync(file, after, 'utf8');
    changed++;
    console.log(page.file + ': обновлено, фраз в цикле ' + SETS[kind].length);
  } else {
    console.log(page.file + ': без изменений');
  }
}

console.log('\nГотово. Файлов изменено: ' + changed);
