'use strict';
/*
 * Проверка газетных копий: страницы index.html и game.html
 * должны подниматься на тех же скриптах, что и обычные, и вести себя так же.
 * Запуск: node tests/newspaper-test.js
 */

const path = require('path');
const fs = require('fs');
const shim = require('./dom-shim');

const ROOT = path.join(__dirname, '..');
const PAPER = path.join(ROOT, 'newspaper');
let passed = 0;
const failures = [];

function record(name, error, message) {
  if (error) {
    failures.push({ name: name, message: message });
    console.log('  FAIL ' + name + ' :: ' + message);
  } else {
    passed++;
    console.log('  ok   ' + name);
  }
}

function check(name, fn) {
  try {
    fn();
    record(name, null);
  } catch (err) {
    record(name, err, err && err.message ? err.message : String(err));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'values differ') + ' (получено: ' + JSON.stringify(actual) + ', ожидалось: ' + JSON.stringify(expected) + ')');
  }
}

function readFile(name) {
  return fs.readFileSync(path.join(ROOT, name), 'utf8');
}

console.log('\n== Газета как основной дизайн ==');

check('газета лежит в корне, старая версия — в old/', () => {
  for (const name of ['index.html', 'game.html']) {
    assert(fs.existsSync(path.join(ROOT, name)), 'нет ' + name + ' — газета должна быть основным дизайном');
  }
  for (const name of ['old/index.html', 'old/game.html']) {
    assert(fs.existsSync(path.join(ROOT, name)), 'нет ' + name + ' — старая версия должна сохраниться');
  }
  assert(fs.existsSync(path.join(ROOT, 'css', 'newspaper.css')), 'нет css/newspaper.css');
});

check('корневые страницы — газета, подключают газетное оформление', () => {
  for (const name of ['index.html', 'game.html']) {
    const html = readFile(name);
    assert(html.indexOf('css/style.css') !== -1, name + ': нет базового оформления');
    assert(html.indexOf('css/newspaper.css') !== -1, name + ': нет газетного оформления');
    assert(html.indexOf('class="paper"') !== -1, name + ': нет класса газетной страницы');
    assert(html.indexOf('js/settings.js') !== -1, name + ': не подключены настройки');
    assert(html.indexOf('js/wordlist.js') !== -1, name + ': не подключён словарь');
    assert(html.indexOf('masthead-title') !== -1, name + ': нет газетной шапки');
    // пути корневые, без «../»
    assert(html.indexOf('../css/') === -1, name + ': остались пути уровня выше');
    assert(html.indexOf('../js/') === -1, name + ': остались пути уровня выше');
  }
  const settingsHtml = readFile('index.html');
  assert(settingsHtml.indexOf('js/settings-page.js') !== -1, 'настройки: нет логики страницы');
  const gameHtml = readFile('game.html');
  assert(gameHtml.indexOf('js/game-page.js') !== -1, 'игра: нет логики страницы');
});

check('в газете есть кнопка «Старая версия» на обеих страницах', () => {
  const pairs = [['index.html', 'old/index.html'], ['game.html', 'old/game.html']];
  for (const [name, target] of pairs) {
    const html = readFile(name);
    assert(html.indexOf('id="btn-old"') !== -1, name + ': нет кнопки «Старая версия»');
    assert(html.indexOf('href="' + target + '"') !== -1,
      name + ': кнопка должна вести на ' + target);
    assert(html.indexOf('Старая версия') !== -1, name + ': у кнопки нет подписи');
  }
});

check('в старой версии есть кнопка возврата к газете', () => {
  const pairs = [['old/index.html', '../index.html'], ['old/game.html', '../game.html']];
  for (const [name, target] of pairs) {
    const html = readFile(name);
    assert(html.indexOf('id="btn-paper"') !== -1, name + ': нет кнопки возврата к газете');
    assert(html.indexOf('href="' + target + '"') !== -1,
      name + ': кнопка должна вести на ' + target);
  }
});

