'use strict';
/*
 * Проверка вёрстки газеты на телефоне в настоящем браузере.
 * Окно задаётся через Emulation.setDeviceMetricsOverride — только так ширина
 * страницы совпадает с шириной экрана (у --window-size остаются рамки окна).
 *
 * Запуск: node tests/paper-mobile.js
 * Если браузера нет — проверка пропускается.
 */

const { spawn } = require('child_process');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 9351;
const PAGES = {
  'настройки': 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/'),
  'игра': 'file:///' + path.join(ROOT, 'game.html').replace(/\\/g, '/')
};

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
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error('ошибка на странице: ' + JSON.stringify(res.exceptionDetails.exception));
    return res.result.value;
  }

  close() { try { this.socket.destroy(); } catch (e) { /* закрыт */ } }
}

const WIDTHS = [320, 390, 430];

async function main() {
  const browser = findBrowser();
  console.log('\n== Газета на телефоне ==');
  if (!browser) {
    console.log('  пропущено: браузер не найден');
    console.log('\nПройдено: 0, провалено: 0');
    process.exit(0);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-'));
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile, '--window-size=900,1000', Object.values(PAGES)[0]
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
    await ws.send('Page.enable');
    await sleep(500);

    for (const width of WIDTHS) {
      await ws.send('Emulation.setDeviceMetricsOverride', {
        width: width, height: 900, deviceScaleFactor: 2, mobile: true
      });

      for (const [name, url] of Object.entries(PAGES)) {
        await ws.send('Page.navigate', { url });
        await sleep(1100);

        const metrics = await ws.eval('(function () {' +
          'var de = document.documentElement;' +
          'var wide = [];' +
          'document.querySelectorAll("body *").forEach(function (el) {' +
          '  var r = el.getBoundingClientRect();' +
          '  if (r.width > 0 && r.right > de.clientWidth + 1 &&' +
          '      !el.closest(".paper-marquee") && el !== document.body) {' +
          '    wide.push(el.tagName + "." + String(el.className).split(" ")[0]);' +
          '  }' +
          '});' +
          'return JSON.stringify({' +
          'sw: de.scrollWidth, cw: de.clientWidth, iw: window.innerWidth,' +
          'wide: wide.slice(0, 5)' +
          '});' +
          '})()').then(JSON.parse);

        check(name + ' на ' + width + 'px: нет горизонтальной прокрутки', () => {
          assert(metrics.sw <= metrics.cw + 1,
            'страница шире экрана: ' + metrics.sw + ' > ' + metrics.cw +
            (metrics.wide.length ? ' (виноваты: ' + metrics.wide.join(', ') + ')' : ''));
        });
      }
    }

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
