import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Blob as RealBlob } from 'buffer';
// FileTokens and TokenConfig are set up by the global test setup. The same
// files are counted in the backend's file-tokens test: both must agree.

const be = (n, size = 4) => Array.from({ length: size }, (_, i) => String.fromCharCode(Math.floor(n / 256 ** (size - 1 - i)) % 256)).join('');
const le = (n, size = 4) => [...be(n, size)].reverse().join('');
const z = (n) => '\0'.repeat(n);
const url = (type, bytes) => `data:${type};base64,${btoa(bytes)}`;
const part = (type, bytes) => (type.startsWith('image/') ? { type: 'image_url', image_url: { url: url(type, bytes) } }
  : type === 'application/pdf' ? { type: 'document', document: { url: url(type, bytes) } }
    : { type: 'media', media: { url: url(type, bytes) } });
const count = (type, bytes, model = 'gemini-2-5-pro') => TokenConfig.estimateInputTokens([{ role: 'user', content: [part(type, bytes)] }], model);

const pageObject = (n) => `${n} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`;
const pdf = (pages) => '%PDF-1.4\n2 0 obj\n<< /Type /Pages >>\nendobj\n' + Array.from({ length: pages }, (_, i) => pageObject(10 + i)).join('');
const deflate = async (text) => {
  const packed = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  return Array.from(packed, c => String.fromCharCode(c)).join('');
};
// As LaTeX and Acrobat write it: the page objects packed, the drawings (two more than pages) not.
const packed = async (pages) => {
  const objects = Array.from({ length: pages }, () => '<</Type/Page/Parent 2 0 R>>');
  let at = 0;
  const head = objects.map((o, i) => { const pair = `${10 + i} ${at}`; at += o.length + 1; return pair; }).join(' ') + ' ';
  const body = await deflate(head + objects.join(' '));
  return '%PDF-1.5\n' + '5 0 obj\n<</Length 3>>\nstream\nabc\nendstream\nendobj\n'.repeat(pages + 2)
    + `9 0 obj\n<</Filter/FlateDecode/First ${head.length}/N ${pages}/Type/ObjStm/Length ${body.length}>>\nstream\n${body}\nendstream\nendobj\n`;
};

