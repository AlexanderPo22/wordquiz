'use strict';
/*
 * Живая проверка газетной страницы настроек: клики, сохранение, запуск игры.
 * Запускается в настоящем браузере, потому что минимальный DOM не выполняет
 * скрипты страницы и не умеет считать вёрстку.
 *
 * Запуск: node tests/paper-live.js
 * Если браузера нет — проверка пропускается.
 */

const { spawn } = require('child_process');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const SETTINGS_PAGE = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const PORT = 9346;

const CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];

function findBrowser() {
  for (const file of CANDIDATES) if (fs.existsSync(file)) return file;
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise(function (resolve, reject) {
    http.get(url, function (res) {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

class Ws {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.waiting = new Map();
    this.nextId = 1;
    socket.on('data', (chunk) => this._feed(chunk));
  }

  static connect(wsUrl) {
    return new Promise(function (resolve, reject) {
      const url = new URL(wsUrl);
      const req = http.request({
        hostname: url.hostname, port: url.port || 80, path: url.pathname + url.search,
        headers: {
          Connection: 'Upgrade', Upgrade: 'websocket',
          'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
          'Sec-WebSocket-Version': '13'
        }
      });
      const timer = setTimeout(() => reject(new Error('таймаут рукопожатия')), 10000);
      req.on('upgrade', (res, socket) => { clearTimeout(timer); socket.setNoDelay(true); resolve(new Ws(socket)); });
      req.on('error', (err) => { clearTimeout(timer); reject(err); });
      req.end();
    });
  }

  _feed(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      const b1 = this.buffer[1];
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (this.buffer.length < 4) return; len = this.buffer.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buffer.length < 10) return; len = Number(this.buffer.readBigUInt64BE(2)); off = 10; }
      let key = null;
      if (masked) { if (this.buffer.length < off + 4) return; key = this.buffer.slice(off, off + 4); off += 4; }
      if (this.buffer.length < off + len) return;
      let payload = Buffer.from(this.buffer.slice(off, off + len));
      this.buffer = this.buffer.slice(off + len);
      if (key) for (let i = 0; i < payload.length; i++) payload[i] ^= key[i % 4];
      let msg;
      try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
      if (msg.id && this.waiting.has(msg.id)) {
        const resolve = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        resolve(msg);
      }
    }
  }

  send(method, params) {
    const id = this.nextId++;
    const data = Buffer.from(JSON.stringify({ id, method, params: params || {} }), 'utf8');
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    let header;
    if (data.length < 126) header = Buffer.from([0x81, 0x80 | data.length]);
    else if (data.length < 65536) {
      header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    this.socket.write(Buffer.concat([header, mask, masked]));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('таймаут ' + method)); }, 15000);
      this.waiting.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(method + ': ' + JSON.stringify(msg.error)));
        else resolve(msg.result);
      });
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression: expression, returnByValue: true, awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error('ошибка на странице: ' + JSON.stringify(res.exceptionDetails.exception));
    }
    return res.result.value;
  }

  close() { try { this.socket.destroy(); } catch (e) { /* уже закрыт */ } }
}

