'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createLauncher, resolveExplorerExe } = require('../src/launcher');

function fakeSpawn() {
  const calls = [];
  const children = [];
  const spawn = (...args) => {
    const child = new EventEmitter();
    child.unrefCalled = 0;
    child.unref = () => { child.unrefCalled++; };
    calls.push(args);
    children.push(child);
    return child;
  };
  return { spawn, calls, children };
}

test('引数とオプションが仕様どおり', async () => {
  const f = fakeSpawn();
  const p = createLauncher({ spawn: f.spawn, env: { SystemRoot: 'D:\\WINNT' } })("C:\\日本語 dir\\a#%&,;'.xlsx");
  f.children[0].emit('spawn');
  await p;
  assert.deepStrictEqual(f.calls[0], [
    'D:\\WINNT\\explorer.exe',
    ['"C:\\日本語 dir\\a#%&,;\'.xlsx"'],
    { shell: false, windowsVerbatimArguments: true, windowsHide: true, detached: true, stdio: 'ignore' },
  ]);
  assert.strictEqual(f.children[0].unrefCalled, 1);
});

test('SystemRoot が不正または未設定なら C:\\Windows', () => {
  assert.strictEqual(resolveExplorerExe({}), 'C:\\Windows\\explorer.exe');
  assert.strictEqual(resolveExplorerExe({ SystemRoot: 'relative' }), 'C:\\Windows\\explorer.exe');
  assert.strictEqual(resolveExplorerExe({ SystemRoot: '\\\\srv\\share' }), 'C:\\Windows\\explorer.exe');
  assert.strictEqual(resolveExplorerExe({ SystemRoot: 'C:\\Win"dows' }), 'C:\\Windows\\explorer.exe');
  assert.strictEqual(resolveExplorerExe({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\explorer.exe');
});

test('error で reject し、その後の spawn では結果が変わらない', async () => {
  const f = fakeSpawn();
  const p = createLauncher({ spawn: f.spawn, env: {} })('C:\\a.xlsx');
  const err = new Error('boom');
  f.children[0].emit('error', err);
  f.children[0].emit('spawn');
  await assert.rejects(p, err);
});

test('spawn で resolve し、その後の error は未処理例外にならない', async () => {
  const f = fakeSpawn();
  const p = createLauncher({ spawn: f.spawn, env: {} })('C:\\a.xlsx');
  f.children[0].emit('spawn');
  f.children[0].emit('error', new Error('late'));
  await p;
});

test('spawn が同期的に例外を投げたら reject', async () => {
  const launch = createLauncher({ spawn: () => { throw new Error('sync'); }, env: {} });
  await assert.rejects(launch('C:\\a.xlsx'), /sync/);
});
