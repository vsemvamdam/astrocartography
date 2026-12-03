/* Quick-save registration, including recovery if the verification request fails. No network. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/account.js'), 'utf8');
const flush = () => new Promise(setImmediate);

class Element {
  constructor() {
    this.handlers = new Map(); this.innerHTML = ''; this.open = false;
    this.classList = { toggle() {} };
  }
  addEventListener(name, fn) { this.handlers.set(name, fn); }
  emit(name, event) { this.handlers.get(name)?.({ preventDefault() {}, ...event }); }
  setAttribute() {}
  querySelector() { return null; }
  showModal() { this.open = true; }
}
async function run(initialFailure) {
  const elements = new Map(['accBtn', 'accBtnText'].map(id => [id, new Element()]));
  let dialog, onAuth, attempts = 0, writes = [];
  const user = {
    uid: 'demo', email: 'tester@example.invalid', emailVerified: false,
    async sendEmailVerification() {
      attempts++;
      if (initialFailure && attempts === 1) throw Object.assign(new Error('simulated'), { code: 'auth/network-request-failed' });
    },
    async reload() {},
  };
  const auth = {
    currentUser: null,
    onAuthStateChanged(callback) { onAuth = callback; callback(this.currentUser); },
    async createUserWithEmailAndPassword() {
      this.currentUser = user; onAuth(user); return { user };
    },
  };
  const collection = {
    doc: () => collection, collection: () => collection,
    orderBy: () => ({ onSnapshot(onData) { onData({ docs: [] }); return () => {}; } }),
    async add(row) { writes.push(row); },
  };
  const firestore = Object.assign(() => collection, { FieldValue: { serverTimestamp: () => 1 } });
  const doc = {
    getElementById: id => elements.get(id) || null,
    createElement: tag => tag === 'dialog' ? (dialog = new Element()) : new Element(),
    head: { appendChild(element) { element.onload(); } }, body: { appendChild() {} },
  };
  const ctx = vm.createContext({ document: doc, location: { origin: 'https://example.invalid', pathname: '/ascendent/' },
    setTimeout, requestIdleCallback() {}, FIREBASE_CONFIG: { apiKey: 'fixture' },
    firebase: { initializeApp() {}, auth: () => auth, firestore } });
  ctx.window = ctx;
  vm.runInContext(source, ctx);
  ctx.Account.init({ chart: {}, conv: {}, state: {}, current: () => ({
    date: '2014-10-26', time: '01:30:00', place: { name: 'Москва', lat: 55.75, lon: 37.61 },
    birthChoice: { utc: 1414276200000 } }) });
  assert.equal(ctx.Account.openQuickSave(), true);
  await flush();
  const act = (act) => dialog.emit('click', { target: { closest: () => ({ dataset: { act } }) } });
  const submit = (kind, fields) => dialog.emit('submit', { target: {
    dataset: { form: kind }, querySelector: id => fields[id.slice(1)] || null,
  } });
  act('register');
  submit('register', { accEmail: { value: user.email }, accPass: { value: 'testing123' },
    accPass2: { value: 'testing123' }, accConsent: { checked: true } });
  await flush();
  assert.match(dialog.innerHTML, /Сохранить карту/);
  assert.match(dialog.innerHTML, initialFailure ? /письмо для подтверждения не отправилось/ : /Письмо для подтверждения отправлено/);
  assert.match(dialog.innerHTML, /data-act="resend"/);
  submit('quickSave', { accQuickName: { value: 'Выбранное время' } });
  await flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].birthChoice.utc, 1414276200000);
  assert.match(dialog.innerHTML, /Карта сохранена/);
  if (initialFailure) {
    act('resend');
    await flush();
    assert.equal(attempts, 2);
    assert.match(dialog.innerHTML, /Письмо отправлено/);
    assert.equal(writes.length, 1);
  }
  user.emailVerified = true;
  act('verified');
  await flush();
  assert.match(dialog.innerHTML, /Почта подтверждена/);
  assert.doesNotMatch(dialog.innerHTML, /data-act="resend"/);
}
(async () => {
  await run(false);
  await run(true);
  console.log('quick-save registration: 2 scenarios passed, including failure, save, resend, and confirmation');
})().catch(err => { console.error(err); process.exitCode = 1; });
