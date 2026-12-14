'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const directory = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(directory, { recursive: true });
const db = new DatabaseSync(path.join(directory, 'scores.sqlite'));
db.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY, mode TEXT, name TEXT, normalized TEXT,
    score INTEGER, version INTEGER DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS ranking ON scores(mode, score DESC, id);
  CREATE INDEX IF NOT EXISTS names ON scores(mode, normalized);
  CREATE TABLE IF NOT EXISTS submissions (token TEXT PRIMARY KEY, entry INTEGER);
`);
const modes = ['adjacent', 'any', 'find'];

function save(input) {
  const { mode, score, token, action, id, version, confirmed } = input;
  const name = typeof input.name === 'string' ? input.name.normalize().trim().replace(/ +/g, ' ') : '';
  if (!modes.includes(mode) || !Number.isSafeInteger(score) || score < 0 ||
      !/^[\p{L}\p{M}\p{N} ._-]{1,24}$/u.test(name) || !/[\p{L}\p{N}]/u.test(name) ||
      typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token) ||
      !['save', 'add', 'replace'].includes(action)) return { error: 'invalid' };
  const key = name.toLowerCase();
  const previous = db.prepare('SELECT entry FROM submissions WHERE token=?').get(token);
  if (previous) return { saved: previous.entry };
  let entry;
  if (action !== 'add') {
    const matches = db.prepare('SELECT id,name,score,version FROM scores WHERE mode=? AND normalized=? ORDER BY score DESC,id').all(mode,key);
    const target = matches.find(row => row.id === id && row.version === version);
    if (action === 'replace') {
      if (!target) return { matches, changed: true };
      if (target.score > score && confirmed !== true) return { confirm: target };
      db.prepare('UPDATE scores SET score=?,name=?,version=version+1 WHERE id=?').run(score,name,id);
      entry = id;
    } else if (matches.length) return { matches };
  }
  if (!entry) {
    entry = db.prepare('INSERT INTO scores(mode,name,normalized,score) VALUES(?,?,?,?)').run(mode,name,key,score).lastInsertRowid;
  }
  db.prepare('INSERT INTO submissions VALUES(?,?)').run(token,entry);
  return { saved: entry };
}

function submit(input) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = save(input);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html' };
http.createServer(async (req,res) => {
  function json(status, value) {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(value));
  }
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/scores') {
      const mode = url.searchParams.get('mode');
      if (req.method === 'GET' && modes.includes(mode)) {
        return json(200, db.prepare('SELECT id,name,score FROM scores WHERE mode=? ORDER BY score DESC,id').all(mode));
      }
      if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return json(400,{error:'invalid'});
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2048) return json(413,{error:'size'});
      }
      const result = submit(JSON.parse(body) || {});
      return json(result.error ? 400 : 200,result);
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!/^\/(?:(?:old\/)?(?:index|game)\.html|leaderboard\.html|js\/[\w-]+\.js|css\/[\w-]+\.css)$/.test(file)) return json(404,{});
    const content = await fs.promises.readFile(path.join(__dirname,file));
    res.writeHead(200,{'Content-Type':types[path.extname(file)]+'; charset=utf-8','Cache-Control':'no-cache'});
    res.end(content);
  } catch (error) {
    if (error instanceof SyntaxError) return json(400,{error:'invalid'});
    if (error.code === 'ENOENT') return json(404,{});
    console.error(error);
    json(500,{error:'server'});
  }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',() => console.log('Daily Word ready'));