async function main() {
  const browser = findBrowser();
  console.log('\n== Газетные страницы в живом браузере ==');
  if (!browser) {
    console.log('  пропущено: браузер не найден');
    console.log('\nПройдено: 0, провалено: 0');
    process.exit(0);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-'));
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile, '--window-size=1280,900', SETTINGS_PAGE
  ], { stdio: 'ignore' });

  const failures = [];
  let passed = 0;
  function check(name, fn) {
    try { fn(); passed++; console.log('  ok   ' + name); }
    catch (err) { failures.push(name + ': ' + err.message); console.log('  FAIL ' + name + ' :: ' + err.message); }
  }
  function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

  let ws = null;
  try {
    const target = await (async function () {
      for (let i = 0; i < 100; i++) {
        try {
          const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
          const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (page) return page;
        } catch (e) { /* браузер ещё поднимается */ }
        await sleep(150);
      }
      throw new Error('браузер не отдал вкладок');
    })();

    ws = await Ws.connect(target.webSocketDebuggerUrl);
    await ws.send('Runtime.enable');
    await ws.send('Log.enable');
    await sleep(900);

    // Ошибки загрузки видно по тому, что страница ничего не отрисовала:
    // если скрипт упал, предпросмотр и правила останутся пустыми.
    const errors = await ws.eval('(function () {' +
      'var filled = 0;' +
      'if (document.querySelectorAll("#preview-board .cell").length) filled++;' +
      'if (document.getElementById("rules-summary").children.length) filled++;' +
      'if (document.getElementById("pos-summary").textContent.trim()) filled++;' +
      'return filled;' +
      '})()');
    check('скрипты страницы отработали без сбоев', () => {
      assert(errors === 3, 'страница отрисовала только ' + errors + ' из 3 блоков — скрипт, похоже, упал');
    });

    const state = await ws.eval('JSON.stringify({' +
      'hint: document.getElementById("mode-hint").textContent.trim(),' +
      'learn: document.getElementById("mode-learn-hint").textContent.trim(),' +
      'cards: document.querySelectorAll(".mode-option").length,' +
      'preview: document.querySelectorAll("#preview-board .cell").length,' +
      'rules: document.getElementById("rules-summary").children.length,' +
      'status: document.getElementById("status").textContent.trim(),' +
      'posSummary: document.getElementById("pos-summary").textContent.trim()' +
      '})').then(JSON.parse);

    check('описания режимов короткие', () => {
      assert(state.cards === 4, 'карточек режимов: ' + state.cards);
      assert(/будущ/i.test(state.learn), 'у будущего режима нет слова «будущем»: ' + state.learn);
      assert(state.learn.length <= 30, 'описание будущего режима длинное: ' + state.learn);
    });

    check('предпросмотр поля построен', () => {
      assert(state.preview > 0, 'клеток в предпросмотре: ' + state.preview);
      assert(state.rules > 3, 'сводка правил пустая: ' + state.rules);
      assert(/В словаре/.test(state.posSummary), 'нет счётчика слов: ' + state.posSummary);
    });

    // Клик по глаголу — настройка должна примениться и сохраниться
    const afterClick = await ws.eval('(function(){' +
      'var card = document.getElementById("pos-option-verb");' +
      'card.click();' +
      'return JSON.stringify({' +
      'checked: document.getElementById("pos-verb").checked,' +
      'rules: document.getElementById("rules-summary").textContent,' +
      'stored: (function(){ try { return JSON.parse(localStorage.getItem("wordgame.settings.v1") || "{}").partOfSpeech || ""; } catch(e){ return "err"; } })()' +
      '}); })()').then(JSON.parse);

    check('клик по части речи применяется и сохраняется', () => {
      assert(afterClick.checked === true, 'глагол не выбрался');
      assert(/глаголы/.test(afterClick.rules), 'сводка правил не обновилась: ' + afterClick.rules);
      assert(afterClick.stored === 'verb', 'выбор не сохранён: ' + afterClick.stored);
    });

    check('будущий режим не включается кликом', async () => { /* проверяем ниже синхронно */ });

    const learnClick = await ws.eval('(function(){' +
      'var before = document.getElementById("mode-adjacent").checked;' +
      'document.getElementById("mode-option-learn").click();' +
      'return JSON.stringify({' +
      'before: before,' +
      'learnChecked: document.getElementById("mode-learn").checked,' +
      'adjacentChecked: document.getElementById("mode-adjacent").checked,' +
      'status: document.getElementById("status").textContent' +
      '}); })()').then(JSON.parse);

    check('нажатие на будущий режим ничего не включает', () => {
      assert(learnClick.learnChecked === false, 'будущий режим включился');
      assert(learnClick.adjacentChecked === learnClick.before, 'текущий режим сбросился');
      assert(/будущем/.test(learnClick.status), 'нет пояснения в статусе: ' + learnClick.status);
    });

    const layers = await ws.eval('(function(){' +
      'var mq = document.querySelector(".paper-marquee");' +
      'var sheet = document.querySelector(".paper-sheet");' +
      'if (!mq || !sheet) return "нет";' +
      'return JSON.stringify({' +
      'rows: mq.querySelectorAll(".marquee-row").length,' +
      'mqZ: getComputedStyle(mq).zIndex,' +
      'sheetZ: getComputedStyle(sheet).zIndex,' +
      'pe: getComputedStyle(mq).pointerEvents' +
      '}); })()').then(JSON.parse);

    check('строки на фоне не перекрывают содержимое', () => {
      assert(layers !== 'нет', 'не нашлись строки или лист');
      assert(layers.rows >= 4, 'полос: ' + layers.rows);
      assert(layers.mqZ === '0' && layers.sheetZ === '1', 'слои перепутаны: ' + JSON.stringify(layers));
      assert(layers.pe === 'none', 'строки перехватывают клики');
    });

    // Проверяем, что клик по кнопке доходит до элемента под строками
    const clickable = await ws.eval('(function(){' +
      'var btn = document.getElementById("btn-random");' +
      'var r = btn.getBoundingClientRect();' +
      'var el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);' +
      'return btn === el || btn.contains(el) ? "ok" : (el ? el.className : "null");' +
      '})()');

    check('кнопки под строками остаются нажимаемыми', () => {
      assert(clickable === 'ok', 'в точке кнопки оказался не тот элемент: ' + clickable);
    });

    ws.close();
  } catch (err) {
    failures.push('браузер: ' + err.message);
    console.log('  FAIL браузер :: ' + err.message);
  } finally {
    if (ws) ws.close();
    child.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* не критично */ }
  }

  console.log('\nПройдено: ' + passed + ', провалено: ' + failures.length);
  if (failures.length) {
    for (const f of failures) console.log('  - ' + f);
    process.exit(1);
  }
  process.exit(0);
}

main().catch(function (err) {
  console.error('Не удалось выполнить проверку: ' + err.message);
  process.exit(1);
});
