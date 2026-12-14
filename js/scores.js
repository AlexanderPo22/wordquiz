(function () {
  'use strict';
  const base = new URL('../', document.currentScript.src);
  const api = new URL('api/scores', base);
  const unavailable = location.protocol === 'file:'
    ? 'Для общего рейтинга откройте игру через сервер сайта.'
    : 'Сервер рейтинга недоступен. Попробуйте ещё раз.';

  function boardUrl(mode) {
    return new URL('leaderboard.html?mode=' + mode, base).href;
  }

  function setMode(mode) {
    const link = document.querySelector('.paper-bar a[href*="leaderboard.html"]');
    if (link) link.href = boardUrl(mode);
  }

  function offer(mode, score) {
    const container = document.getElementById('score-entry');
    container.innerHTML = `
      <form class="score-form">
        <label>Записать результат в таблицу лидеров?
          <input required maxlength="24" autocomplete="off" placeholder="Ваше имя" aria-label="Ваше имя">
        </label>
        <button type="submit" class="primary">Записать</button>
      </form>
      <p role="status"></p>
      <div class="buttons"></div>
      <a>Таблица лидеров</a>`;
    const form = container.querySelector('form');
    const input = form.querySelector('input');
    const status = container.querySelector('p');
    const actions = container.querySelector('.buttons');
    const link = container.querySelector('a');
    link.href = boardUrl(mode);
    link.textContent += ' · ' + window.Settings.modeTitle(mode);
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');

    function button(text, handler) {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = text;
      element.onclick = handler;
      actions.append(element);
    }

    function reset() {
      actions.replaceChildren();
      status.textContent = '';
      form.hidden = false;
      input.focus();
    }

    async function send(action, row, confirmed) {
      form.hidden = true;
      actions.replaceChildren();
      status.textContent = 'Сохраняем…';
      const payload = {mode, score, token, name: input.value, action, id: row?.id, version: row?.version, confirmed};
      try {
        const response = await fetch(api, {
          method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload)
        });
        if (response.status === 400) {
          reset();
          status.textContent = 'Введите имя до 24 символов. Можно использовать буквы, цифры, пробел, точку, дефис и подчёркивание.';
          return;
        }
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (result.saved) {
          status.textContent = 'Результат записан!';
          link.href += '#entry-' + result.saved;
          return;
        }
        if (result.confirm) {
          status.textContent = 'Старый результат лучше. Заменить ' + result.confirm.score + ' на ' + score + '?';
          button('Да, заменить', () => send('replace', result.confirm, true));
          button('Назад', () => send('save'));
          return;
        }
        status.textContent = result.changed ? 'Запись изменилась. Выберите результат ещё раз.' : 'Такое имя уже есть. Как записать результат?';
        for (const match of result.matches) {
          button('Заменить ' + match.name + ' · ' + match.score, () => send('replace', match));
        }
        button('Добавить новый', () => send('add'));
        button('Изменить имя', reset);
      } catch {
        status.textContent = unavailable;
        button('Повторить', () => send(action, row, confirmed));
        button('Отмена', reset);
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      send('save');
    };
  }

  window.Scores = {setMode, offer};
  const table = document.querySelector('.leaderboard');
  if (!table) return;
  const requested = new URLSearchParams(location.search).get('mode');
  const mode = ['any','find'].includes(requested) ? requested : 'adjacent';
  const active = document.querySelector('.mode-links a[href="?mode=' + mode + '"]');
  active.setAttribute('aria-current','page');
  let loading = false;
  let first = true;
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch(api + '?mode=' + mode);
      if (!response.ok) throw new Error();
      const scores = await response.json();
      const rows = document.createDocumentFragment();
      scores.forEach((entry,index) => {
        const row = document.createElement('tr');
        row.id = 'entry-' + entry.id;
        row.insertCell().textContent = index + 1;
        row.insertCell().textContent = entry.name;
        row.insertCell().textContent = entry.score;
        rows.append(row);
      });
      table.tBodies[0].replaceChildren(rows);
      table.caption.textContent = scores.length ? 'Режим «' + active.textContent + '»' : 'В этом режиме пока нет результатов.';
      if (first) document.getElementById(location.hash.slice(1))?.scrollIntoView({block:'center'});
      first = false;
    } catch {
      table.caption.textContent = unavailable;
    } finally {
      loading = false;
    }
  }
  refresh();
  window.addEventListener('pageshow', refresh);
  setInterval(() => { if (!document.hidden) refresh(); }, 15000);
})();
