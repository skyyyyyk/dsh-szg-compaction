'use strict';

// Offline contract test: execute the shipped-style loader registration and pure
// form actions. No browser, React/DOM renderer, profile, or RPC transport.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const PACKAGE = 'dsh-szg-compaction';
const SLOT = 'plugins.row.config';
const SLOT_KEY = `${PACKAGE}#szg-compaction`;

function load() {
  const file = join(__dirname, '../client.js');
  const modules = [];
  const imports = [];
  runInNewContext(readFileSync(file, 'utf8'), {
    window: { __ModuleLoader__: { load: module => { modules.push(module); } } },
  }, { filename: file });
  assert.equal(modules.length, 1, 'one client artifact must register one module');
  assert.equal(modules[0].id, PACKAGE);
  const client = modules[0].factory(id => {
    imports.push(id);
    assert.equal(id, 'react', 'only the DSH-provided React baseline is required');
    return Object.freeze({ createElement: () => assert.fail('This test never renders React') });
  });
  return { client, imports };
}

function ready(value = {}, state = {}) {
  return { status: 'ready', value: { mode: 'managed', waterlinePercent: 50, unrelated: 'keep', ...value }, revision: 0, writable: true, ...state };
}

function sink(state = ready(), settle = () => true) {
  const calls = [];
  return { calls, form: { state, async mutate(operations, revision) {
    calls.push([structuredClone(operations), revision]);
    return settle();
  } } };
}

const set = (field, value) => ({ op: 'set', path: [field], value });

test('registers localized row configuration against the actual package and row key', () => {
  const { client, imports } = load();
  assert.deepEqual(imports, ['react']);
  assert.deepEqual(structuredClone(client.inject), ['slots', 'locale']);
  const locales = [], pending = [], entries = [], effects = [];
  const unregister = () => {};
  const localeDispose = () => {};
  client.apply({
    effect(setup) { effects.push(setup()); },
    locale: { register(ns, dictionaries) { locales.push([ns, dictionaries]); return localeDispose; } },
    slots: {
      inject(name, callback) { pending.push([name, callback]); },
      register(options, renderer) { entries.push([options, renderer]); return unregister; },
    },
  });
  assert.equal(locales.length, 1);
  assert.deepEqual(effects, [localeDispose]);
  const [ns, dictionaries] = locales[0];
  assert.ok(ns);
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort());
  for (const key of ['summary', 'managed', 'native', 'saved', 'refused', 'unconfirmed']) {
    assert.ok(dictionaries.zh[key] && dictionaries.en[key], `localized ${key}`);
  }
  assert.equal(pending.length, 1);
  assert.equal(pending[0][0], SLOT);
  assert.equal(entries.length, 0, 'wait for the slot owner before registering');
  assert.equal(pending[0][1](), unregister, 'slot lifetime owns the registration disposer');
  assert.equal(entries.length, 1);
  assert.deepEqual(structuredClone(entries[0][0]), { name: SLOT, key: SLOT_KEY, locale: ns });
  assert.equal(typeof entries[0][1], 'function');
  assert.equal(entries[0][1]({ view: 'summary', t: key => dictionaries.zh[key] }), dictionaries.zh.summary);
});

test('builds a draft from host-effective values and accepts revision zero', () => {
  const { client } = load();
  const draft = client.draftFrom(ready({ mode: 'native', waterlinePercent: 57 }));
  assert.equal(draft.mode, 'native');
  assert.equal(draft.text, '57');
  assert.equal(draft.revision, 0);
  for (const absent of [undefined, { status: 'loading' }, ready({ mode: 'unknown' }), ready({ waterlinePercent: 50.5 }), ready({}, { revision: undefined })]) {
    assert.equal(client.draftFrom(absent), null);
  }
});

test('commits the two changed fields together and never restates unrelated fields', async () => {
  const { client } = load();
  const { form, calls } = sink(ready({ mode: 'native', waterlinePercent: 44 }, { revision: 7 }));
  const draft = { ...client.draftFrom(form.state), mode: 'managed', text: '50' };
  assert.equal(await client.saveDraft(form, draft), 'saved');
  assert.deepEqual(calls, [[[set('mode', 'managed'), set('waterlinePercent', 50)], 7]]);
});

test('managed waterline accepts both endpoints and rejects invalid input before sending', async () => {
  const { client } = load();
  const { form, calls } = sink();
  const draft = client.draftFrom(form.state);
  for (const text of ['19', '81', '20.5', '', ' 50 ', '1e2', '2e1', 'Infinity', 'NaN', '3'.repeat(400)]) {
    assert.equal(await client.saveDraft(form, { ...draft, text }), 'invalid', text);
  }
  assert.equal(await client.saveDraft(form, { ...draft, mode: 'other' }), 'invalid');
  assert.deepEqual(calls, []);
  for (const text of ['20', '80']) {
    assert.equal(await client.saveDraft(form, { ...draft, text }), 'saved');
  }
  assert.deepEqual(calls, [[ [set('waterlinePercent', 20)], 0 ], [ [set('waterlinePercent', 80)], 0 ]]);
});

test('following native saves only the mode and keeps the remembered waterline', async () => {
  const { client } = load();
  const { form, calls } = sink();
  const draft = { ...client.draftFrom(form.state), mode: 'native', text: 'not a percent' };
  assert.equal(await client.saveDraft(form, draft), 'saved');
  assert.deepEqual(calls, [[[set('mode', 'native')], 0]]);
});

test('missing, loading, read-only and unchanged forms do not issue mutations', async () => {
  const { client } = load();
  const { form, calls } = sink();
  const draft = client.draftFrom(form.state);
  assert.equal(await client.saveDraft(undefined, { ...draft, text: '60' }), 'unavailable');
  for (const state of [{ ...form.state, status: 'loading' }, { ...form.state, writable: false }]) {
    assert.equal(await client.saveDraft({ ...form, state }, { ...draft, text: '60' }), 'unavailable');
  }
  assert.equal(await client.saveDraft(form, draft), 'unchanged');
  assert.deepEqual(calls, []);
});

test('uses the draft revision on conflict and distinguishes a lost response', async () => {
  const { client } = load();
  const old = ready({}, { revision: 2 });
  const draft = { ...client.draftFrom(old), text: '60' };
  const rejected = sink(ready({ waterlinePercent: 65 }, { revision: 3 }), () => false);
  assert.equal(await client.saveDraft(rejected.form, draft), 'refused');
  assert.deepEqual(rejected.calls, [[[set('waterlinePercent', 60)], 2]]);
  const failed = sink(old, () => { throw new Error('synthetic lost response'); });
  assert.equal(await client.saveDraft(failed.form, draft), 'unconfirmed');
  assert.deepEqual(failed.calls, [[[set('waterlinePercent', 60)], 2]]);
  assert.equal(draft.text, '60', 'a write error never consumes the staged draft');
});
