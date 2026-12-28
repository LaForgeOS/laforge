// Only the audit frame takes screenshots. Serialize the sanitized app,
// never the parent document, interactive preview or user's screen.
// A data image lets the browser paint at the audit viewport size, including
// media queries. The shadow styles and cleanView content have no URLs.
async function captureAppPixels(root) {
  const width = innerWidth, height = innerHeight;
  if (typeof CSSScopeRule === 'undefined' || typeof SVGForeignObjectElement === 'undefined')
    throw new Error('Browser cannot render a scoped screenshot.');

  const body = getComputedStyle(document.body);
  const copy = document.createElement('div');
  copy.setAttribute('data-app-viewport', '');
  // Keep the frame's unitless line-height. A computed pixel value changes
  // the height of labels and other children with a different font size.
  const base = document.createElement('style');
  base.textContent = ':where([data-app-viewport]) {font:15px/1.5 system-ui,sans-serif;color:' + body.color +
    '} [data-app-viewport] {position:relative;isolation:isolate;z-index:0}';
  copy.append(base);

  // Scope selectors like * to the copied shadow tree, away from the SVG.
  // Translate :host only in selectors, on a detached copy of the sheet.
  function translate(rules) {
    for (const rule of rules) {
      if (rule.selectorText && rule.selectorText.includes(':host'))
        rule.selectorText = rule.selectorText.replace(/:host(?![\w-])(\()?/g, (_, paren) => paren ? ':scope:is(' : ':scope');
      if (rule.cssRules) translate(rule.cssRules);
    }
  }
  for (const source of root.getRootNode().querySelectorAll('style')) {
    let sheet = source.sheet;
    if (source.textContent.includes(':host')) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(source.textContent);
      translate(sheet.cssRules);
    }
    const css = Array.from(sheet.cssRules, rule => rule.cssText).join('\n');
    const style = document.createElement('style');
    style.textContent = '@scope ([data-app-viewport]) {\n' + css + '\n}';
    copy.append(style);
  }

  // WebKit otherwise uses different native control sizes in SVG images
  // and loses paragraph and heading styles inside disclosure summaries.
  const clone = root.cloneNode(true);
  const fields = 'input,select,textarea,button,summary :is(h1,h2,h3,h4,h5,h6,p)';
  const originals = root.querySelectorAll(fields);
  const paint = ['width', 'height', 'box-sizing', 'font-size', 'font-weight', 'font-family', 'line-height',
    'color', 'background-color', 'border-color', 'border-width', 'border-style', 'border-radius', 'padding'];
  for (const [i, control] of clone.querySelectorAll(fields).entries()) {
    const computed = getComputedStyle(originals[i]);
    const properties = control.matches('h1,h2,h3,h4,h5,h6,p') ? ['margin', 'letter-spacing', 'line-height'] : paint;
    for (const name of properties) {
      // Don't amplify a long custom font list across thousands of fields.
      const value = computed.getPropertyValue(name);
      if (value.length <= 512) control.style.setProperty(name, value, 'important');
    }
  }
  copy.append(clone);
  const size = ' width="' + width + '" height="' + height + '"';
  // HTML text can contain nonprinting controls that XML cannot decode.
  const xml = new XMLSerializer().serializeToString(copy)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"' + size + '><foreignObject' + size + '>' +
    xml + '</foreignObject></svg>';
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = body.backgroundColor;
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0);
  return canvas;
}