describe('What a file takes of a model\'s window', () => {
  // The test page's own Blob can't be read as a stream.
  beforeAll(() => { vi.stubGlobal('Blob', RealBlob); });
  afterAll(() => { vi.unstubAllGlobals(); });

  it('a PDF: its pages', () => {
    expect(count('application/pdf', pdf(1), 'claude-4-7-opus')).toBe(2400);
    expect(count('application/pdf', pdf(100), 'claude-4-7-opus')).toBe(240000);
    expect(count('application/pdf', pdf(100))).toBe(120000);
    expect(count('application/pdf', pdf(100), 'gemini-2-5-flash')).toBe(56000);
    // Saved again, with its pages written anew at the end: the same pages.
    expect(count('application/pdf', pdf(20) + pdf(20))).toBe(24000);
    expect(count('application/pdf', '%PDF-1.4\n<< /Linearized 1 /L 90000 /N 12 >>')).toBe(12 * 1200);
    // Nothing to read in it: by its size.
    expect(count('application/pdf', '%PDF-1.4' + z(99992))).toBe(2400);
    expect(count('application/pdf', pdf(2000), 'claude-4-7-opus')).toBe(1000000);
  });

  it('a PDF with its pages packed: right once it is picked, about right before that', async () => {
    const fresh = await packed(30);
    expect(count('application/pdf', fresh)).toBe(32 * 1200);
    // Meanwhile it is read whole, for the next key press.
    await expect.poll(() => count('application/pdf', fresh)).toBe(30 * 1200);
    const picked = await packed(40);
    const file = await AttachmentUtils.read(new File([Uint8Array.from(picked, c => c.charCodeAt(0))], 'report.pdf', { type: 'application/pdf' }));
    expect(FileTokens.of(file.dataUrl, 'gemini-2-5-pro')).toBe(40 * 1200);
  });

  it('a recording: its length', () => {
    const wav = 'RIFF' + le(0) + 'WAVEfmt ' + le(16) + le(1, 2) + le(1, 2) + le(16000) + le(32000) + le(2, 2) + le(16, 2) + 'data' + le(320000);
    expect(count('audio/wav', wav + z(320000 - wav.length))).toBe(320);
    const frame = '\xff\xfb\x90\x00' + z(413); // 128 kbit/s, 44,100 Hz
    expect(count('audio/mpeg', 'ID3\x04' + z(5) + '\x0a' + z(10) + frame.repeat(383))).toBe(320);
    const counted = '\xff\xfb\x90\x00' + z(32) + 'Xing' + be(1) + be(3829); // says it holds 3,829 frames
    expect(count('audio/mpeg', counted + z(417 - counted.length) + frame.repeat(4))).toBe(Math.ceil(3829 * 1152 / 44100 * 32));
    const film = (length) => be(16) + 'ftypisom' + z(4) + be(8 + 1000) + 'mdat' + z(1000) + be(116) + 'moov' + be(108) + 'mvhd' + z(4) + z(8) + be(600) + be(length) + z(80);
    expect(count('audio/mp4', film(60 * 600))).toBe(1920);
    expect(count('video/mp4', film(60 * 600))).toBe(6000);
    expect(count('audio/flac', 'fLaC\0\0\0\x22' + z(10) + be(44100 << 4 | 1, 3) + '\xf0' + be(44100 * 10) + z(16))).toBe(320);
    expect(count('audio/ogg', 'OggS\0\x02' + z(20) + '\x01\x13OpusHead' + z(11) + 'OggS\0\x04' + le(48000 * 10) + z(4) + z(16))).toBe(320);
    expect(count('audio/aiff', 'FORM' + be(0) + 'AIFFCOMM' + be(18) + be(1, 2) + be(80000) + be(16, 2) + '\x40\x0b' + be(8000 * 2 ** 19) + z(4))).toBe(320);
    expect(count('video/webm', '\x1a\x45\xdf\xa3' + z(30) + '\x44\x89\x84' + '\x46\x1c\x40\x00' + z(100))).toBe(1000); // 10,000 ms
    // One that doesn't say (a browser's own recording): by its size.
    expect(count('video/webm', '\x1a\x45\xdf\xa3' + z(1249996))).toBe(1000);
  });

  it('a picture: its size on Claude, as Claude\'s own table has it', () => {
    const png = (w, h) => '\x89PNG\r\n\x1a\n' + be(13) + 'IHDR' + be(w) + be(h) + z(5);
    for (const [w, h, tokens] of [[200, 200, 64], [1000, 1000, 1296], [1092, 1092, 1521], [1920, 1080, 2691], [2000, 1500, 3888], [3840, 2160, 4784]]) {
      expect(count('image/png', png(w, h), 'claude-4-7-opus')).toBe(tokens);
    }
    const jpeg = '\xff\xd8\xff\xe1' + be(500, 2) + z(498) + '\xff\xc0' + be(17, 2) + '\x08' + be(1000, 2) + be(1000, 2) + z(20);
    expect(count('image/jpeg', jpeg, 'claude-4-7-opus')).toBe(1296);
    expect(count('image/gif', 'GIF89a' + le(1000, 2) + le(1000, 2) + z(20), 'claude-4-7-opus')).toBe(1296);
    expect(count('image/webp', 'RIFF' + z(4) + 'WEBPVP8X' + z(8) + le(999, 3) + le(999, 3), 'claude-4-7-opus')).toBe(1296);
    expect(count('image/png', png(1920, 1080), 'gpt-6-1-terra')).toBe(1600);
  });

  it('nothing to read: the flat count', () => {
    const flat = [{ role: 'user', content: [{ type: 'document', document: { url: 'data:' } }, { type: 'media' }, { type: 'image_url', image_url: { url: 'https://example.com/a.png' } }, null, 'Hi'] }];
    expect(TokenConfig.estimateInputTokens(flat, 'claude-4-7-opus')).toBe(3000 + 3000 + 1600 + 1);
    for (const type of ['audio/mpeg', 'video/mp4', 'audio/wav']) expect(count(type, 'x')).toBeGreaterThanOrEqual(1);
  });

  it('the price shown before a message goes, and a file a connector returned', () => {
    const asked = (content) => TokenConfig.estimateMicros('claude-4-7-opus', [{ role: 'user', content }]);
    const more = 99 * 2400 * 1.25 * 8; // 99 more pages, at $8 a million tokens
    expect(asked([part('application/pdf', pdf(100))]) - asked([part('application/pdf', pdf(1))])).toBe(more);
    // What it takes of a window: a file's count needs no margin for that.
    const msgs = [{ role: 'user', content: [part('application/pdf', pdf(100))] }];
    expect(TokenConfig.estimateSendTokens(msgs, { model: 'claude-4-7-opus', fit: true }) - TokenConfig.estimateSendTokens([], { model: 'claude-4-7-opus' })).toBe(240000);
    const returned = (pages) => [{ type: 'tool_result', tool_use_id: 't1', content: [part('application/pdf', pdf(pages))] }];
    expect(asked(returned(100)) - asked(returned(1))).toBe(more);
  });
});
