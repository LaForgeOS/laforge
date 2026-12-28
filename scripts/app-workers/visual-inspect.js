// Audit-only. Geometry supplies locations, but a DOM text range alone
// cannot tell whether any readable ink made it into the screenshot.
function inspectAppPixels(root, canvas) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const findings = new Set();
  const note = s => { if (findings.size < 5) findings.add(s); };
  const box = el => Element.prototype.getBoundingClientRect.call(el);
  const at = (el, rect) => el.localName + ' at (' + Math.round(rect.left) + ', ' + Math.round(rect.top) + ')';
  const page = document.documentElement;
  const overflow = page.scrollWidth > page.clientWidth + 3;
  if (overflow)
    note('Horizontal overflow: the page needs ' + page.scrollWidth + 'px. Remove fixed widths and min-widths, wrap rows or scroll wide tables inside a panel.');

  // Look for nearly uniform pixels, not an estimate of a WCAG ratio.
  // Bound total work even for many large superimposed ranges.
  let budget = width * height * 2;
  function flat(left, top, right, bottom, stride) {
    const start = 4 * (top * width + left);
    for (let y = top; y < bottom; y += stride) {
      for (let x = left; x < right; x += stride) {
        if (--budget < 0) return false;
        const i = 4 * (y * width + x);
        if (Math.abs(pixels[i] - pixels[start]) > 12 ||
            Math.abs(pixels[i+1] - pixels[start+1]) > 12 ||
            Math.abs(pixels[i+2] - pixels[start+2]) > 12) return false;
      }
    }
    return true;
  }
  if (flat(0, 0, width, height, 2)) {
    note('Blank screenshot: no distinct content in the viewport. Put visible text and controls near the top and check opacity and contrast.');
    return [...findings];
  }

  const memo = new Map();
  function layout(el) {
    if (!memo.has(el)) memo.set(el, { rect: box(el), css: getComputedStyle(el) });
    return memo.get(el);
  }
  // Check the actual clip chain. A horizontally scrollable table can be
  // wider than the viewport. Its offscreen cells are not lost content.
  function exposed(el, rect, text) {
    let inside = rect.left >= 0 && rect.right <= width && rect.top >= 0 && rect.bottom <= height;
    let offPage = rect.left < -3 || (!overflow && rect.right > width + 3);
    for (let p = text ? el : parentOf.call(el); p; p = parentOf.call(p)) {
      // A Range can force layout even for collapsed details content.
      if (p instanceof HTMLDetailsElement && !p.open && !p.querySelector(':scope > summary')?.contains(el)) return false;
      const { rect: bounds, css } = layout(p);
      if (css.display === 'contents' || css.display === 'inline') continue;
      if (css.clip !== 'auto' || css.clipPath !== 'none' || css.textOverflow === 'ellipsis' ||
          Number(css.webkitLineClamp) > 0) return false;
      if (css.overflowX !== 'visible' || css.overflowY !== 'visible') {
        const x = css.overflowX !== 'visible' && (rect.left < bounds.left - 3 || rect.right > bounds.right + 3);
        const y = css.overflowY !== 'visible' && (rect.top < bounds.top - 3 || rect.bottom > bounds.bottom + 3);
        if (!x && !y) continue;
        if (text && bounds.width <= 2 && bounds.height <= 2) return false; // visually hidden labels
        if (x) offPage = false;
        if ((x && /^(hidden|clip)$/.test(css.overflowX)) || (y && /^(hidden|clip)$/.test(css.overflowY)))
          note('Clipped ' + (text ? 'text in ' : 'control ') + at(el, rect) + '. Let the container grow or wrap content instead of hiding overflow.');
        inside = false;
      }
    }
    if (offPage && !text)
      note('Clipped control ' + at(el, rect) + '. Keep controls inside the viewport. Remove negative margins or offsets.');
    return inside;
  }

  const controls = [];
  for (const el of root.querySelectorAll('button,input,textarea,select')) {
    // A fragmented multicolumn box can span the full width in WebKit.
    if (el.getClientRects().length !== 1) continue;
    const { rect, css } = layout(el);
    if (rect.width < 4 || rect.height < 4 || css.visibility !== 'visible' || !exposed(el, rect, false)) continue;
    for (const other of controls) {
      const r = other.rect;
      const w = Math.min(rect.right, r.right) - Math.max(rect.left, r.left);
      const h = Math.min(rect.bottom, r.bottom) - Math.max(rect.top, r.top);
      if (w > 3 && h > 3 && w * h > .25 * Math.min(rect.width * rect.height, r.width * r.height)) {
        note('Overlapping controls: ' + at(other.el, r) + ' and ' + at(el, rect) + '. Use normal flow, spacing and wrapping.');
        break;
      }
    }
    if (controls.length < 96) controls.push({ el, rect });
  }

  // Native fields can shift nearby text by a few pixels when rasterized.
  // Require a second signal for an empty patch to justify a repair.
  function obscured(el, r, css) {
    const hit = root.getRootNode().elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    if (hit && !el.contains(hit) && !hit.contains(el)) return true;
    const rgb = s => /^rgba?\(/.test(s) && s.match(/[\d.]+/g).map(Number);
    const ink = rgb(css.webkitTextFillColor || css.color);
    if (ink && ink[3] < .2) return true;
    let background;
    for (let p = el; p; p = parentOf.call(p)) {
      const style = layout(p).css;
      if (Number(style.opacity) < .3 || style.filter !== 'none') return true;
      const color = rgb(style.backgroundColor);
      if (!background && color && color[3] !== 0) background = color;
    }
    background ||= rgb(getComputedStyle(document.body).backgroundColor);
    return ink && background && ink.slice(0, 3).every((c, i) => Math.abs(c - background[i]) < 30);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node && findings.size < 5; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!/[\p{L}\p{N}]/u.test(node.data) || el.closest('select,textarea,option,:disabled,[aria-hidden="true" i]')) continue;
    const { css } = layout(el);
    if (css.visibility !== 'visible' || parseFloat(css.fontSize) < 6) continue;
    range.selectNodeContents(node);
    const rows = range.getClientRects();
    if (!rows.length) continue;
    const r = rows[0];
    if (rows.length > 1) exposed(el, rows[rows.length - 1], true);
    if (r.width < 6 || r.height < 6 || !exposed(el, r, true)) continue;
    if (flat(Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right), Math.ceil(r.bottom), 1) && obscured(el, r, css))
      note('Invisible text in ' + at(el, r) + '. The screenshot shows almost no contrast there. Check text color, opacity and covering layers.');
  }
  return [...findings];
}
