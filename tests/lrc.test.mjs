// Run with: node --test tests/
// app.js is a browser IIFE, so the pure helpers are sliced out of the source and evaluated here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const { parse, fmt, lrcTime, lineAt } = new Function(
  slice('const fmt=', 'function setLyrics') + 'return {parse,fmt,lrcTime,lineAt};')();

test('timed LRC is sorted and metadata tags are dropped', () => {
  const p = parse('[ti:Song]\n[00:05.00]second\n[00:01.50]first');
  assert.equal(p.timed, true);
  assert.deepEqual(p.lines, [{ t: 1.5, text: 'first' }, { t: 5, text: 'second' }]);
});

test('repeated timestamps on one line expand to several entries', () => {
  const p = parse('[00:01.00][00:10.00]chorus');
  assert.deepEqual(p.lines.map((l) => l.t), [1, 10]);
});

test('[offset:] shifts lyrics earlier and clamps at zero', () => {
  const p = parse('[offset:+500]\n[00:00.20]a\n[00:02.00]b');
  assert.deepEqual(p.lines.map((l) => l.t), [0, 1.5]);
});

test('plain text stays untimed for tap-sync', () => {
  const p = parse('one\r\ntwo\n\n');
  assert.equal(p.timed, false);
  assert.deepEqual(p.lines.map((l) => l.text), ['one', 'two']);
});

test('time formatting round-trips the LRC shape', () => {
  assert.equal(fmt(75.9), '1:15');
  assert.equal(fmt(NaN), '0:00');
  assert.equal(lrcTime(65.5), '[01:05.50]');
});

test('lrcTime rounds to centiseconds without producing [mm:60.00]', () => {
  assert.equal(lrcTime(59.999), '[01:00.00]');
  assert.equal(lrcTime(119.996), '[02:00.00]');
  assert.equal(lrcTime(-3), '[00:00.00]');
});

test('fmt shows 0:00 for an unknown (Infinity) duration', () => {
  assert.equal(fmt(Infinity), '0:00');
  assert.equal(fmt(-5), '0:00');
  assert.equal(fmt(3599), '59:59');
});

test('accepts [mm:ss:xx] and [mm:ss] stamps as well as [mm:ss.xx]', () => {
  const p = parse('[00:01:50]colon\n[00:03]bare\n[00:02.25]dot');
  assert.deepEqual(p.lines.map((l) => [l.t, l.text]), [[1.5, 'colon'], [2.25, 'dot'], [3, 'bare']]);
});

test('lineAt finds the current line and its progress', () => {
  const ls = [{ t: 0 }, { t: 2 }, { t: 4 }];
  assert.deepEqual(lineAt(ls, 1, 10), [0, 0.5]);
  assert.deepEqual(lineAt(ls, 5, 6), [2, 0.5]);
});

test('lineAt ignores lines left unstamped by an unfinished tap-sync', () => {
  const ls = [{ t: 0 }, { t: 2 }, { t: null }, { t: null }];
  const [i, p] = lineAt(ls, 3, 10);
  assert.equal(i, 1);
  assert.ok(p > 0 && p < 1);
});

test('lineAt returns -1 before the first stamp', () => {
  assert.deepEqual(lineAt([{ t: 5 }], 1, 10), [-1, 0]);
});

test('strips a leading UTF-8 BOM so the first stamp and [offset:] are honoured', () => {
  const p = parse('\uFEFF[offset:+500]\n[00:02.00]first');
  assert.deepEqual(p.lines, [{ t: 1.5, text: 'first' }]);
});

test('drops enhanced-LRC word timestamps from the displayed text', () => {
  const p = parse('[00:01.00]<00:01.00>Hello <00:01.40>world<00:01.90>');
  assert.equal(p.lines[0].text, 'Hello world');
  const plain = parse('<00:01.00>not a stamp? <b>kept</b>');
  assert.equal(plain.lines[0].text, 'not a stamp? <b>kept</b>');
});

test('parse tolerates empty or missing input', () => {
  assert.deepEqual(parse(''), { timed: false, lines: [] });
  assert.deepEqual(parse(undefined), { timed: false, lines: [] });
});
