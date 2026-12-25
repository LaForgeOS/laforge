/**
 * AttachmentUtils — pure classification and size-cap rules for prompt
 * panel attachments. Extracted from prompt-panel.js so the rules can be
 * unit-tested in isolation (the full panel boot is too heavy for
 * vitest + jsdom).
 *
 * Five kinds: 'image' | 'audio' | 'video' | 'pdf' | 'text'. Anything
 * else returns null — callers should surface an "unsupported file"
 * error. A small file with no type and no known ending (Dockerfile,
 * LICENSE, yarn.lock) counts as text; `read` turns it away if it isn't.
 *
 * MIME type is the primary signal. A type that says nothing here (none,
 * `application/octet-stream`, or what the computer made of the name: a CSV
 * is Excel's where Excel is installed) falls back to the filename's ending.
 */
const AttachmentUtils = (() => {

  const MAX_COUNT = 4;

  const CAPS = Object.freeze({
    image: 5  * 1024 * 1024, // 5MB
    pdf:   10 * 1024 * 1024, // 10MB
    text:  1  * 1024 * 1024, // 1MB
    audio: 20 * 1024 * 1024, // 20MB (Gemini inline cap)
    video: 20 * 1024 * 1024, // 20MB (Gemini inline cap)
  });

  const FALLBACK_MODEL = 'gemini-2.5-flash';

  const TEXT_MIME_PREFIXES = ['text/'];
  const TEXT_MIME_EXTRAS = [
    'application/json', 'application/xml', 'application/yaml', 'application/x-yaml',
    'application/javascript', 'application/typescript', 'application/sql',
    'application/x-sh', 'application/toml',
    'application/rtf', 'text/rtf',
    'application/graphql', 'application/x-latex', 'application/x-tex',
    'application/x-yaml', 'application/x-toml',
    'application/ld+json', 'application/x-ndjson', 'application/jsonl',
    'application/x-httpd-php',
  ];

  const AUDIO_EXTENSIONS = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|weba)$/i;
  const VIDEO_EXTENSIONS = /\.(mp4|mov|m4v|webm|mkv|mpeg|mpg|avi|3gp|3g2|wmv|flv)$/i;

  const TEXT_EXTENSIONS = new RegExp('\\.(' + [
    'txt', 'md', 'markdown', 'mdx', 'rtf', 'log', 'rst', 'org', 'adoc', 'asciidoc', 'tex', 'bib',
    'csv', 'tsv', 'json', 'ndjson', 'jsonl', 'geojson', 'ya?ml', 'xml', 'diff', 'patch', 'srt', 'vtt',
    'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'dockerignore', 'dockerfile', 'gitignore',
    'tf', 'tfvars', 'hcl', 'cmake', 'bazel', 'bzl', 'gradle', 'sbt',
    'graphql', 'gql', 'proto', 'thrift', 'cypher', 'rq',
    'html?', 'htm', 'css', 'scss', 'sass', 'less',
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'svelte', 'vue', 'astro',
    'py', 'pyi', 'pyw',
    'c', 'h', 'cpp', 'cxx', 'cc', 'hpp', 'hxx', 'cs', 'swift', 'rs', 'go', 'mod', 'sum',
    'java', 'kt', 'kts', 'scala', 'sc', 'groovy', 'dart', 'zig', 'nim', 'nims', 'v',
    'r', 'rmd', 'jl', 'ml', 'mli', 'fs', 'fsx', 'fsi', 'hs', 'lhs',
    'sh', 'bash', 'zsh', 'fish', 'ps1', 'pl', 'lua', 'rb', 'php', 'tcl',
    'm', 'mm',
    'asm', 's', 'sv', 'svh', 'vhdl', 'vhd',
    'sol', 'move', 'cairo',
    'clj', 'cljs', 'cljc', 'edn', 'ex', 'exs', 'erl', 'hrl',
    'sql',
  ].join('|') + ')$', 'i');

  // What its type and name say a file is, or null when they say nothing.
  function _said(file) {
    const type = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();
    if (type.startsWith('image/')) return 'image';
    // go.mod is a Go project's, though browsers take it for music.
    if (type.startsWith('audio/') && !name.endsWith('.mod')) return 'audio';
    // A TypeScript file and a television recording share an ending.
    if (type.startsWith('video/') && !name.endsWith('.ts')) return 'video';
    if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
    if (TEXT_MIME_PREFIXES.some(p => type.startsWith(p))) return 'text';
    if (TEXT_MIME_EXTRAS.includes(type)) return 'text';
    if (AUDIO_EXTENSIONS.test(name)) return 'audio';
    if (VIDEO_EXTENSIONS.test(name)) return 'video';
    if (TEXT_EXTENSIONS.test(name))  return 'text';
    return null;
  }

  function classify(file) {
    if (!file) return null;
    const untold = !file.type || file.type === 'application/octet-stream';
    return _said(file) || (untold && file.size <= CAPS.text ? 'text' : null);
  }

  function maxBytes(kind) {
    return CAPS[kind] != null ? CAPS[kind] : CAPS.text;
  }

  /* Capability each kind requires from the target model. Text has no
     requirement — it's inlined into the prompt as a fenced block. */
  function requiredCapability(kind) {
    if (kind === 'image') return 'vision';
    if (kind === 'pdf')   return 'pdf';
    if (kind === 'audio') return 'audio';
    if (kind === 'video') return 'video';
    return null;
  }

  /**
   * Turn a user turn's typed text + staged attachments into the canonical
   * content payload for nice-ai. Returns a plain STRING when there is no
   * media (pure prose, with any text-file attachments inlined as fenced
   * blocks so even non-vision models can read them), or a PARTS ARRAY
   * ([{type:'text'}, {type:'image_url'|'document'|'media'}]) when images,
   * PDFs, audio, or video are attached.
   *
   * `wrap` lets the caller envelope the user prose (the prompt panel passes
   * its prompt-injection guard). It defaults to identity so callers without
   * an envelope (the agent/ship chat paths) keep their current text behavior
   * and only gain the media parts. Persist the raw text separately — this is
   * the LLM payload, not what goes in ship_log.
   *
   * @param {string} text
   * @param {Array<{kind?:string,name?:string,text?:string,dataUrl?:string}>} attachments
   * @param {function(string):string} [wrap]
   * @returns {string|Array<object>}
   */
  function buildUserContent(text, attachments, wrap) {
    const w = typeof wrap === 'function' ? wrap : (t) => t;
    if (!attachments || attachments.length === 0) return w(text);
    const textPieces = [];
    const mediaParts = [];
    for (const a of attachments) {
      // Legacy attachments (pre-multi-type) had no `kind`; infer from shape.
      const kind = a.kind || (a.dataUrl ? 'image' : (a.text != null ? 'text' : null));
      if (kind === 'text') {
        // The mark is longer than any in the file, or the first would end it.
        const mark = '`'.repeat(1 + (String(a.text).match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length), 2));
        textPieces.push('Attached file `' + a.name + '`:\n' + mark + '\n' + a.text + '\n' + mark);
      } else if (kind === 'pdf') {
        mediaParts.push({ type: 'document', document: { url: a.dataUrl, name: a.name } });
      } else if (kind === 'audio' || kind === 'video') {
        mediaParts.push({ type: 'media', media: { url: a.dataUrl, name: a.name } });
      } else if (kind === 'image') {
        mediaParts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
      }
    }
    // Envelope wraps the user's prose AND any inlined text-file contents,
    // since pasted code/CSV is a known injection vector. Media parts stay as
    // structured payloads.
    const merged = [...textPieces, text].filter(Boolean).join('\n\n');
    const wrapped = merged ? w(merged) : '';
    if (mediaParts.length === 0) return wrapped; // pure text: keep string form
    const parts = [];
    if (wrapped) parts.push({ type: 'text', text: wrapped });
    parts.push(...mediaParts);
    return parts;
  }

  /* ── What a camera wrote in a file ──
     A phone's photo says where it was taken, when and on what, and carries
     small copies of itself. None of that is for a model or the account, so
     it is cut out before a file is read in. The picture is not made again:
     its own bytes stay as they are, with its colours and which way up it
     goes. A kind that can't be cut (HEIC, AVIF, video) has its place
     written over with zeros instead. */
  const _ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
  const _view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  // An Exif block's directory: its entries as [tag, where the entry is].
  function _entries(v, at, le) {
    const n = v.getUint16(at, le);
    return Array.from({ length: n }, (_, i) => at + 2 + i * 12).map(e => [v.getUint16(e, le), e]);
  }
  function _exif(b, tiff) {
    const v = _view(b), le = v.getUint16(tiff) === 0x4949;
    return { v, le, entries: _entries(v, tiff + v.getUint32(tiff + 4, le), le) };
  }
  // Which way up a photo goes, 1 to 8 (1: as it is stored).
  function _orientation(b, tiff) {
    try {
      const { v, le, entries } = _exif(b, tiff);
      const e = entries.find(([tag]) => tag === 0x0112);
      const o = e ? v.getUint16(e[1] + 8, le) : 1;
      return o >= 1 && o <= 8 ? o : 1;
    } catch { return 1; }
  }
  // An Exif block that says only that.
  const _upright = (o) => [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];

  function _cutJpeg(b) {
    const v = _view(b), keep = [];
    let at = 2, turn = 1, picture = false;
    while (at + 4 <= b.length) {
      if (b[at] !== 0xff) return null;
      const mark = b[at + 1];
      if (mark === 0xff) { at++; continue; }
      // The end. A phone adds more pictures after it, each with its own place.
      if (mark === 0xd9) break;
      const end = at + 2 + v.getUint16(at + 2);
      if (end > b.length) return null;
      if (mark === 0xe1 && _ascii(b, at + 4, 6) === 'Exif\0\0' && turn === 1) turn = _orientation(b, at + 10);
      // Kept of what programs add: the JFIF header, the colour profile and
      // Adobe's note on how the colours are stored.
      const added = (mark >= 0xe0 && mark <= 0xef) || mark === 0xfe;
      if (!added || mark === 0xe0 || mark === 0xee || (mark === 0xe2 && _ascii(b, at + 4, 11) === 'ICC_PROFILE')) keep.push(b.subarray(at, end));
      at = end;
      // The picture's data follows its header, up to the next marker.
      if (mark === 0xda) {
        let p = b.indexOf(0xff, at);
        while (p >= 0 && p + 1 < b.length && (b[p + 1] === 0 || b[p + 1] === 0xff || (b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p = b.indexOf(0xff, p + 1);
        if (p < 0 || p + 1 >= b.length) p = b.length;
        keep.push(b.subarray(at, p));
        at = p;
        picture = true;
      }
    }
    if (!picture) return null;
    const exif = turn === 1 ? [] : [Uint8Array.of(0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, ..._upright(turn))];
    return [Uint8Array.of(0xff, 0xd8), ...exif, ...keep, Uint8Array.of(0xff, 0xd9)];
  }

  function _cutPng(b) {
    const v = _view(b), keep = [b.subarray(0, 8)];
    for (let at = 8; at + 12 <= b.length;) {
      const type = _ascii(b, at + 4, 4), end = at + 12 + v.getUint32(at);
      if (end > b.length) return null;
      if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) keep.push(b.subarray(at, end));
      if (type === 'IEND') return keep;
      at = end;
    }
    return null;
  }

  function _cutWebp(b) {
    const v = _view(b), keep = [];
    for (let at = 12; at + 8 <= b.length;) {
      const type = _ascii(b, at, 4), size = v.getUint32(at + 4, true), end = at + 8 + size + (size & 1);
      if (type === 'VP8X') {
        const head = b.slice(at, end);
        head[8] &= ~0x0c; // it says no Exif and no XMP follow
        keep.push(head);
      } else if (type !== 'EXIF' && type !== 'XMP ') keep.push(b.subarray(at, end));
      at = end;
    }
    if (!keep.length) return null;
    const head = b.slice(0, 12);
    _view(head).setUint32(4, 4 + keep.reduce((n, c) => n + c.length, 0), true);
    return [head, ...keep];
  }

  // Zeros over the place in each Exif block found in the file.
  const TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
  function _blankPhotoPlace(b) {
    const out = b.slice();
    let hit = false;
    for (let at = out.indexOf(0x45); at >= 0; at = out.indexOf(0x45, at + 1)) {
      if (_ascii(out, at, 6) !== 'Exif\0\0' || !['II', 'MM'].includes(_ascii(out, at + 6, 2))) continue;
      const tiff = at + 6;
      try {
        const { v, le, entries } = _exif(out, tiff);
        for (const [tag, e] of entries) {
          if (tag !== 0x8825) continue;
          const gps = tiff + v.getUint32(e + 8, le);
          const inside = _entries(v, gps, le);
          for (const [, g] of inside) {
            const size = (TYPE_BYTES[v.getUint16(g + 2, le)] || 1) * v.getUint32(g + 4, le);
            if (size > 4) { const from = tiff + v.getUint32(g + 8, le); out.fill(0, from, from + size); }
          }
          out.fill(0, gps, gps + 2 + inside.length * 12);
          hit = true;
        }
      } catch { /* not an Exif block after all */ }
    }
    return hit ? [out] : null;
  }

  // A video's place is a line of text in its index, +37.3349-122.0090/, or in
  // an MP4 from a Mac or an iPhone numbers, in a box named loci.
  function _blankVideoPlace(b) {
    const v = _view(b);
    for (let at = 0; at + 8 <= b.length;) {
      const type = _ascii(b, at + 4, 4);
      let size = v.getUint32(at);
      if (size === 1 && at + 16 <= b.length) size = Number(v.getBigUint64(at + 8));
      if (size === 0) size = b.length - at;
      if (size < 8) return null;
      if (type === 'moov') {
        const out = b.slice(), index = out.subarray(at, Math.min(at + size, out.length));
        const text = new TextDecoder('latin1').decode(index);
        let hit = false;
        for (const m of text.matchAll(/[+-]\d{2,6}(?:\.\d+)?[+-]\d{3,7}(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(?=\/)/g)) {
          hit = true;
          for (let i = m.index; i < m.index + m[0].length; i++) if (index[i] >= 0x30 && index[i] <= 0x39) index[i] = 0x30;
        }
        for (const { index: i } of text.matchAll(/loci/g)) {
          // Its size comes before its name, its version and language after.
          const from = i + 10, end = i < 4 ? 0 : i - 4 + _view(index).getUint32(i - 4);
          if (end > from && end <= index.length) { index.fill(0, from, end); hit = true; }
        }
        return hit ? [out] : null;
      }
      at += size;
    }
    return null;
  }

  /**
   * The picked file without what its camera wrote in it, as a Blob of the
   * same type. A file with nothing to take out, or of a kind not known
   * here, comes back as it is.
   */
  async function withoutPlace(file) {
    const kind = classify(file);
    if (kind !== 'image' && kind !== 'video') return file;
    try {
      const b = new Uint8Array(await _load(file, 'readAsArrayBuffer'));
      const parts = kind === 'video' ? _blankVideoPlace(b)
        : (b[0] === 0xff && b[1] === 0xd8 ? _cutJpeg(b)
          : _ascii(b, 1, 3) === 'PNG' ? _cutPng(b)
            : _ascii(b, 0, 4) === 'RIFF' && _ascii(b, 8, 4) === 'WEBP' ? _cutWebp(b)
              : null) || _blankPhotoPlace(b);
      return parts ? new Blob(parts, { type: file.type }) : file;
    } catch { return file; }
  }

  function _load(file, how) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r[how](file);
    });
  }

  // A text file's letters: UTF-8, UTF-16 where it starts by saying so, or
  // else what Excel and older Windows programs write.
  function _letters(b) {
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
  }

  /* ── Pictures every model reads ──
     Four kinds, up to 8,000 pixels a side. Another kind this browser can
     draw (SVG, BMP, HEIC in Safari) goes as a PNG, as large as models look at. */
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const SIDE_MAX = 8000;
  const DRAWN_SIDE = 2048;
  const readsAsPicture = (type) => IMAGE_TYPES.includes(String(type || '').toLowerCase());

  /** The file as a picture on the page. Rejects when this browser can't draw it. */
  async function open(file) {
    const img = new Image();
    // Read into the page: the site's policy opens no blob: pictures.
    img.src = await _load(file, 'readAsDataURL');
    await img.decode();
    return img;
  }

  async function _picture(file) {
    const img = await open(file);
    const w = img.naturalWidth || DRAWN_SIDE, h = img.naturalHeight || DRAWN_SIDE, long = Math.max(w, h);
    const ours = readsAsPicture(file.type);
    if (ours && long <= SIDE_MAX) return null;
    // A drawing has no size of its own: a small one is drawn large enough to read.
    let side = ours ? SIDE_MAX : /svg/i.test(file.type) ? DRAWN_SIDE : Math.min(long, DRAWN_SIDE);
    const small = (url) => url.length * 0.75 <= CAPS.image;
    for (;; side /= 2) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w / long * side));
      canvas.height = Math.max(1, Math.round(h / long * side));
      const g = canvas.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (small(png)) return { ending: '.png', dataUrl: png };
      // A photo is far smaller as a JPEG, which has nothing see-through.
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', 0.9);
      if (small(jpeg) || side < 512) return { ending: '.jpg', dataUrl: jpeg };
    }
  }

  /**
   * A picked file as a message holds it: { name, text } or { name, dataUrl }.
   * A photo or video comes without the place it was taken. Rejects when it
   * can't be read, a picture this browser can't draw among them.
   */
  async function read(file) {
    const kind = classify(file);
    if (kind === 'text') {
      const b = new Uint8Array(await _load(file, 'readAsArrayBuffer'));
      // As git tells a program or an archive from text: a zero byte near its start.
      const wide = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff);
      if (!_said(file) && !wide && b.subarray(0, 8000).includes(0)) throw new Error('Not text');
      return { name: file.name, text: _letters(b) };
    }
    const drawn = kind === 'image' ? await _picture(file) : null;
    if (drawn) return { name: String(file.name || 'Picture').replace(/\.[^.]*$/, '') + drawn.ending, dataUrl: drawn.dataUrl };
    const dataUrl = await _load(await withoutPlace(file), 'readAsDataURL');
    // Its pages are counted now, for the price shown before it goes.
    if (kind === 'pdf' && typeof FileTokens !== 'undefined') await FileTokens.whole(dataUrl);
    return { name: file.name, dataUrl };
  }

  /** What to do about a file `read` could not take. */
  const unreadHint = (file) => {
    const kind = _said(file);
    return kind === 'image' ? 'Save it as a PNG or JPEG and add that.' : kind ? 'Try adding it again.' : 'It is not a text file.';
  };

  /** For each of `DRAGS` on a page: files dropped anywhere on it go to `add`,
      and its message box shows it. A picture dragged out of a page (a
      reply's, by a slip of the hand) goes in at the box itself alone. */
  const DRAGS = ['dragover', 'dragleave', 'drop'];
  function onDrag(e, form, add) {
    const types = [...(e.dataTransfer?.types || [])];
    if (!form || !types.includes('Files')) return;
    const takes = e.type !== 'dragleave' && (form.contains(e.target) || !types.includes('text/html'));
    form.classList.toggle('is-drop', takes && e.type === 'dragover');
    if (!takes) return;
    e.preventDefault();
    if (e.type === 'drop') add([...e.dataTransfer.files]);
  }

  return { DRAGS, onDrag, classify, maxBytes, requiredCapability, buildUserContent, withoutPlace, read, open, readsAsPicture, unreadHint, MAX_COUNT, CAPS, FALLBACK_MODEL };
})();

if (typeof window !== 'undefined') window.AttachmentUtils = AttachmentUtils;
