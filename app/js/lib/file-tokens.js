/* ═══════════════════════════════════════════════════════════════════
   NICE — FileTokens
   What an attached file takes of a model's window, read from the file
   itself: a PDF's pages, a recording's length, a picture's size. For the
   price shown before a message goes and the ring beside the model menu.
   nice-ai holds credit for the same count (_shared/file-tokens.ts, where
   the numbers are explained): change both together.
═══════════════════════════════════════════════════════════════════ */
const FileTokens = (() => {
  const _pageTokens = (model) => (model.startsWith('claude-') ? 2400 : model === 'gemini-2-5-pro' ? 1200 : 560);
  const SOUND = 32, FILM = 100;
  const PAGES_MAX = 1000, TOKENS_MAX = 1000000;
  const PICTURE_MAX = 4784, PICTURE_EDGE = 2576;

  // The bytes of a data URL, read a part at a time, one letter a byte.
  function _bytesOf(url) {
    const head = /^data:([^;,]*)[^,]*;base64,/i.exec(String(url || '').slice(0, 200));
    if (!head) return null;
    const from64 = head[0].length, length = url.length - from64;
    const size = Math.floor(length * 3 / 4) - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0);
    const at = (from, n) => {
      const skip = from % 3, start = from64 + (from - skip) / 3 * 4;
      return atob(url.slice(start, from64 + Math.ceil((from + n) / 3) * 4)).slice(skip, skip + n);
    };
    return { type: head[1].toLowerCase(), size, at };
  }

  const _be = (s, i, n = 4) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + (s.charCodeAt(i + k) || 0); return v; };
  const _le = (s, i, n = 4) => { let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + (s.charCodeAt(i + k) || 0); return v; };

  /* ── PDF ── */
  const PAGE_OBJECT = /\/Type\s*\/Page(?![A-Za-z])/;
  const PACKED = /\/Type\s*\/ObjStm\b[\s\S]{0,400}?stream\r?\n/g;

  // The numbers of the page objects that stand open: a page saved again keeps its number.
  function _openPages(pdf) {
    const pages = new Set();
    for (const m of pdf.matchAll(new RegExp(PAGE_OBJECT, 'g'))) {
      const obj = pdf.lastIndexOf('obj', m.index);
      const n = /(\d+)\s+\d+\s*$/.exec(pdf.slice(Math.max(0, obj - 24), Math.max(0, obj)));
      if (n) pages.add(Number(n[1]));
    }
    return pages;
  }

  // Adds the page objects packed in the PDF's object streams.
  async function _packedPages(pdf, pages) {
    let room = 40000000;
    for (const m of pdf.matchAll(PACKED)) {
      const from = m.index + m[0].length, to = pdf.indexOf('endstream', from);
      if (to < 0 || room <= 0) break;
      let text = '';
      try {
        // Without the line's end before "endstream": anything after the packed part throws all of it away.
        const packed = Uint8Array.from(pdf.slice(from, to).replace(/(\r\n|\r|\n)$/, ''), c => c.charCodeAt(0));
        const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
        for (let r = await reader.read(); !r.done && room > 0; r = await reader.read()) { room -= r.value.length; text += new TextDecoder('latin1').decode(r.value); }
        reader.cancel().catch(() => {});
      } catch { continue; /* packed another way, or locked */ }
      // It starts with each object's number and where it stands after /First.
      const first = Number((/\/First\s+(\d+)/.exec(pdf.slice(Math.max(0, pdf.lastIndexOf('<<', m.index)), from)) || [])[1] || 0);
      const at = text.slice(0, first).trim().split(/\s+/).map(Number);
      for (let k = 0; k + 1 < at.length; k += 2) {
        if (PAGE_OBJECT.test(text.slice(first + at[k + 1], k + 3 < at.length ? first + at[k + 3] : undefined))) pages.add(at[k]);
      }
    }
  }

  // The pages found, or the number a PDF made for the web gives at its
  // start, or, where they can't be read, its drawings, which are never packed.
  function _pages(pdf, found) {
    const told = Number((/\/Linearized\b[\s\S]{0,300}?\/N\s+(\d+)/.exec(pdf.slice(0, 2048)) || [])[1] || 0);
    return Math.max(found.size, told)
      || (pdf.match(/<<[^<>]{0,300}>>\s*stream\r?\n/g) || []).filter(d => !/\/(Type|Subtype|Length[123]|N|FunctionType|Width)\b/.test(d)).length
      || Math.ceil(pdf.length / 50000);
  }

  /* ── Sound and video ── */
  const MP3_RATES = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];

  // A recording's seconds, from what its file says of itself, or 0.
  function _seconds(f) {
    const h = f.at(0, 64);
    if (h.startsWith('RIFF') && h.slice(8, 12) === 'WAVE') {
      for (let at = 12; at < Math.min(f.size, 4096);) {
        const c = f.at(at, 20);
        if (c.startsWith('fmt ')) return f.size / (_le(c, 16) || Infinity);
        at += 8 + _le(c, 4) + _le(c, 4) % 2;
      }
      return 0;
    }
    if (h.startsWith('FORM') && h.slice(8, 11) === 'AIF') {
      for (let at = 12; at < Math.min(f.size, 65536);) {
        const c = f.at(at, 26);
        if (c.startsWith('COMM')) return _be(c, 10) / (_be(c, 18) * 2 ** ((_be(c, 16, 2) & 0x7fff) - 16414));
        at += 8 + _be(c, 4) + _be(c, 4) % 2;
      }
      return 0;
    }
    if (h.startsWith('fLaC')) {
      const rate = _be(h, 18, 3) >> 4;
      return rate ? ((h.charCodeAt(21) & 15) * 2 ** 32 + _be(h, 22)) / rate : 0;
    }
    if (h.startsWith('OggS')) {
      const first = f.at(0, 200), end = f.at(Math.max(0, f.size - 65536), 65536), last = end.lastIndexOf('OggS');
      const vorbis = first.indexOf('\x01vorbis');
      const rate = vorbis >= 0 ? _le(first, vorbis + 12) : 48000; // Opus always counts at 48,000
      return last < 0 || !rate ? 0 : (_le(end, last + 6) + _le(end, last + 10) * 2 ** 32) / rate;
    }
    if (['ftyp', 'moov', 'mdat', 'wide'].includes(h.slice(4, 8))) {
      for (let at = 0, n = 0; at + 8 < f.size && n < 1000; n++) {
        const b = f.at(at, 16);
        const size = _be(b, 0) === 1 ? _be(b, 8, 8) : _be(b, 0) || f.size - at;
        if (b.slice(4, 8) === 'moov') {
          const moov = f.at(at, Math.min(size, 65536)), i = moov.indexOf('mvhd');
          if (i < 0) return 0;
          const wide = moov.charCodeAt(i + 4) === 1, scale = _be(moov, i + (wide ? 24 : 16));
          const length = wide ? _be(moov, i + 28, 8) : _be(moov, i + 20);
          return scale && length < (wide ? 2 ** 63 : 2 ** 32 - 1) ? length / scale : 0;
        }
        if (size < 8) return 0;
        at += size;
      }
      return 0;
    }
    if (h.startsWith('\x1a\x45\xdf\xa3')) {
      // WebM: the length is in the first part, in milliseconds. A recording made in a browser has none.
      const head = f.at(0, 65536), i = head.indexOf('\x44\x89');
      if (i < 0) return 0;
      const wide = head.charCodeAt(i + 2) === 0x88;
      const v = new DataView(Uint8Array.from(head.slice(i + 3, i + (wide ? 11 : 7)), c => c.charCodeAt(0)).buffer);
      const ms = wide ? v.getFloat64(0) : v.getFloat32(0);
      return ms > 0 && ms < 1e9 ? ms / 1000 : 0;
    }
    // MP3: after the tags, the first frame says how fast it runs, and often how many there are.
    const at = h.startsWith('ID3') ? 10 + (h.charCodeAt(6) << 21 | h.charCodeAt(7) << 14 | h.charCodeAt(8) << 7 | h.charCodeAt(9)) : 0;
    const part = f.at(at, 4096);
    const frame = (i) => part.charCodeAt(i) === 0xff && (part.charCodeAt(i + 1) & 0xe6) === 0xe2;
    for (let i = 0; i < part.length - 4; i++) {
      if (!frame(i)) continue;
      const b1 = part.charCodeAt(i + 1), b2 = part.charCodeAt(i + 2), v1 = (b1 & 0x18) === 0x18;
      const kbps = MP3_RATES[v1 ? 0 : 1][b2 >> 4], hz = [44100, 48000, 32000][b2 >> 2 & 3] / (v1 ? 1 : (b1 & 0x18) === 0x10 ? 2 : 4);
      if (!kbps || !hz || !frame(i + Math.floor((v1 ? 144000 : 72000) * kbps / hz) + (b2 >> 1 & 1))) continue;
      const x = Math.max(part.indexOf('Xing', i), part.indexOf('Info', i));
      if (x > 0 && x < i + 64 && part.charCodeAt(x + 7) & 1) return _be(part, x + 8) * (v1 ? 1152 : 576) / hz;
      return (f.size - at - i) * 8 / (kbps * 1000);
    }
    return 0;
  }

  /* ── Pictures ── */
  function _pictureSize(f) {
    const h = f.at(0, 32);
    if (h.startsWith('\x89PNG')) return [_be(h, 16), _be(h, 20)];
    if (h.startsWith('GIF8')) return [_le(h, 6, 2), _le(h, 8, 2)];
    if (h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP') {
      const kind = h.slice(12, 16);
      if (kind === 'VP8X') return [_le(h, 24, 3) + 1, _le(h, 27, 3) + 1];
      if (kind === 'VP8 ') return [_le(h, 26, 2) & 0x3fff, _le(h, 28, 2) & 0x3fff];
      if (kind === 'VP8L') { const v = _le(h, 21); return [(v & 0x3fff) + 1, (v >>> 14 & 0x3fff) + 1]; }
      return null;
    }
    if (!h.startsWith('\xff\xd8')) return null;
    for (let at = 2, n = 0; at + 10 < f.size && n < 200; n++) {
      const s = f.at(at, 10), mark = s.charCodeAt(1);
      if (s.charCodeAt(0) !== 0xff) return null;
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [_be(s, 7, 2), _be(s, 5, 2)];
      at += 2 + _be(s, 2, 2);
    }
    return null;
  }

  // On Claude: made smaller first where it passes its limits.
  function _pictureTokens([w, h]) {
    const fit = Math.min(1, PICTURE_EDGE / Math.max(w, h));
    return Math.min(PICTURE_MAX, Math.ceil(w * fit / 28) * Math.ceil(h * fit / 28));
  }

  /* ── The count ──
     What was read of a file, { pages }, { sound }, { film } or { size }, by
     a few of its letters: the price is counted again at every key press. */
  const _read = new Map();
  const _key = (url) => url.length + url.slice(0, 40) + url.slice(1000, 1060) + url.slice(-60);

  function _look(url, f) {
    if (f.type.startsWith('image/')) return { size: _pictureSize(f) };
    if (f.type === 'application/pdf') {
      const pdf = f.at(0, f.size);
      const packed = pdf.search(PACKED) >= 0;
      if (packed) whole(url);
      return { pages: _pages(pdf, _openPages(pdf)), rough: packed };
    }
    // One that doesn't say how long it is: at the speed of a plain recording.
    const film = f.type.startsWith('video/');
    return { [film ? 'film' : 'sound']: _seconds(f) || f.size / (film ? 125000 : 8000) };
  }

  /** Counts a PDF's packed pages too, which takes a moment: once it is
      picked, so its price is right from the start. */
  async function whole(url) {
    const f = _bytesOf(url);
    if (!f || f.type !== 'application/pdf') return;
    try {
      const pdf = f.at(0, f.size), pages = _openPages(pdf);
      await _packedPages(pdf, pages);
      _read.set(_key(url), { pages: _pages(pdf, pages) });
    } catch { /* counted roughly */ }
  }

  /** The tokens a file takes on a model, from its data URL, or null where
      it holds nothing to read. */
  function of(url, model) {
    const f = _bytesOf(url);
    if (!f) return null;
    try {
      const key = _key(url);
      if (!_read.has(key)) _read.set(key, _look(url, f));
      const r = _read.get(key), id = String(model || '');
      if ('size' in r) return id.startsWith('claude-') && r.size && r.size[0] && r.size[1] ? _pictureTokens(r.size) : null;
      const n = r.pages ? Math.min(PAGES_MAX, r.pages) * _pageTokens(id) : r.film ? r.film * FILM : r.sound * SOUND;
      return Math.min(TOKENS_MAX, Math.max(1, Math.ceil(n)));
    } catch { return null; }
  }

  return { of, whole };
})();

if (typeof window !== 'undefined') window.FileTokens = FileTokens;
