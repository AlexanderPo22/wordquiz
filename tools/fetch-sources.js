'use strict';
/*
 * Скачивает исходные списки, из которых собирается словарь.
 * Запуск: node tools/fetch-sources.js
 *
 * Что и зачем:
 *   tools/raw-clean.txt        — частотный список английских слов
 *                                (google-10000-english, вариант без нецензурной лексики);
 *   tools/raw-frequency.txt    — частоты слов по субтитрам (FrequencyWords, top-50k),
 *                                нужны как «ворота» для пополнения словаря;
 *   tools/raw-words-alpha.txt  — орфографический список всех английских слов
 *                                (dwyl/english-words, words_alpha): пул, из которого
 *                                набирается добавка к частотному ядру;
 *   tools/raw-wordnet.txt      — леммы WordNet с пометками частей речи:
 *                                из них tools/build-pos.js строит пометки для словаря.
 *
 * Интернет нужен только при сборке словаря; сам сайт работает без сети.
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const SOURCES = [
  {
    file: 'tools/raw-clean.txt',
    url: 'https://raw.githubusercontent.com/first20hours/google-10000-english/master/google-10000-english-no-swears.txt',
    header: function (url) { return 'Fetched ' + url + '\n\n'; }
  },
  {
    file: 'tools/raw-frequency.txt',
    url: 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt',
    header: function (url) { return 'Слово частота — субтитры, FrequencyWords 2018 (' + url + ')\n'; }
  },
  {
    file: 'tools/raw-words-alpha.txt',
    url: 'https://raw.githubusercontent.com/dwyl/english-words/master/words_alpha.txt',
    header: function (url) { return 'Орфографический список dwyl/english-words (' + url + ')\n'; }
  },
  {
    file: 'tools/raw-wordnet.txt',
    url: 'https://raw.githubusercontent.com/globalwordnet/english-wordnet/main/src/ewn-data-noun.xml',
    header: function (url) { return 'URL: ' + url + '\n'; }
  }
];

function download(url, redirects) {
  return new Promise(function (resolve, reject) {
    https.get(url, function (response) {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        if ((redirects || 0) > 5) { reject(new Error('слишком много перенаправлений: ' + url)); return; }
        response.resume();
        download(new URL(response.headers.location, url).toString(), (redirects || 0) + 1).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        reject(new Error('HTTP ' + response.statusCode + ' для ' + url));
        return;
      }
      const chunks = [];
      response.on('data', function (chunk) { chunks.push(chunk); });
      response.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    }).on('error', reject);
  });
}

async function fetchOne(source) {
  const text = await download(source.url);
  const target = path.join(ROOT, source.file);
  fs.writeFileSync(target, source.header(source.url) + text, 'utf8');
  console.log(source.file + ': ' + text.length + ' символов ← ' + source.url);
}

async function main() {
  const only = process.argv.slice(2);
  for (const source of SOURCES) {
    if (only.length && only.every(function (name) { return source.file.indexOf(name) === -1; })) continue;
    try {
      await fetchOne(source);
    } catch (err) {
      console.log(source.file + ': не скачалось (' + err.message + ')');
    }
  }
  console.log('\nГотово. Дальше: node tools/build-pos.js && node tools/build-wordlist.js');
}

main().catch(function (err) {
  console.error('Не удалось скачать исходные списки: ' + err.message);
  console.error('Сборка словаря работает и без сети — на уже лежащих в tools/ файлах.');
  process.exit(1);
});
