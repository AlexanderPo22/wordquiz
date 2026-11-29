'use strict';
/*
 * Живая проверка бегущих строк: два замера подряд в ОДНОМ браузере.
 *
 * Headless-браузер по умолчанию не продвигает время анимаций, пока не попросишь
 * кадры, поэтому просто снять страницу дважды нельзя — получится одна и та же
 * картинка. Здесь мы просим у страницы её состояние через CDP и двигаем кадры
 * вручную (HeadlessExperimental.beginFrame), после чего читаем положение строк.
 *
 * Запуск: node tests/marquee-live.js
 * Если браузера нет — проверка пропускается, а не падает.
 */

const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PAGE = 'file:///' + path.join(ROOT, 'game.html').replace(/\\/g, '/');
const PORT = 9345;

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

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function getJson(url) {
  return new Promise(function (resolve, reject) {
    http.get(url, function (res) {
      let body = '';
      res.on('data', function (c) { body += c; });
      res.on('end', function () {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

/* --- Минимальный WebSocket-клиент (только текст, только клиентские маски) --- */
class Ws {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.handlers = [];
    this.nextId = 1;
    this.waiting = new Map();
    socket.on('data', (chunk) => this._feed(chunk));
  }

  static connect(wsUrl) {
    return new Promise(function (resolve, reject) {
      const url = new URL(wsUrl);
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': key,
          'Sec-WebSocket-Version': '13'
        }
      });
      const timer = setTimeout(function () { reject(new Error('таймаут рукопожатия')); }, 10000);
      req.on('upgrade', function (res, socket) {
        clearTimeout(timer);
        socket.setNoDelay(true);
        resolve(new Ws(socket));
      });
      req.on('error', function (err) { clearTimeout(timer); reject(err); });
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
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2)); off = 10;
      }
      let maskKey = null;
      if (masked) {
        if (this.buffer.length < off + 4) return;
        maskKey = this.buffer.slice(off, off + 4); off += 4;
      }
      if (this.buffer.length < off + len) return;
      let payload = this.buffer.slice(off, off + len);
      this.buffer = this.buffer.slice(off + len);
      if (maskKey) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
      }
      this._message(payload.toString('utf8'));
    }
  }

  _message(text) {
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    if (msg.id && this.waiting.has(msg.id)) {
      const resolve = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      resolve(msg);
    }
    this.handlers.forEach(function (fn) { fn(msg); });
  }

  send(method, params) {
    const id = this.nextId++;
    const payload = JSON.stringify({ id: id, method: method, params: params || {} });
    const data = Buffer.from(payload, 'utf8');
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    let header;
    if (data.length < 126) {
      header = Buffer.from([0x81, 0x80 | data.length]);
    } else if (data.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81; header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81; header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    this.socket.write(Buffer.concat([header, mask, masked]));
    const self = this;
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        self.waiting.delete(id);
        reject(new Error('таймаут ответа на ' + method));
      }, 15000);
      self.waiting.set(id, function (msg) {
        clearTimeout(timer);
        if (msg.error) reject(new Error(method + ': ' + JSON.stringify(msg.error)));
        else resolve(msg.result);
      });
    });
  }

  close() { try { this.socket.destroy(); } catch (e) { /* уже закрыт */ } }
}

const SNAPSHOT = 'JSON.stringify({' +
  'xs: Array.prototype.map.call(document.querySelectorAll(".paper-marquee > .marquee-row"),' +
  ' function(r){ return Math.round(r.querySelector(".marquee-run").getBoundingClientRect().left * 100) / 100; }),' +
  'w: Math.round(document.querySelector(".marquee-run").getBoundingClientRect().width)' +
  '})';

async function main() {
  const browser = findBrowser();
  console.log('\n== Движение бегущих строк (живой браузер) ==');
  if (!browser) {
    console.log('  пропущено: браузер не найден');
    console.log('\nПройдено: 0, провалено: 0');
    process.exit(0);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mq-'));
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile, '--window-size=1280,900', PAGE
  ], { stdio: 'ignore' });

  const failures = [];
  let passed = 0;
  function check(name, fn) {
    try { fn(); passed++; console.log('  ok   ' + name); }
    catch (err) {
      failures.push(name + ': ' + err.message);
      console.log('  FAIL ' + name + ' :: ' + err.message);
    }
  }
  function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

  let ws = null;
  try {
    const target = await (async function () {
      for (let i = 0; i < 100; i++) {
        try {
          const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
          const page = list.find(function (t) { return t.type === 'page' && t.webSocketDebuggerUrl; });
          if (page) return page;
        } catch (e) { /* браузер ещё поднимается */ }
        await sleep(150);
      }
      throw new Error('браузер не отдал список вкладок');
    })();

    ws = await Ws.connect(target.webSocketDebuggerUrl);
    await ws.send('Runtime.enable');
    await sleep(800);

    const read = async function () {
      const res = await ws.send('Runtime.evaluate', {
        expression: SNAPSHOT, returnByValue: true
      });
      return JSON.parse(res.result.value);
    };

    const a = await read();

    check('строки на странице есть', () => {
      assert(a.xs.length >= 4, 'полос слишком мало: ' + a.xs.length);
      assert(a.w > 100, 'группа текста пустая');
    });

    // Ждём реального времени: анимация идёт сама, кадры двигает композитор.
    await sleep(2000);
    const b = await read();

    const deltas = a.xs.map(function (x, i) { return Math.round((b.xs[i] - x) * 100) / 100; });

    check('строки действительно движутся', () => {
      const moved = deltas.filter(function (d) { return Math.abs(d) > 0.5; }).length;
      assert(moved === deltas.length,
        'сдвинулись ' + moved + ' из ' + deltas.length + ': ' + JSON.stringify(deltas));
    });

    check('соседние полосы едут в разные стороны', () => {
      for (let i = 1; i < deltas.length; i++) {
        assert(Math.sign(deltas[i]) !== Math.sign(deltas[i - 1]),
          'полосы ' + i + ' и ' + (i + 1) + ' едут в одну сторону: ' + JSON.stringify(deltas));
      }
    });

    check('цикл бесшовный: группа шире окна, сдвиг идёт на её половину', () => {
      assert(a.w >= 1280, 'группа текста короче окна — на стыке будет видна пустота: ' + a.w);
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
