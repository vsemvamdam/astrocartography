/* Personal account on Firebase: email + password sign-up with email confirmation, password reset,
   change of password, and saved charts in Firestore (users/{uid}/charts/{id}).
   The SDK is loaded only when js/firebase-config.js has a config. */
(function () {
  'use strict';
  const V = '10.12.2';
  const SDK = ['app', 'auth', 'firestore'].map((n) => `https://www.gstatic.com/firebasejs/${V}/firebase-${n}-compat.js`);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ERR = {
    'auth/invalid-email': 'Похоже, в адресе почты ошибка.',
    'auth/missing-email': 'Введите почту.',
    'auth/missing-password': 'Введите пароль.',
    'auth/user-not-found': 'Неверная почта или пароль.',
    'auth/wrong-password': 'Неверная почта или пароль.',
    'auth/invalid-credential': 'Неверная почта или пароль.',
    'auth/invalid-login-credentials': 'Неверная почта или пароль.',
    'auth/email-already-in-use': 'Этот адрес уже зарегистрирован. Войдите или восстановите пароль.',
    'auth/weak-password': 'Слишком простой пароль: нужно не меньше 6 символов.',
    'auth/password-does-not-meet-requirements': 'Пароль не подходит по требованиям безопасности: сделайте его длиннее и добавьте цифры.',
    'auth/too-many-requests': 'Слишком много попыток. Подождите несколько минут и попробуйте снова.',
    'auth/network-request-failed': 'Нет связи с сервером. Проверьте интернет.',
    'auth/operation-not-allowed': 'Вход по почте выключен в настройках Firebase (Authentication → Sign-in method → Email/Password).',
    'auth/requires-recent-login': 'Для этого нужно заново ввести текущий пароль.',
    'auth/user-mismatch': 'Выберите тот же аккаунт Google, с которым вы вошли на сайт.',
    'auth/user-disabled': 'Этот аккаунт отключён.',
    'auth/unauthorized-domain': 'Этот сайт не добавлен в Firebase (Authentication → Settings → Authorized domains).',
    'auth/popup-blocked': 'Браузер не дал открыть окно входа Google. Разрешите всплывающие окна для сайта и нажмите ещё раз.',
    'auth/account-exists-with-different-credential': 'Этот адрес уже зарегистрирован с паролем. Войдите по почте и паролю.',
    'auth/web-storage-unsupported': 'Браузер блокирует хранение данных входа. Выключите приватный режим или разрешите cookies.',
    'permission-denied': 'Нет доступа к данным. Проверьте правила Firestore.',
    'unavailable': 'Сервер недоступен. Попробуйте чуть позже.',
  };
  const errText = (e) => ERR[e && e.code] || (e && e.message ? `Ошибка: ${e.message}` : 'Что-то пошло не так.');
  const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const ruDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : ''; };

  let app = null, cfg = null, ready = null, auth = null, db = null, fb = null;
  let user = null, charts = [], unsub = null, dlg = null, screen = 'login', note = null, busy = false, saveName = '', quick = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = false;
      s.onload = res; s.onerror = () => rej(new Error('Не удалось загрузить ' + src));
      document.head.appendChild(s);
    });
  }
  function boot() {
    if (ready) return ready;
    ready = (async () => {
      for (const src of SDK) await loadScript(src);
      fb = window.firebase;
      fb.initializeApp(cfg);
      auth = fb.auth();
      auth.languageCode = 'ru';
      db = fb.firestore();
      auth.onAuthStateChanged((u) => { user = u; onUser(); });
    })();
    ready.catch(() => { ready = null; });
    return ready;
  }
  const chartsRef = () => db.collection('users').doc(user.uid).collection('charts');
  const actionSettings = () => ({ url: location.origin + location.pathname });
  // the continue link needs the domain in Firebase's authorized list; without it, send the plain email
  async function withContinue(fn) {
    try { await fn(actionSettings()); }
    catch (e) { if (/continue-uri|unauthorized-domain/.test(e.code || '')) await fn(undefined); else throw e; }
  }

  /* --------------------------------- state --------------------------------- */
  function onUser() {
    if (unsub) { unsub(); unsub = null; }
    charts = [];
    if (user) {
      unsub = chartsRef().orderBy('createdAt', 'desc').onSnapshot((snap) => {
        charts = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
        renderCharts(); renderPartnerPicker();
      }, (e) => { note = { t: errText(e) }; if (screen === 'profile') render(); });
      const next = quick ? 'quickSave' : 'profile';
      if (screen !== next) { screen = next; if (dlg && dlg.open) note = note && note.keep ? note : null; }
    } else if (screen === 'profile' || screen === 'delete' || screen === 'quickSave') screen = 'login';
    renderButton(); renderPartnerPicker();
    if (dlg && dlg.open) render();
  }
  function renderButton() {
    const b = $('accBtn');
    b.hidden = false;
    b.classList.toggle('in', !!user);
    $('accBtnText').textContent = user ? (user.displayName || user.email.split('@')[0]) : 'Войти';
    b.setAttribute('aria-label', user ? `Личный кабинет: ${user.email}` : 'Войти в личный кабинет');
  }
  function renderPartnerPicker() {
    const box = $('pSavedBox'), sel = $('pSaved');
    if (!box) return;
    box.hidden = !user || !charts.length;
    sel.innerHTML = '<option value="">Выберите карту</option>' + charts.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(ruDate(c.date))}</option>`).join('');
  }

  /* --------------------------------- dialog -------------------------------- */
  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'acc-dlg';
    dlg.setAttribute('aria-labelledby', 'accTitle');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) { dlg.close(); return; }
      const a = e.target.closest('[data-act]');
      if (a) { e.preventDefault(); act(a.dataset.act, a.dataset.id); }
    });
    dlg.addEventListener('submit', (e) => { e.preventDefault(); submit(e.target.dataset.form, e.target); });
    dlg.addEventListener('close', () => { quick = null; });
    dlg.addEventListener('input', (e) => {
      if (e.target.id === 'accSaveName') saveName = e.target.value;
      if (quick && e.target.id === 'accQuickName') quick.name = e.target.value;
    });
    return dlg;
  }
  async function open(quickDraft = null) {
    ensureDialog();
    quick = quickDraft;
    note = null;
    screen = user ? (quick ? 'quickSave' : 'profile') : 'login';
    render();
    if (!dlg.open && typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    try { await boot(); }
    catch (e) { note = { t: 'Не удалось загрузить модуль входа. Проверьте интернет и обновите страницу.' }; render(); }
  }
  const field = (id, label, type, extra) => `<div class="field"><label for="${id}">${label}</label><input class="inp" id="${id}" name="${id}" type="${type}" ${extra || ''}></div>`;
  const head = (title) => `<div class="acc-head"><h2 id="accTitle">${title}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Закрыть"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l10 10M15 5L5 15"/></svg></button></div>`;
  const noteHtml = () => note ? `<div class="acc-msg${note.ok ? ' ok' : ''}" role="status">${esc(note.t)}</div>` : '';
  const googleBtn = () => `<div class="acc-or"><span>или</span></div><button type="button" class="btn-line btn-google" data-act="google">Войти через Google</button>`;
  // 152-ФЗ: consent is a document of its own (js/page-texts.js, /soglasie-na-obrabotku/)
  const googleFine = () => `<p class="acc-fine">Входя через Google впервые, вы даёте <a href="/soglasie-na-obrabotku/" target="_blank" rel="noopener">согласие на обработку персональных данных</a> и принимаете <a href="/politika-konfidencialnosti/" target="_blank" rel="noopener">политику конфиденциальности</a>.</p>`;
  const btn = (text) => `<button type="submit" class="btn-main"${busy ? ' disabled' : ''}>${busy ? 'Подождите…' : text}</button>`;

  function render() {
    if (!dlg) return;
    let h = '';
    if (screen === 'login') {
      h = head('Вход') + `<div class="acc-body">${noteHtml()}
        <p class="muted">${quick ? 'Войдите, чтобы сохранить этот расчёт. После входа вы вернётесь к сохранению.' : 'Войдите, чтобы сохранять карты и открывать их с любого устройства.'}</p>
        <form data-form="login" novalidate>
          ${field('accEmail', 'Почта', 'email', 'autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false" required')}
          ${field('accPass', 'Пароль', 'password', 'autocomplete="current-password" required')}
          ${btn('Войти')}
        </form>
        ${googleBtn()}
        ${googleFine()}
        <div class="acc-links"><button type="button" class="link-btn" data-act="reset">Забыли пароль?</button><button type="button" class="link-btn" data-act="register">Зарегистрироваться</button></div>
      </div>`;
    } else if (screen === 'register') {
      h = head('Регистрация') + `<div class="acc-body">${noteHtml()}
        <form data-form="register" novalidate>
          ${field('accName', 'Имя (необязательно)', 'text', 'autocomplete="name" autocapitalize="words"')}
          ${field('accEmail', 'Почта', 'email', 'autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required')}
          ${field('accPass', 'Придумайте пароль', 'password', 'autocomplete="new-password" minlength="6" required')}
          ${field('accPass2', 'Повторите пароль', 'password', 'autocomplete="new-password" minlength="6" required')}
          <p class="muted">Пароль — не короче 6 символов. После регистрации придёт письмо со ссылкой для подтверждения почты.</p>
          <label class="acc-consent"><input type="checkbox" id="accConsent" required> <span>Даю <a href="/soglasie-na-obrabotku/" target="_blank" rel="noopener">согласие на обработку персональных данных</a> и принимаю <a href="/politika-konfidencialnosti/" target="_blank" rel="noopener">политику конфиденциальности</a></span></label>
          ${btn('Создать аккаунт')}
        </form>
        ${googleBtn()}
        ${googleFine()}
        <div class="acc-links"><button type="button" class="link-btn" data-act="login">Уже есть аккаунт? Войти</button></div>
      </div>`;
    } else if (screen === 'reset') {
      h = head('Восстановление пароля') + `<div class="acc-body">${noteHtml()}
        <p class="muted">Пришлём на почту ссылку, по которой можно задать новый пароль.</p>
        <form data-form="reset" novalidate>
          ${field('accEmail', 'Почта', 'email', 'autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required')}
          ${btn('Отправить ссылку')}
        </form>
        <div class="acc-links"><button type="button" class="link-btn" data-act="login">Вернуться ко входу</button></div>
      </div>`;
    } else if (screen === 'delete' && user) {
      const n = charts.length;
      h = head('Удаление аккаунта') + `<div class="acc-body">${noteHtml()}
        <p>Аккаунт ${esc(user.email)} и ${n ? `все сохранённые карты (${n})` : 'все сохранённые карты'} удалятся навсегда, восстановить их будет нельзя. Данные, которые вы вводили на сайте без аккаунта, останутся только в этом браузере.</p>
        ${hasPassword() ? `<form data-form="delete" novalidate>
          ${field('accDelPass', 'Пароль для подтверждения', 'password', 'autocomplete="current-password" required')}
          <button type="submit" class="btn-main danger"${busy ? ' disabled' : ''}>${busy ? 'Удаляем…' : 'Удалить аккаунт навсегда'}</button>
        </form>` : `<p class="muted">Чтобы подтвердить удаление, войдите ещё раз через Google.</p>
          <button type="button" class="btn-main danger" data-act="deleteGoogle"${busy ? ' disabled' : ''}>${busy ? 'Удаляем…' : 'Подтвердить через Google и удалить'}</button>`}
        <div class="acc-links"><button type="button" class="link-btn" data-act="profile">Отмена</button></div>
      </div>`;
    } else if (screen === 'password') {
      h = head('Смена пароля') + `<div class="acc-body">${noteHtml()}
        <form data-form="password" novalidate>
          ${field('accOld', 'Текущий пароль', 'password', 'autocomplete="current-password" required')}
          ${field('accPass', 'Новый пароль', 'password', 'autocomplete="new-password" minlength="6" required')}
          ${field('accPass2', 'Повторите новый пароль', 'password', 'autocomplete="new-password" minlength="6" required')}
          ${btn('Сменить пароль')}
        </form>
        <div class="acc-links"><button type="button" class="link-btn" data-act="profile">Назад</button></div>
      </div>`;
    } else if (screen === 'quickSave' && quick) {
      h = head('Сохранить карту') + `<div class="acc-body">${noteHtml()}
        <p class="muted">${esc(ruDate(quick.chart.date))}, ${esc(quick.chart.time)}, ${esc(quick.chart.place.name)}</p>
        ${quick.done ? '<button type="button" class="btn-line" data-act="close">Готово</button>' :
          `<form data-form="quickSave" class="acc-save" novalidate>
            <input class="inp" id="accQuickName" maxlength="60" value="${esc(quick.name)}" aria-label="Название карты">
            <button type="submit" class="btn-main"${busy ? ' disabled' : ''}>Сохранить</button>
          </form>`}
        ${user && !user.emailVerified ? `<div class="acc-fine">
          <p>Почта не подтверждена. Карту можно сохранить сейчас.</p>
          <div class="acc-links"><button type="button" class="link-btn" data-act="verified">Я подтвердил(а)</button>
          <button type="button" class="link-btn" data-act="resend">Отправить письмо ещё раз</button></div>
        </div>` : ''}
      </div>`;
    } else {
      const cur = app.current(), p = app.state.partner;
      const partnerReady = p && p.date && p.time && p.place && app.partnerChart;
      if (!saveName) saveName = 'Моя карта';
      h = head('Личный кабинет') + `<div class="acc-body">${noteHtml()}
        <div class="acc-who"><b>${esc(user ? user.displayName || user.email : '')}</b>${user && user.displayName ? `<small>${esc(user.email)}</small>` : ''}
          <small>${user && user.emailVerified ? 'Почта подтверждена' : 'Почта не подтверждена'}</small></div>
        ${user && !user.emailVerified ? `<div class="acc-msg ok">Мы отправили письмо на ${esc(user.email)}. Откройте ссылку из него (проверьте и «Спам»), потом нажмите «Я подтвердил(а)».
          <div class="acc-links" style="margin-top:8px"><button type="button" class="link-btn" data-act="verified">Я подтвердил(а)</button><button type="button" class="link-btn" data-act="resend">Отправить ещё раз</button></div></div>` : ''}
        <section class="acc-sec"><h3>Сохранить текущую карту</h3>
          <p class="muted" style="margin-bottom:8px">${esc(ruDate(cur.date))}, ${esc(cur.time)}, ${esc(cur.place.name)}</p>
          <form data-form="save" class="acc-save" novalidate><input class="inp" id="accSaveName" maxlength="60" value="${esc(saveName)}" aria-label="Название карты"><button type="submit" class="btn-line"${busy || !app.chart ? ' disabled' : ''}>Сохранить</button></form>
          ${partnerReady ? `<button type="button" class="link-btn" data-act="savePartner" style="margin-top:6px">Сохранить и карту партнёра${p.name ? ` (${esc(p.name)})` : ''}</button>` : ''}
        </section>
        <section class="acc-sec"><h3>Мои карты</h3><ul class="acc-list" id="accCharts"></ul></section>
        <div class="acc-links acc-del-link"><button type="button" class="link-btn danger" data-act="delete">Удалить аккаунт</button></div>
        <div class="acc-links">${hasPassword() ? '<button type="button" class="link-btn" data-act="password">Сменить пароль</button>' : `<span class="muted">${viaGoogle() ? 'Вход через Google' : ''}</span>`}<button type="button" class="link-btn" data-act="logout">Выйти</button></div>
      </div>`;
    }
    dlg.innerHTML = h;
    if (screen === 'profile') renderCharts();
    const first = dlg.querySelector('input:not([type=hidden])');
    if (first && screen !== 'profile' && !('ontouchstart' in window)) first.focus();
  }
  function renderCharts() {
    // the list is drawn into the dialog even while it is closed: open() renders before showModal()
    const ul = dlg && dlg.querySelector('#accCharts');
    if (!ul) return;
    ul.innerHTML = charts.length ? charts.map((c) => `<li>
        <span class="al-n">${esc(c.name)}</span>
        <span class="al-m">${esc(ruDate(c.date))} · ${esc(c.time)} · ${esc(c.place && c.place.name)}</span>
        <span class="al-b"><button type="button" class="link-btn" data-act="open" data-id="${esc(c.id)}">Открыть</button><button type="button" class="link-btn" data-act="asPartner" data-id="${esc(c.id)}">Как партнёра</button><button type="button" class="link-btn del" data-act="del" data-id="${esc(c.id)}">Удалить</button></span>
      </li>`).join('') : '<li class="acc-empty">Пока пусто. Сохраните карту, и она появится здесь.</li>';
  }

  /* -------------------------------- actions -------------------------------- */
  const providers = () => (user && user.providerData ? user.providerData.map((p) => p && p.providerId) : []);
  const hasPassword = () => providers().includes('password');
  const viaGoogle = () => providers().includes('google.com');
  // the popup must open within the tap, so call it right away when the SDK is already loaded
  async function googleSignIn() {
    if (!auth) await boot();
    const provider = new fb.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await auth.signInWithPopup(provider);     // onAuthStateChanged switches the dialog to the profile
    } catch (e) {
      if (e && (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request')) return;
      if (e && e.code === 'auth/operation-not-allowed') note = { t: 'Вход через Google ещё не включён в Firebase (Authentication → Sign-in method → Google).' };
      else note = { t: errText(e) };
      render();
    }
  }
  // Deleting the account: Firebase asks for a fresh sign-in (the password, or Google again), then every saved chart and
  // the account itself are deleted. Charts first: if anything fails, the account stays and the person can try again.
  async function deleteAccount(password) {
    if (!user || busy) return;
    try {
      if (password != null) await user.reauthenticateWithCredential(fb.auth.EmailAuthProvider.credential(user.email, password));
      else {
        const provider = new fb.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await user.reauthenticateWithPopup(provider);
      }
      busy = true; note = null; render();
      if (unsub) { unsub(); unsub = null; }
      const snap = await chartsRef().get();
      for (let i = 0; i < snap.docs.length; i += 400) {   // a batch takes up to 500 writes
        const batch = db.batch();
        snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      await db.collection('users').doc(user.uid).delete();
      await user.delete();                                  // onAuthStateChanged then clears the session
      user = null; charts = []; screen = 'login';
      note = { t: 'Аккаунт и все сохранённые карты удалены.', ok: true };
      renderButton(); renderPartnerPicker();
    } catch (e) {
      if (e && (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request')) { busy = false; render(); return; }
      const why = { t: e && /wrong-password|invalid-credential|invalid-login/.test(e.code || '') ? 'Неверный пароль.' : errText(e) };
      if (user && !unsub) onUser();                         // keep showing the charts that are still there
      screen = 'delete'; note = why;
    }
    busy = false;
    render();
  }
  const cleanPlace = (p) => ({ name: p.name || '', country: p.country || '', lat: +p.lat, lon: +p.lon, tz: p.tz || null, ...(p.source ? { source: p.source } : {}) });
  const savedTiming = (p) => ({ manualOffset: p.manualOffset == null ? null : p.manualOffset, ...(p.birthChoice ? { birthChoice: p.birthChoice } : {}) });
  async function act(a, id) {
    if (a === 'close') { dlg.close(); return; }
    if (['login', 'register', 'reset', 'password', 'profile', 'delete'].includes(a)) { screen = a; note = null; render(); return; }
    if (a === 'google') { await googleSignIn(); return; }
    if (a === 'deleteGoogle') { await deleteAccount(null); return; }   // the Google window must open within the tap
    try {
      await boot();
      const c = charts.find((x) => x.id === id);
      if (a === 'logout') { await auth.signOut(); screen = 'login'; note = { t: 'Вы вышли из аккаунта.', ok: true }; render(); }
      else if (a === 'resend') { await withContinue((s) => user.sendEmailVerification(s)); note = { t: `Письмо отправлено на ${user.email}.`, ok: true }; render(); }
      else if (a === 'verified') { await user.reload(); user = auth.currentUser; note = user.emailVerified ? { t: 'Почта подтверждена.', ok: true } : { t: 'Пока не видим подтверждения. Откройте ссылку из письма и попробуйте ещё раз.' }; renderButton(); render(); }
      else if (a === 'open' && c) { app.loadChart({ date: c.date, time: c.time, place: c.place, ...savedTiming(c) }); dlg.close(); }
      else if (a === 'asPartner' && c) {
        app.setPartner({ name: c.name, date: c.date, time: c.time, place: c.place, ...savedTiming(c) });
        app.state.natal = Object.assign({}, app.state.natal, { mode: 'synastry' }); app.save();
        dlg.close(); if (window.ROUTES && ROUTES.go) ROUTES.go('natal'); else location.hash = '#natal'; if (window.NatalView) NatalView.update();
      }
      else if (a === 'del' && c) { if (confirm(`Удалить карту «${c.name}»?`)) await chartsRef().doc(c.id).delete(); }
      else if (a === 'savePartner') {
        const p = app.state.partner;
        if (!app.partnerChart) throw new Error('Сначала подтвердите время рождения партнёра.');
        await chartsRef().add({ name: p.name || 'Партнёр', date: p.date, time: p.time, place: cleanPlace(p.place), ...savedTiming(p), createdAt: fb.firestore.FieldValue.serverTimestamp() });
        note = { t: 'Карта партнёра сохранена.', ok: true }; render();
      }
    } catch (e) { note = { t: errText(e) }; render(); }
  }
  async function submit(kind, form) {
    if (busy) return;
    const v = (id) => { const el = form.querySelector('#' + id); return el ? el.value.trim() : ''; };
    const raw = (id) => { const el = form.querySelector('#' + id); return el ? el.value : ''; };
    note = null;
    const box = form.querySelector('#accConsent');
    const keep = { email: v('accEmail'), name: v('accName'), consent: !!(box && box.checked) };
    const fail = (t) => { note = { t }; render(); refill(keep); };
    if (kind === 'register' && !keep.consent) return fail('Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.');
    if (kind === 'register' || kind === 'password') {
      if (raw('accPass').length < 6) return fail('Пароль должен быть не короче 6 символов.');
      if (raw('accPass') !== raw('accPass2')) return fail('Пароли не совпадают.');
    }
    if ((kind === 'login' || kind === 'register' || kind === 'reset') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(keep.email)) return fail('Проверьте адрес почты.');
    if (kind === 'quickSave' && (!quick || quick.done || !v('accQuickName'))) return fail('Дайте карте название.');
    if (kind === 'save' && !v('accSaveName')) return fail('Дайте карте название.');
    if (kind === 'delete' && !raw('accDelPass')) return fail('Введите пароль, чтобы подтвердить удаление.');
    busy = true;
    render(); refill(keep);
    try {
      await boot();
      if (kind === 'login') {
        await auth.signInWithEmailAndPassword(keep.email, raw('accPass'));
      } else if (kind === 'register') {
        const pass = raw('accPass');
        const draft = quick;
        const cred = await auth.createUserWithEmailAndPassword(keep.email, pass);
        if (keep.name) await cred.user.updateProfile({ displayName: keep.name });
        let mailSent = true;
        try { await withContinue((s) => cred.user.sendEmailVerification(s)); }
        catch (e) {
          if (!draft || quick !== draft) throw e;
          mailSent = false;
        }
        user = auth.currentUser;
        screen = quick ? 'quickSave' : 'profile';
        note = draft && quick === draft
          ? { t: mailSent ? 'Аккаунт создан. Письмо для подтверждения отправлено.' : 'Аккаунт создан, но письмо для подтверждения не отправилось.', ok: mailSent, keep: true }
          : { t: 'Аккаунт создан.', ok: true, keep: true };
        renderButton();
      } else if (kind === 'reset') {
        await withContinue((s) => auth.sendPasswordResetEmail(keep.email, s));
        note = { t: `Если ${keep.email} зарегистрирован, на него пришло письмо со ссылкой для нового пароля. Проверьте и папку «Спам».`, ok: true };
      } else if (kind === 'password') {
        const cred = fb.auth.EmailAuthProvider.credential(user.email, raw('accOld'));
        await user.reauthenticateWithCredential(cred);
        await user.updatePassword(raw('accPass'));
        screen = 'profile'; note = { t: 'Пароль изменён.', ok: true };
      } else if (kind === 'delete') {
        busy = false;
        await deleteAccount(raw('accDelPass'));
        return;
      } else if (kind === 'quickSave') {
        const draft = quick;
        if (!user || !draft || draft.done) throw new Error('Войдите и откройте сохранение карты снова.');
        await chartsRef().add({ ...draft.chart, name: v('accQuickName').slice(0, 60), createdAt: fb.firestore.FieldValue.serverTimestamp() });
        if (quick === draft) {
          draft.done = true;
          note = { t: 'Карта сохранена.', ok: true };
        }
      } else if (kind === 'save') {
        const cur = app.current();
        if (!app.chart) throw new Error('Сначала проверьте дату, место и время рождения.');
        await chartsRef().add({ name: v('accSaveName').slice(0, 60), date: cur.date, time: cur.time, place: cleanPlace(cur.place), ...savedTiming(cur), createdAt: fb.firestore.FieldValue.serverTimestamp() });
        note = { t: 'Карта сохранена.', ok: true };
      }
    } catch (e) { note = { t: errText(e) }; }
    busy = false;
    render(); refill(keep);
  }
  // keep what the person typed when the form is redrawn
  function refill(keep) {
    if (!dlg) return;
    const e = dlg.querySelector('#accEmail'), n = dlg.querySelector('#accName');
    if (e && keep.email) e.value = keep.email;
    if (n && keep.name) n.value = keep.name;
    const c = dlg.querySelector('#accConsent');
    if (c && keep.consent) c.checked = true;
  }

  window.Account = {
    openQuickSave() {
      if (!cfg?.apiKey || !app.chart || !app.conv) return false;
      const cur = app.current();
      if (!cur.date || !cur.time || !cur.place) return false;
      const chart = { date: cur.date, time: cur.time, place: cleanPlace(cur.place), ...savedTiming(cur) };
      void open({ chart, name: 'Моя карта', done: false });
      return true;
    },
    charts: () => charts.map((c) => ({ id: c.id, name: c.name, date: c.date })),
    init(a) {
      app = a;
      cfg = window.FIREBASE_CONFIG;
      if (!cfg || !cfg.apiKey) return;          // no Firebase project yet: the site works without an account
      renderButton();
      $('accBtn').addEventListener('click', () => void open());
      const sel = $('pSaved');
      if (sel) sel.addEventListener('change', () => {
        const c = charts.find((x) => x.id === sel.value);
        if (c) app.setPartner({ name: c.name, date: c.date, time: c.time, place: c.place, ...savedTiming(c) });
        sel.value = '';
      });
      // restore the session in the background
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1200));
      idle(() => boot().catch(() => {}));
    },
  };
})();