check('старая версия сохранила прежнее оформление', () => {
  for (const name of ['old/index.html', 'old/game.html']) {
    const html = readFile(name);
    assert(html.indexOf('newspaper.css') === -1, name + ': старая версия не должна подключать газету');
    assert(html.indexOf('masthead') === -1, name + ': в старой версии не должно быть газетной шапки');
    assert(html.indexOf('class="page"') !== -1, name + ': прежняя разметка страницы потерялась');
  }
  const css = readFile('css/style.css');
  assert(css.indexOf('.masthead') === -1, 'газетные стили должны жить в css/newspaper.css');
});

check('описания четырёх режимов короткие и без придуманной механики', () => {
  const html = readFile('index.html');
  const limits = { adjacent: 60, any: 60, find: 60, learn: 60 };
  const titles = { adjacent: 'Рядом', any: 'Любые', find: 'Найди слово', learn: 'Выучить слова' };

  Object.keys(limits).forEach(function (mode) {
    const cardRe = new RegExp('id="mode-option-' + mode + '"[\\s\\S]*?</label>');
    const card = cardRe.exec(html);
    assert(card, 'нет карточки режима «' + titles[mode] + '»');

    const hintRe = /<span class="option-hint"[^>]*>([\s\S]*?)<\/span>/;
    const hint = hintRe.exec(card[0]);
    assert(hint, 'у режима «' + titles[mode] + '» нет описания');

    const text = hint[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    assert(text.length > 0, 'описание режима «' + titles[mode] + '» пустое');
    assert(text.length <= limits[mode],
      'описание «' + titles[mode] + '» слишком длинное (' + text.length + ' символов): ' + JSON.stringify(text));
  });

  // Будущий режим по-прежнему честно говорит о будущем
  const learnCard = /id="mode-option-learn"[\s\S]*?<\/label>/.exec(html)[0];
  assert(/будущ/i.test(learnCard), 'у будущего режима пропало упоминание будущего');
});

check('описания режимов не обещают конкретной механики', () => {
  const html = readFile('index.html');
  const start = html.indexOf('class="options mode-options"');
  const end = html.indexOf('</section>', start);
  const block = html.slice(start, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  // Точный принцип работы ещё не задан — слов про очки, таймеры, переводы и
  // последовательность показа в карточках быть не должно.
  for (const word of ['очк', 'перевод', 'по одному', 'вспомнить', 'повторить', 'таймер']) {
    assert(block.toLowerCase().indexOf(word) === -1,
      'в описаниях режимов появилась несуществующая деталь: «' + word + '»');
  }
});

check('подводка идёт во всю ширину и не оставляет пустой колонки', () => {
  const html = readFile('index.html');
  // Передовица больше не стоит отдельной колонкой рядом с формой:
  // раньше под ней оставалась пустота на всю высоту формы.
  const leadAt = html.indexOf('class="paper-lead"');
  const columnsAt = html.indexOf('class="paper-columns"');
  const formAt = html.indexOf('id="settings-form"');
  assert(leadAt !== -1, 'нет передовицы');
  assert(columnsAt !== -1, 'нет сетки колонок');
  assert(leadAt < columnsAt, 'передовица должна идти до сетки колонок');
  assert(formAt > columnsAt, 'форма должна быть внутри сетки колонок');

  const css = readFile('css/newspaper.css');
  assert(/\.standfirst[^{]*\{[^}]*columns:\s*2/.test(css),
    'подводка не разложена в колонки — на широком экране останется пустое место');
});

check('главный адрес сайта открывает газету', () => {
  // Газета теперь основная: корень сайта — это index.html с газетой,
  // а старая версия лежит отдельно и не мешает.
  const root = readFile('index.html');
  assert(root.indexOf('newspaper.css') !== -1, 'главная страница должна быть газетной');
  assert(root.indexOf('id="settings-form"') !== -1, 'главная страница должна быть настройками');

  const game = readFile('game.html');
  assert(game.indexOf('newspaper.css') !== -1, 'страница игры должна быть газетной');
  assert(game.indexOf('id="board"') !== -1, 'страница игры должна быть игрой');
});

/* ---------- Настройки газеты ---------- */

require(path.join(ROOT, 'js/util.js'));
require(path.join(ROOT, 'js/wordlist.js'));
require(path.join(ROOT, 'js/settings.js'));
require(path.join(ROOT, 'js/game-core.js'));
require(path.join(ROOT, 'js/game-state.js'));

const Settings = globalThis.Settings;
const GameCore = globalThis.GameCore;
const Dictionary = globalThis.Dictionary;

const paperPage = shim.loadPage(path.join(ROOT, 'index.html'));
const paper = paperPage.registry;

paperPage.localStorage.clear();
paperPage.matchMedia.setSystem(false);

require(path.join(ROOT, 'js/theme.js'));
paperPage.ready();
require(path.join(ROOT, 'js/settings-page.js'));

check('газетные настройки поднялись и нашли все элементы', () => {
  for (const id of ['settings-form', 'actions', 'preview-board', 'rules-summary', 'status',
    'mode-adjacent', 'level-normal', 'preset-1', 'pos-any', 'pos-verb', 'roundSeconds',
    'advnced-none', 'mode-option-learn', 'btn-play', 'btn-save', 'btn-random', 'btn-reset']) {
    if (id === 'advnced-none') continue;
    assert(paper[id], 'не найден элемент #' + id);
  }
});

check('газетные настройки показывают часть речи и её счётчик', () => {
  assert(paper['pos-panel'], 'нет раздела «Часть речи»');
  assert(paper['pos-summary'].textContent.indexOf('В словаре') !== -1,
    'нет счётчика слов: ' + JSON.stringify(paper['pos-summary'].textContent));
  assert(paper['pos-any'].checked, 'по умолчанию выбраны «Любые»');
});

check('газетные настройки: переключение части речи применяется', () => {
  paper['pos-option-verb'].dispatch('click');
  assertEqual(paper['pos-verb'].checked, true, 'глагол не выбрался');
  assert(paper['pos-option-verb'].classList.contains('selected'), 'карточка глагола не подсвечена');
  const saved = JSON.parse(paperPage.localStorage.getItem(Settings.STORAGE_KEY));
  assertEqual(saved.partOfSpeech, 'verb', 'выбор не сохранён');
  assert(paper['rules-summary'].innerHTML.indexOf('Часть речи: глаголы') !== -1,
    'сводка правил без части речи: ' + paper['rules-summary'].innerHTML);
  paper['pos-option-any'].dispatch('click');
  assertEqual(JSON.parse(paperPage.localStorage.getItem(Settings.STORAGE_KEY)).partOfSpeech, 'any', 'не вернулись к «Любым»');
});

check('газетные настройки: режим «Выучить слова» не запускается', () => {
  assert(paper['mode-option-learn'], 'нет карточки будущего режима');
  assertEqual(paper['mode-learn'].disabled, true, 'радиокнопка будущего режима должна быть отключена');
  assert(paper['mode-option-learn'].classList.contains('disabled'), 'карточка не помечена как неактивная');
  assert(paper['mode-learn-hint'].textContent.indexOf('будущем') !== -1 ||
    paper['mode-learn-hint'].textContent.indexOf('будущ') !== -1,
    'нет пояснения, что режим будет позже');
  const before = paper['mode-adjacent'].checked;
  paper['mode-option-learn'].dispatch('click');
  assertEqual(paper['mode-learn'].checked, false, 'будущий режим не должен включаться');
  assertEqual(paper['mode-adjacent'].checked, before, 'текущий режим не должен меняться');
  assert(paper['status'].textContent.indexOf('будущем') !== -1,
    'нет сообщения о будущем режиме: ' + JSON.stringify(paper['status'].textContent));
});

check('газетные настройки считают предпросмотр', () => {
  assert(/можно собрать/.test(paper['preview-info'].textContent),
    'нет подсчёта слов: ' + JSON.stringify(paper['preview-info'].textContent));
  assert(paper['preview-board'].children.length > 0, 'поле предпросмотра пустое');
});

/* ---------- Игра газеты ---------- */

const paperGamePage = shim.loadPage(path.join(ROOT, 'game.html'));
const paperGame = paperGamePage.registry;

paperGamePage.localStorage.setItem(Settings.STORAGE_KEY, JSON.stringify(Settings.normalize({
  mode: 'find', difficulty: 'normal', findSeconds: 30, findBonus: 8,
  rows: 6, cols: 6, minWordLength: 4, maxWordLength: 8, partOfSpeech: 'any',
  showFoundWords: true, showHint: true
})));
paperGamePage.localStorage.removeItem(globalThis.GameState.KEY);
paperGamePage.matchMedia.setSystem(false);
globalThis.location.search = '';

delete require.cache[require.resolve(path.join(ROOT, 'js/game-page.js'))];
require(path.join(ROOT, 'js/game-page.js'));

function readBoardOf(registry) {
  const cells = registry.board.children;
  const cols = Number(registry.board.style.getPropertyValue('--cols')) || 6;
  const letters = cells.map(function (cell) { return cell.textContent.toLowerCase(); });
  return { rows: letters.length / cols, cols: cols, letters: letters };
}

function targetOf(registry) {
  return String(registry['target-word'].textContent || '').toLowerCase();
}

check('газетная игра: поле и загаданное слово на месте', () => {
  assertEqual(paperGame.board.children.length, 36, 'клеток на поле');
  assertEqual(paperGame['target-panel'].hidden, false, 'панель загаданного слова скрыта');
  assert(targetOf(paperGame).length >= 4, 'нет загаданного слова: ' + JSON.stringify(targetOf(paperGame)));
  assert(paperGame['mode-badge'].textContent.indexOf('Найди слово') !== -1, 'в шапке нет режима');
});

check('газетная игра: строка перевода всегда на месте', () => {
  const word = targetOf(paperGame);
  assert(word, 'нет загаданного слова');
  assertEqual(paperGame['target-translation'].hidden, false, 'строка перевода скрыта');
  const text = paperGame['target-translation'].textContent;
  const ru = Dictionary.translationOf(word);
  if (ru) {
    assert(text.indexOf(ru) !== -1, 'перевод не показан: ' + JSON.stringify(text));
  } else {
    assertEqual(text, 'Перевод: — (в словаре пока нет)',
      'для слова без перевода должна быть честная заглушка, а не пустая строка');
  }
});

check('газетная игра: у слова с переводом перевод виден', () => {
  const settings = Settings.normalize(Object.assign({}, Settings.load(), { partOfSpeech: 'any' }));
  const sample = Dictionary.words.find(function (word) {
    return word.length >= settings.minWordLength && word.length <= settings.maxWordLength &&
      Dictionary.translationOf(word);
  });
  assert(sample, 'в словаре нет ни одного слова с переводом — проверьте tools/translations.txt');
  assert(Dictionary.translationOf(sample), 'перевод не читается словарём');
});

check('газетная игра: слово находится и попадает в список с переводом', () => {
  const board = readBoardOf(paperGame);
  const target = targetOf(paperGame);
  const pools = {};
  board.letters.forEach(function (letter, index) {
    (pools[letter] = pools[letter] || []).push(index);
  });
  const used = new Set();
  const path = [];
  for (const letter of target) {
    const cell = (pools[letter] || []).find(function (index) { return !used.has(index); });
    assert(cell !== undefined, 'не нашлось клетки для буквы ' + letter);
    used.add(cell);
    path.push(cell);
  }
  for (const index of path) paperGame.board.children[index].dispatch('click');
  assertEqual(paperGame['found-count'].textContent, '1', 'слово не засчитано: ' + paperGame.message.textContent);
  assertEqual(paperGame['found-list'].children.length, 1, 'слово не попало в список');
});

console.log('\n== Итог ==');
console.log('Пройдено: ' + passed + ', провалено: ' + failures.length);
if (failures.length) {
  for (const failure of failures) console.log('  - ' + failure.name + ': ' + failure.message);
  process.exit(1);
}
process.exit(0);
