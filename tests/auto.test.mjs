// auto.js is a browser module that touches the DOM on load, so its pure helpers
// are sliced out of the source and evaluated here, like tests/lrc.test.mjs does for app.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../auto.js', import.meta.url), 'utf8');
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const { guessMeta, buildLines } = new Function(
  slice('function guessMeta', 'async function lrclib') +
  slice('function buildLines', 'let worker') +
  'return {guessMeta,buildLines};')();

test('guessMeta prefers ID3 tags', () => {
  assert.deepEqual(guessMeta({ name: 'x.mp3' }, { title: 'Song', artist: 'Band' }), { title: 'Song', artist: 'Band' });
});

test('guessMeta splits "Artist - Title" filenames and strips video noise', () => {
  assert.deepEqual(
    guessMeta({ name: 'The_Killers - Mr. Brightside (Official Video) [HD].mp3' }, {}),
    { title: 'Mr. Brightside', artist: 'The Killers' });
});

test('guessMeta keeps the whole name as the title when there is no artist', () => {
  assert.deepEqual(guessMeta({ name: 'demo.wav' }, {}), { title: 'demo', artist: undefined });
});

test('buildLines merges sub-word tokens and drops bracketed noise', () => {
  const chunks = [
    { text: ' Hel', timestamp: [0, 0.2] }, { text: 'lo', timestamp: [0.2, 0.4] },
    { text: ' [Music]', timestamp: [0.4, 0.5] }, { text: ' world', timestamp: [0.5, 0.9] },
  ];
  const lines = buildLines(chunks);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Hello world');
  assert.equal(lines[0].t, 0);
});

test('buildLines starts a new line after a long pause', () => {
  const lines = buildLines([
    { text: ' one', timestamp: [0, 0.5] },
    { text: ' two', timestamp: [3, 3.5] },
  ]);
  assert.deepEqual(lines.map((l) => l.text), ['one', 'two']);
});

// Minimal ID3v2.3 tag with the given frames, wrapped in a File-like object.
const id3Fn = new Function(slice('async function id3', 'function guessMeta') + 'return id3;')();
function tagFile(frames) {
  const body = frames.flatMap(([id, bytes]) => {
    const n = bytes.length;
    return [...Buffer.from(id), (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, 0, 0, ...bytes];
  });
  const size = body.length;
  const head = [0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127];
  const buf = new Uint8Array([...head, ...body]);
  return { slice: (a, b) => ({ arrayBuffer: async () => buf.slice(a, b).buffer }) };
}

test('id3 reads latin1 and UTF-8 text frames', async () => {
  const f = tagFile([['TIT2', [0, ...Buffer.from('Song')]], ['TPE1', [3, ...Buffer.from('Bänd', 'utf8')]]]);
  assert.deepEqual(await id3Fn(f), { title: 'Song', artist: 'Bänd' });
});

test('id3 honours big-endian UTF-16 byte-order marks', async () => {
  const be = [0xfe, 0xff, ...Buffer.from('Hi', 'utf16le').swap16()];
  const le = [0xff, 0xfe, ...Buffer.from('Yo', 'utf16le')];
  assert.deepEqual(await id3Fn(tagFile([['TIT2', [1, ...be]], ['TPE1', [1, ...le]]])), { title: 'Hi', artist: 'Yo' });
});

test('id3 keeps the first of several NUL-separated artists', async () => {
  const f = tagFile([['TPE1', [0, ...Buffer.from('Alpha\0Beta')]]]);
  assert.equal((await id3Fn(f)).artist, 'Alpha');
});

test('id3 returns nothing for files without a tag', async () => {
  const f = { slice: () => ({ arrayBuffer: async () => new Uint8Array(16).buffer }) };
  assert.deepEqual(await id3Fn(f), {});
});

test('guessMeta drops leading album track numbers', () => {
  assert.deepEqual(guessMeta({ name: '03 - Queen - Bohemian Rhapsody.mp3' }, {}), { title: 'Bohemian Rhapsody', artist: 'Queen' });
  assert.deepEqual(guessMeta({ name: '07. Yesterday.flac' }, {}), { title: 'Yesterday', artist: undefined });
  assert.deepEqual(guessMeta({ name: '99 Luftballons.mp3' }, {}), { title: '99 Luftballons', artist: undefined });
});

test('guessMeta fills a missing artist from an "Artist - Title" filename when only the title tag exists', () => {
  assert.deepEqual(guessMeta({ name: 'Queen - Bohemian Rhapsody.mp3' }, { title: 'Bohemian Rhapsody' }), { title: 'Bohemian Rhapsody', artist: 'Queen' });
  // A title tag still wins over the filename title
  assert.deepEqual(guessMeta({ name: 'Queen - Bohemian Rhapsody.mp3' }, { title: 'Bohemian Rhapsody - Remastered' }), { title: 'Bohemian Rhapsody - Remastered', artist: 'Queen' });
  // No separator: nothing to take the artist from
  assert.deepEqual(guessMeta({ name: 'demo.wav' }, { title: 'Demo Song' }), { title: 'Demo Song', artist: undefined });
});
