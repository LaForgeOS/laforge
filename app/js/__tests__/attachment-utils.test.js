import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

beforeAll(() => {
  const code = readFileSync(resolve(__dirname_local, '..', 'lib/attachment-utils.js'), 'utf-8')
    .replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
});

const fakeFile = (name, type) => ({ name, type, size: 1 });

describe('AttachmentUtils.classify', () => {
  it('classifies images by MIME', () => {
    expect(AttachmentUtils.classify(fakeFile('a.png',  'image/png'))).toBe('image');
    expect(AttachmentUtils.classify(fakeFile('a.webp', 'image/webp'))).toBe('image');
    expect(AttachmentUtils.classify(fakeFile('a.jpg',  'image/jpeg'))).toBe('image');
    expect(AttachmentUtils.classify(fakeFile('a.gif',  'image/gif'))).toBe('image');
  });

  it('classifies PDFs by MIME or extension', () => {
    expect(AttachmentUtils.classify(fakeFile('doc.pdf', 'application/pdf'))).toBe('pdf');
    expect(AttachmentUtils.classify(fakeFile('doc.pdf', ''))).toBe('pdf');
  });

  it('classifies audio by MIME', () => {
    expect(AttachmentUtils.classify(fakeFile('c.mp3', 'audio/mpeg'))).toBe('audio');
    expect(AttachmentUtils.classify(fakeFile('c.wav', 'audio/wav'))).toBe('audio');
  });

  it('classifies video by MIME', () => {
    expect(AttachmentUtils.classify(fakeFile('v.mp4', 'video/mp4'))).toBe('video');
    expect(AttachmentUtils.classify(fakeFile('v.webm', 'video/webm'))).toBe('video');
  });

  it('classifies text by MIME prefix', () => {
    expect(AttachmentUtils.classify(fakeFile('notes.txt', 'text/plain'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('main.js',   'text/javascript'))).toBe('text');
  });

  it('classifies text by MIME extras (JSON, YAML, etc.)', () => {
    expect(AttachmentUtils.classify(fakeFile('a.json', 'application/json'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('a.yml',  'application/yaml'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('a.rtf',  'application/rtf'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('a.rtf',  'text/rtf'))).toBe('text');
  });

  it('falls back to extension when MIME is empty', () => {
    expect(AttachmentUtils.classify(fakeFile('notes.md', ''))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('clip.m4a', ''))).toBe('audio');
    expect(AttachmentUtils.classify(fakeFile('clip.mov', ''))).toBe('video');
  });

  it('falls back to extension when MIME is octet-stream', () => {
    expect(AttachmentUtils.classify(fakeFile('code.rs',   'application/octet-stream'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('audio.opus','application/octet-stream'))).toBe('audio');
  });

  it('returns null for unsupported binaries', () => {
    expect(AttachmentUtils.classify(fakeFile('macro.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))).toBeNull();
    expect(AttachmentUtils.classify(fakeFile('archive.zip', 'application/zip'))).toBeNull();
  });

  it('takes a file that nothing speaks for as text, up to the size of one: reading it will say', () => {
    for (const name of ['Dockerfile', 'Makefile', 'LICENSE', 'README', 'yarn.lock', '.eslintrc', '.env.local', 'notes.ipynb', 'run.bat']) {
      expect(AttachmentUtils.classify(fakeFile(name, '')), name).toBe('text');
    }
    // As "some bytes" it says no more than none.
    expect(AttachmentUtils.classify(fakeFile('Dockerfile', 'application/octet-stream'))).toBe('text');
    expect(AttachmentUtils.classify({ ...fakeFile('disk.xyz', ''), size: AttachmentUtils.CAPS.text + 1 })).toBeNull();
    // A Go project's file, which browsers take for a kind of music.
    expect(AttachmentUtils.classify(fakeFile('go.mod', 'audio/mod'))).toBe('text');
  });

  it('returns null for missing file', () => {
    expect(AttachmentUtils.classify(null)).toBeNull();
    expect(AttachmentUtils.classify(undefined)).toBeNull();
  });

  it('is case-insensitive on filename extensions', () => {
    expect(AttachmentUtils.classify(fakeFile('DOC.PDF', ''))).toBe('pdf');
    expect(AttachmentUtils.classify(fakeFile('Script.TS', ''))).toBe('text');
  });
});

describe('AttachmentUtils.maxBytes', () => {
  it('returns per-kind caps', () => {
    expect(AttachmentUtils.maxBytes('image')).toBe(5  * 1024 * 1024);
    expect(AttachmentUtils.maxBytes('pdf')).toBe  (10 * 1024 * 1024);
    expect(AttachmentUtils.maxBytes('text')).toBe (1  * 1024 * 1024);
    expect(AttachmentUtils.maxBytes('audio')).toBe(20 * 1024 * 1024);
    expect(AttachmentUtils.maxBytes('video')).toBe(20 * 1024 * 1024);
  });

  it('defaults to text cap for unknown kinds', () => {
    expect(AttachmentUtils.maxBytes('unknown')).toBe(1 * 1024 * 1024);
    expect(AttachmentUtils.maxBytes(null)).toBe     (1 * 1024 * 1024);
  });
});

describe('AttachmentUtils.requiredCapability', () => {
  it('maps each kind to its model-capability flag', () => {
    expect(AttachmentUtils.requiredCapability('image')).toBe('vision');
    expect(AttachmentUtils.requiredCapability('pdf')).toBe  ('pdf');
    expect(AttachmentUtils.requiredCapability('audio')).toBe('audio');
    expect(AttachmentUtils.requiredCapability('video')).toBe('video');
  });

  it('returns null for text (no capability required)', () => {
    expect(AttachmentUtils.requiredCapability('text')).toBeNull();
  });

  it('returns null for unknown kinds', () => {
    expect(AttachmentUtils.requiredCapability('unknown')).toBeNull();
  });
});

describe('AttachmentUtils constants', () => {
  it('MAX_COUNT is 4', () => {
    expect(AttachmentUtils.MAX_COUNT).toBe(4);
  });

  it('FALLBACK_MODEL is Gemini Flash', () => {
    expect(AttachmentUtils.FALLBACK_MODEL).toBe('gemini-2.5-flash');
  });

  it('CAPS is frozen', () => {
    expect(() => { AttachmentUtils.CAPS.image = 1; }).toThrow();
  });
});

describe('AttachmentUtils.buildUserContent', () => {
  const img = { kind: 'image', name: 'a.png', dataUrl: 'data:image/png;base64,AAA' };
  const pdf = { kind: 'pdf', name: 'd.pdf', dataUrl: 'data:application/pdf;base64,BBB' };
  const vid = { kind: 'video', name: 'v.mp4', dataUrl: 'data:video/mp4;base64,CCC' };
  const txt = { kind: 'text', name: 'notes.md', text: 'hello from file' };

  it('returns the plain text string when there are no attachments', () => {
    expect(AttachmentUtils.buildUserContent('hi', [])).toBe('hi');
    expect(AttachmentUtils.buildUserContent('hi', null)).toBe('hi');
    expect(AttachmentUtils.buildUserContent('hi', undefined)).toBe('hi');
  });

  it('applies the wrap function to plain text', () => {
    const wrap = (t) => '<<' + t + '>>';
    expect(AttachmentUtils.buildUserContent('hi', [], wrap)).toBe('<<hi>>');
  });

  it('inlines a text-file attachment as a fenced block and stays a string', () => {
    const out = AttachmentUtils.buildUserContent('see file', [txt]);
    expect(typeof out).toBe('string');
    expect(out).toContain('Attached file `notes.md`:');
    expect(out).toContain('```\nhello from file\n```');
    expect(out).toContain('see file');
  });

  // The first block inside a README ended it: the rest read as the user's words.
  it('keeps a file with code blocks of its own whole, in a longer mark', () => {
    const text = '# App\n\n```bash\nnpm i\n```\n\nThen run it.';
    const out = AttachmentUtils.buildUserContent('see file', [{ ...txt, text }]);
    expect(out).toContain('````\n' + text + '\n````');
  });

  it('returns a parts array with an image_url part for an image', () => {
    const out = AttachmentUtils.buildUserContent('look', [img]);
    expect(Array.isArray(out)).toBe(true);
    expect(out[0]).toEqual({ type: 'text', text: 'look' });
    expect(out[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } });
  });

  it('omits the text part when there is no prose, only media', () => {
    const out = AttachmentUtils.buildUserContent('', [img]);
    expect(out).toEqual([{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }]);
  });

  it('maps pdf to a document part and video to a media part', () => {
    expect(AttachmentUtils.buildUserContent('', [pdf])).toEqual([
      { type: 'document', document: { url: 'data:application/pdf;base64,BBB', name: 'd.pdf' } },
    ]);
    expect(AttachmentUtils.buildUserContent('', [vid])).toEqual([
      { type: 'media', media: { url: 'data:video/mp4;base64,CCC', name: 'v.mp4' } },
    ]);
  });

  it('merges an inlined text file with prose into the text part alongside media', () => {
    const out = AttachmentUtils.buildUserContent('prose', [txt, img]);
    expect(Array.isArray(out)).toBe(true);
    expect(out[0].type).toBe('text');
    expect(out[0].text).toContain('Attached file `notes.md`:');
    expect(out[0].text).toContain('prose');
    expect(out[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } });
  });

  it('applies wrap to the merged text part when media is present', () => {
    const wrap = (t) => '<<' + t + '>>';
    const out = AttachmentUtils.buildUserContent('p', [img], wrap);
    expect(out[0]).toEqual({ type: 'text', text: '<<p>>' });
  });

  it('infers image kind for a legacy attachment with only a dataUrl', () => {
    const out = AttachmentUtils.buildUserContent('', [{ dataUrl: 'data:image/png;base64,ZZZ' }]);
    expect(out).toEqual([{ type: 'image_url', image_url: { url: 'data:image/png;base64,ZZZ' } }]);
  });
});

/* Files as a phone writes them, made here byte by byte. */
const bytes = (...p) => Uint8Array.from(p.flatMap(x => typeof x === 'string' ? [...x].map(c => c.charCodeAt(0)) : x instanceof Uint8Array ? [...x] : x));
const u16 = (n) => [n >> 8, n & 255];
const u32 = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (mark, body) => bytes([0xff, mark], u16(body.length + 2), body);
// An Exif block: which way up, the camera's name, and a place at 51 degrees.
const PLACE = [...u32(51), ...u32(1), ...u32(30), ...u32(1), ...u32(26), ...u32(1)];
function exif(turn) {
  const ifd0 = 8, name = ifd0 + 2 + 36 + 4, gps = name + 8, lat = gps + 2 + 24 + 4;
  return bytes('MM', [0, 42], u32(ifd0), u16(3),
    u16(0x010f), u16(2), u32(8), u32(name),
    u16(0x0112), u16(3), u32(1), u16(turn), [0, 0],
    u16(0x8825), u16(4), u32(1), u32(gps),
    u32(0), 'Acme 15\0',
    u16(2), u16(1), u16(2), u32(2), 'N\0\0\0', u16(2), u16(5), u32(3), u32(lat), u32(0), PLACE);
}
const DATA = [0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33];
function jpeg(turn) {
  return bytes([0xff, 0xd8], seg(0xe0, bytes('JFIF\0', [1, 2, 0, 0, 1, 0, 1, 0, 0])),
    seg(0xe1, bytes('Exif\0\0', exif(turn))),
    seg(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="51,30.4N"/>')),
    seg(0xe2, bytes('ICC_PROFILE\0', [1, 1], 'the colours')), seg(0xe2, bytes('MPF\0', 'where the others are')),
    seg(0xed, bytes('Photoshop 3.0\0London')), seg(0xfe, bytes('a note')),
    seg(0xdb, bytes([0, 1, 2, 3])), seg(0xc2, bytes([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    seg(0xda, bytes([1, 1, 0, 0, 0, 0])), DATA, seg(0xc4, bytes([0, 9])), seg(0xda, bytes([1, 1, 0, 1, 63, 0])), DATA, [0xff, 0xd9],
    [0xff, 0xd8], seg(0xe1, bytes('Exif\0\0', exif(1))), [0xff, 0xd9]);
}
const read = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = rej; r.readAsArrayBuffer(blob); });
const text = (b) => Array.from(b, c => String.fromCharCode(c)).join('');
const clean = async (b, name, type) => read(await AttachmentUtils.withoutPlace(new File([b], name, { type })));

describe('AttachmentUtils.withoutPlace', () => {
  it('cuts the place, the time and the camera from a JPEG, and leaves the picture', async () => {
    const out = await clean(jpeg(1), 'a.jpg', 'image/jpeg'), t = text(out);
    for (const gone of ['Exif', 'GPS', 'Acme', 'Photoshop', 'a note', 'MPF', text(bytes(PLACE))]) expect(t).not.toContain(gone);
    expect(t).toContain('JFIF');
    expect(t).toContain('ICC_PROFILE\0\u0001\u0001the colours');
    // Both passes of the picture's data, byte for byte, and one end.
    expect(t.split(text(bytes(DATA))).length - 1).toBe(2);
    expect([...out.slice(-2)]).toEqual([0xff, 0xd9]);
    expect(t.split('\u00ff\u00d9').length - 1).toBe(1);
  });

  it('keeps which way up a photo goes, and only that', async () => {
    const out = await clean(jpeg(6), 'a.jpg', 'image/jpeg');
    expect([...out.slice(2, 6)]).toEqual([0xff, 0xe1, 0, 34]);
    expect([...out.slice(6, 38)]).toEqual([...bytes('Exif\0\0MM', [0, 42], u32(8), u16(1), u16(0x0112), u16(3), u32(1), u16(6), [0, 0], u32(0))]);
    expect(text(out)).not.toContain('Acme');
  });

  it('cuts the notes from a PNG and a WebP', async () => {
    const chunk = (type, body) => bytes(u32(body.length), type, body, [1, 2, 3, 4]);
    const png = bytes([0x89], 'PNG\r\n', [0x1a], '\n', chunk('IHDR', bytes([1])), chunk('eXIf', exif(1)), chunk('iTXt', bytes('GPSLatitude')), chunk('IDAT', bytes('picture')), chunk('IEND', bytes()), 'more');
    expect(text(await clean(png, 'a.png', 'image/png'))).toBe(text(bytes([0x89], 'PNG\r\n', [0x1a], '\n', chunk('IHDR', bytes([1])), chunk('IDAT', bytes('picture')), chunk('IEND', bytes()))));
    const le = (n) => [...u32(n)].reverse(), riff = (type, body) => bytes(type, le(body.length), body, body.length & 1 ? [0] : []);
    const parts = [riff('VP8X', bytes([0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), riff('ICCP', bytes('abc')), riff('VP8 ', bytes('picture!')), riff('EXIF', exif(1)), riff('XMP ', bytes('GPS'))];
    const body = bytes(...parts);
    const out = await clean(bytes('RIFF', le(body.length + 4), 'WEBP', body), 'a.webp', 'image/webp');
    expect(text(out)).toBe(text(bytes('RIFF', le(4 + 18 + 12 + 16), 'WEBP', riff('VP8X', bytes([0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0])), riff('ICCP', bytes('abc')), riff('VP8 ', bytes('picture!')))));
  });

  it('writes over the place in a HEIC photo and a video, which stay the same size', async () => {
    const heic = bytes(u32(16), 'ftypheic', [0, 0, 0, 0], 'Everything', 'Exif\0\0', exif(3), 'the picture');
    const out = await clean(heic, 'a.heic', 'image/heic');
    expect(out.length).toBe(heic.length);
    expect(text(out)).not.toContain(text(bytes(PLACE)));
    expect(text(out)).toContain('Acme');
    expect(text(out)).toContain('the picture');
    const box = (type, body) => bytes(u32(body.length + 8), type, body);
    const movie = bytes(box('ftyp', bytes('qt  ')), box('mdat', bytes('+12.3456-123.4567/ is picture data here')), box('moov', bytes('location.ISO6709 +51.5074-000.1278+035.000/ end')));
    const film = text(await clean(movie, 'a.mov', 'video/quicktime'));
    expect(film.length).toBe(movie.length);
    expect(film).toContain('+00.0000-000.0000+000.000/ end');
    expect(film).toContain('+12.3456-123.4567/ is picture data here');
    // A Mac or an iPhone puts it in an MP4 as numbers, in a box of its own.
    const numbers = (at) => bytes(box('ftyp', bytes('mp42')), box('moov', bytes('velocity ', box('loci', bytes([0, 0, 0, 0, 0x55, 0xc4], at)), ' end')));
    expect(text(await clean(numbers(bytes('Home\0\0', PLACE, 'earth\0\0')), 'a.mp4', 'video/mp4'))).toBe(text(numbers(bytes(new Array(6 + PLACE.length + 7).fill(0)))));
  });

  it('gives back what it does not know, or cannot follow, as it was', async () => {
    const same = async (b, name, type) => { const f = new File([b], name, { type }); expect(await AttachmentUtils.withoutPlace(f)).toBe(f); };
    await same(bytes('Exif\0\0', exif(1)), 'notes.txt', 'text/plain');
    await same(bytes('GIF89a...'), 'a.gif', 'image/gif');
    await same(bytes([0xff, 0xd8, 0x00, 0x01, 0x02]), 'broken.jpg', 'image/jpeg');
    await same(bytes(), 'empty.jpg', 'image/jpeg');
    await same(bytes(u32(0), 'mdat', 'x'), 'a.mp4', 'video/mp4');
  });
});

describe('AttachmentUtils.classify, by the ending of the name', () => {
  it('goes by the name when the type says nothing here', () => {
    // Excel's type for a CSV on Windows, Safari's for a script, and map data.
    expect(AttachmentUtils.classify(fakeFile('report.csv', 'application/vnd.ms-excel'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('app.js', 'application/x-javascript'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('map.geojson', 'application/geo+json'))).toBe('text');
    expect(AttachmentUtils.classify(fakeFile('book.xls', 'application/vnd.ms-excel'))).toBeNull();
  });

  it('takes a TypeScript file for text, not for the recording its ending also means', () => {
    expect(AttachmentUtils.classify(fakeFile('index.ts', 'video/mp2t'))).toBe('text');
  });
});

describe('AttachmentUtils.read', () => {
  const opened = (width, height) => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(height);
  };
  // jsdom has no canvas: one that says how large it was drawn, and as what.
  const drawn = (pngSize = 10) => {
    const seen = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (...a) => seen.push(a.slice(1)), fillRect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type) => `data:${type};base64,` + 'A'.repeat(type === 'image/png' ? pngSize : 10));
    return seen;
  };
  afterEach(() => vi.restoreAllMocks());

  it('reads letters as they were written, not only as UTF-8', async () => {
    const file = (b) => new File([b], 'people.csv', { type: 'text/csv' });
    expect(await AttachmentUtils.read(file('M\u00fcller'))).toEqual({ name: 'people.csv', text: 'M\u00fcller' });
    expect((await AttachmentUtils.read(file(new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72])))).text).toBe('M\u00fcller');
    expect((await AttachmentUtils.read(file(new Uint8Array([0xff, 0xfe, 0x4d, 0, 0xfc, 0])))).text).toBe('M\u00fc');
    expect((await AttachmentUtils.read(file(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])))).text).toBe('a');
  });

  it('reads a file with no known ending when it is text, and turns it away when it is not', async () => {
    const plain = (name, body) => new File([body], name);
    expect(await AttachmentUtils.read(plain('Dockerfile', 'FROM node:24\n'))).toEqual({ name: 'Dockerfile', text: 'FROM node:24\n' });
    expect((await AttachmentUtils.read(plain('README', new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72])))).text).toBe('M\u00fcller');
    expect((await AttachmentUtils.read(plain('README', new Uint8Array([0xff, 0xfe, 0x4d, 0, 0xfc, 0])))).text).toBe('M\u00fc');
    const program = plain('a.out', new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0]));
    await expect(AttachmentUtils.read(program)).rejects.toThrow();
    expect(AttachmentUtils.unreadHint(program)).toBe('It is not a text file.');
    expect(AttachmentUtils.unreadHint(plain('notes.txt', ''))).toBe('Try adding it again.');
  });

  it('gives a picture every model reads as it is', async () => {
    opened(4000, 3000);
    const seen = drawn();
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
      const out = await AttachmentUtils.read(new File(['x'], 'a.pic', { type }));
      expect([out.name, out.dataUrl.split(';')[0]]).toEqual(['a.pic', 'data:' + type]);
    }
    expect(seen).toEqual([]);
  });

  it('draws another kind as a PNG, named so', async () => {
    opened(24, 12);
    const seen = drawn();
    const svg = await AttachmentUtils.read(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect([svg.name, svg.dataUrl.split(';')[0]]).toEqual(['logo.png', 'data:image/png']);
    // A drawing has no size of its own: large enough to read.
    expect(seen.pop()).toEqual([0, 0, 2048, 1024]);
    await AttachmentUtils.read(new File(['x'], 'icon.bmp', { type: 'image/bmp' }));
    expect(seen.pop()).toEqual([0, 0, 24, 12]);
  });

  it('draws one too long for a model smaller, and a heavy one as a JPEG', async () => {
    opened(1200, 12000);
    const seen = drawn(8 * 1024 * 1024);
    const out = await AttachmentUtils.read(new File(['x'], 'whole page.png', { type: 'image/png' }));
    expect(seen).toEqual([[0, 0, 800, 8000]]);
    expect([out.name, out.dataUrl.split(';')[0]]).toEqual(['whole page.jpg', 'data:image/jpeg']);
  });

  it('refuses a picture this browser cannot open', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(new Error('EncodingError'));
    const heic = new File(['x'], 'a.heic', { type: 'image/heic' });
    await expect(AttachmentUtils.read(heic)).rejects.toThrow();
    expect(AttachmentUtils.unreadHint(heic)).toBe('Save it as a PNG or JPEG and add that.');
  });
});
