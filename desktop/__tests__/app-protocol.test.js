// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import path from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const { EventEmitter } = require('events');
const { resolveAppRequest, CSP, ORIGIN, cspFor, isAppPage, replacesAppPage, stopWhenPageGoes, fileHeaders, drivenFromOutside, DRIVING_SWITCHES } = require('../app-protocol.js');

const ROOT = path.resolve('/repo');

describe('offline full app frames', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const host = 'nice://sandbox';
  it.each(['app-audit', 'app-frame'])('serves %s only as an isolated child of the main page', name => {
    const url = host + '/public/' + name + '.html?v=4';
    const hit = resolveAppRequest(url, root);
    expect(hit.file).toBe(path.join(root, 'public', name + '.html'));
    expect(hit.mime).toBe('text/html; charset=utf-8');
    expect(hit.isDocument).toBe(true);
    expect(isAppPage(url)).toBe(false);
    const html = readFileSync(hit.file, 'utf8');
    const policy = cspFor(html, hit);
    const rules = policy.split('; ');
    expect(rules).toEqual(expect.arrayContaining([
      "default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
      'worker-src data:', 'sandbox allow-scripts', 'frame-ancestors nice://app',
    ]));
    expect(rules.includes('img-src data:')).toBe(name === 'app-audit');
    const scripts = rules.find(d => d.startsWith('script-src '));
    expect(scripts).toContain("'wasm-unsafe-eval'");
    expect(scripts).not.toMatch(/'unsafe-inline'|'unsafe-eval'|'self'|https?:/);
    // Check the parsed document independently of the policy generator.
    const tags = JSDOM.fragment(html).querySelectorAll('script');
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      expect(tag.hasAttribute('src')).toBe(false);
      const digest = require('crypto').createHash('sha256').update(tag.textContent).digest('base64');
      expect(scripts).toContain("'sha256-" + digest + "'");
    }
    // The same filenames on the privileged host never get the child policy.
    const onMain = resolveAppRequest(url.replace(host, ORIGIN), root);
    expect(cspFor(html, onMain)).toContain("frame-ancestors 'none'");
  });

  it('does not expose other files or the desktop bridge on the sandbox host', () => {
    for (const url of [
      host + '/', host + '/app/', host + '/app/index.html', host + '/app/js/lib/utils.js',
      host + '/public/app-launch.js', host + '/public/code-frame.html',
      host + '/public/app-frame.html/extra', host + '/public/%61pp-audit.html',
      host + '/public/app-frame.html%2f..%2fapp-audit.html',
      'nice://sandbox:443/public/app-audit.html', 'nice://user@sandbox/public/app-frame.html',
      'nice://sandbox.example/public/app-frame.html', 'https://sandbox/public/app-audit.html',
    ]) {
      expect(resolveAppRequest(url, root), url).toBeNull();
      expect(isAppPage(url), url).toBe(false);
    }
    const rules = CSP.split('; ');
    expect(rules.find(d => d.startsWith('frame-src '))).toBe(
      'frame-src https: nice://sandbox/public/app-frame.html nice://sandbox/public/app-audit.html');
    expect(rules).toContain("worker-src 'self' blob:");
    expect(rules).toContain("frame-ancestors 'none'");
  });
});

describe('nice:// maps to the served folders only', () => {
  it('serves app, public and assets files with their types', () => {
    expect(resolveAppRequest(ORIGIN + '/app/index.html', ROOT)).toEqual({ file: path.join(ROOT, 'app/index.html'), mime: 'text/html; charset=utf-8', isDocument: true });
    expect(resolveAppRequest(ORIGIN + '/public/css/theme.css?v=55', ROOT)).toMatchObject({ file: path.join(ROOT, 'public/css/theme.css'), mime: 'text/css; charset=utf-8', isDocument: false });
    expect(resolveAppRequest(ORIGIN + '/assets/nice-mark.svg', ROOT).mime).toBe('image/svg+xml');
    expect(resolveAppRequest(ORIGIN + '/app/', ROOT).file).toBe(path.join(ROOT, 'app/index.html'));
  });

  it('refuses other folders, other hosts and escapes', () => {
    for (const bad of [
      ORIGIN + '/desktop/main.js',
      ORIGIN + '/.env',
      ORIGIN + '/',
      ORIGIN + '/app/../desktop/main.js',
      ORIGIN + '/app/%2e%2e/desktop/main.js',
      ORIGIN + '/app/..%2fdesktop/main.js',
      ORIGIN + '/app/..%5cdesktop/main.js',
      ORIGIN + '/app/..%2fassets/nice-mark.svg',
      ORIGIN + '/public/..%2fapp/index.html',
      ORIGIN + '/assets/x/..%2f..%2fapp/index.html',
      ORIGIN + '/app/x%00.js',
      ORIGIN + '/app/%E0%A4%A',
      'nice://other/app/index.html',
      'file:///repo/app/index.html',
      'not a url',
    ]) {
      expect(resolveAppRequest(bad, ROOT), bad).toBeNull();
    }
  });
});

describe('the Code bridge answers NICE\'s own page only', () => {
  it('accepts the app page, with any query or hash', () => {
    for (const ok of [
      ORIGIN + '/app/',
      ORIGIN + '/app/index.html',
      ORIGIN + '/app/#/space',
      ORIGIN + '/app/index.html?v=3#/crew?ship=1',
    ]) expect(isAppPage(ok), ok).toBe(true);
  });

  it('refuses other pages under /app/, other hosts and schemes', () => {
    for (const bad of [
      ORIGIN + '/app/preview.html',
      ORIGIN + '/app/app/index.html',
      ORIGIN + '/app/js/nice.js',
      ORIGIN + '/app',
      ORIGIN + '/',
      ORIGIN + '/public/index.html',
      ORIGIN + '/app/%69ndex.html',
      'nice://other/app/',
      'nice://x@app/app/',
      'https://nicespaceship.ai/app/',
      'file:///repo/app/index.html',
      'about:blank',
      '',
      null,
    ]) expect(isAppPage(bad), String(bad)).toBe(false);
  });
});

describe('which navigations stop a page\'s commands', () => {
  const nav = (url, extra = {}) => ({ url, isMainFrame: true, isSameDocument: false, ...extra });

  it('a reload or another nice://app/ document in the main frame', () => {
    expect(replacesAppPage(nav(ORIGIN + '/app/'))).toBe(true);
    expect(replacesAppPage(nav(ORIGIN + '/'))).toBe(true);
  });

  it('not links will-navigate cancels, hash changes or frames', () => {
    for (const url of ['https://checkout.stripe.com/c/pay/x', 'https://accounts.google.com/o/oauth2', 'mailto:hello@example.com', 'tel:+15550100', 'https://nicespaceship.ai/']) {
      expect(replacesAppPage(nav(url)), url).toBe(false);
    }
    expect(replacesAppPage(nav(ORIGIN + '/app/#/crew', { isSameDocument: true }))).toBe(false);
    expect(replacesAppPage(nav(ORIGIN + '/app/', { isMainFrame: false }))).toBe(false);
    expect(replacesAppPage(null)).toBe(false);
  });

  const watched = () => {
    const contents = new EventEmitter();
    let stops = 0;
    stopWhenPageGoes(contents, () => { stops++; });
    return { contents, stops: () => stops };
  };

  it('stops them when a reload starts, when the new page commits, and when the renderer dies', () => {
    const { contents, stops } = watched();
    contents.emit('did-start-navigation', nav(ORIGIN + '/app/'));
    expect(stops()).toBe(1);
    // A run the old page asked for between the start and the commit is stopped here.
    contents.emit('did-navigate', {}, ORIGIN + '/app/', 200, 'OK');
    expect(stops()).toBe(2);
    contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    expect(stops()).toBe(3);
  });

  it('keeps them for a link will-navigate cancels and for a hash change', () => {
    const { contents, stops } = watched();
    contents.emit('did-start-navigation', nav('https://checkout.stripe.com/c/pay/x'));
    contents.emit('did-start-navigation', nav(ORIGIN + '/app/#/crew', { isSameDocument: true }));
    contents.emit('did-navigate-in-page', {}, ORIGIN + '/app/#/crew', true);
    expect(stops()).toBe(0);
  });
});

describe('the page policy', () => {
  it('runs only NICE\'s own scripts: nothing inline, no eval, no other origin', () => {
    const script = CSP.split('; ').find(d => d.startsWith('script-src'));
    // WebAssembly may compile (the on-device voice and hearing); JavaScript eval may not.
    expect(script).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toContain("base-uri 'self'");
    expect(CSP).toContain("frame-ancestors 'none'");
  });

  it('allows the same inline script whether the file has Unix or Windows line ends', () => {
    const crypto = require('crypto');
    const unix = '<p>x</p><script>\n  hello();\n  again();\n</script>';
    const windows = unix.replace(/\n/g, '\r\n');
    // What the browser hashes: the script as parsed, every line end a plain \n.
    const parsed = "'sha256-" + crypto.createHash('sha256').update('\n  hello();\n  again();\n', 'utf8').digest('base64') + "'";
    expect(cspFor(unix)).toContain(parsed);
    expect(cspFor(windows)).toContain(parsed);
  });

  it('allows the inline scripts written in the page by hash, and nothing else inline', () => {
    const csp = cspFor('<p>x</p><script>\n  hello();\n</script><script src="a.js"></script>');
    const script = csp.split('; ').find(d => d.startsWith('script-src'));
    expect(script).toMatch(/^script-src 'self' 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/=]+'$/);
    expect(script.replace("'wasm-unsafe-eval'", '')).not.toContain('unsafe');
  });

  it('connects only to NICE\'s own API hosts, and where the on-device models come from', () => {
    const connect = CSP.split('; ').find(d => d.startsWith('connect-src'));
    expect(connect).toContain('https://api.laforgeos.com');
    expect(connect).toContain('https://api.nicespaceship.ai');
    expect(connect).toContain('https://zacllshbgmnwsmliteqx.supabase.co');
    // The models: Hugging Face (its files come from regional *.hf.co hosts)
    // and jsDelivr for ONNX Runtime's WebAssembly. No other wildcard.
    expect(connect).toContain('https://huggingface.co');
    expect(connect).toContain('https://cdn.jsdelivr.net');
    expect(connect.split(' ').filter(h => h.includes('*'))).toEqual(['https://*.hf.co']);
  });
});

describe('served files', () => {
  it('are fetched again on every load, so a reload after an update runs the new code', () => {
    expect(fileHeaders('text/javascript', CSP)).toEqual({ 'content-type': 'text/javascript', 'x-content-type-options': 'nosniff', 'content-security-policy': CSP, 'cache-control': 'no-cache' });
  });
});

describe('drivenFromOutside', () => {
  const started = (...switches) => (s) => switches.includes(s);

  it('says the built app was started to be driven, for each debugging switch', () => {
    expect(DRIVING_SWITCHES).toEqual(expect.arrayContaining(['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid']));
    for (const s of DRIVING_SWITCHES) {
      expect(drivenFromOutside({ packaged: true, testBuild: false, hasSwitch: started(s) })).toBe(true);
    }
  });

  // Chromium starts the program these name as the app's own child process.
  it('says so too for each switch that names a program for the app to start', () => {
    for (const s of ['gpu-launcher', 'browser-subprocess-path', 'renderer-cmd-prefix', 'utility-cmd-prefix', 'ppapi-plugin-launcher', 'zygote-cmd-prefix', 'nacl-loader-cmd-prefix']) {
      expect(DRIVING_SWITCHES).toContain(s);
      expect(drivenFromOutside({ packaged: true, testBuild: false, hasSwitch: started(s) })).toBe(true);
      expect(drivenFromOutside({ packaged: true, testBuild: false, hasSwitch: started('user-data-dir', s) })).toBe(true);
      // The development app and a test build are not held to it.
      expect(drivenFromOutside({ packaged: false, testBuild: false, hasSwitch: started(s) })).toBe(false);
      expect(drivenFromOutside({ packaged: true, testBuild: true, hasSwitch: started(s) })).toBe(false);
    }
  });

  it('lets the built app start as people start it', () => {
    expect(drivenFromOutside({ packaged: true, testBuild: false, hasSwitch: started() })).toBe(false);
    expect(drivenFromOutside({ packaged: true, testBuild: undefined, hasSwitch: started('user-data-dir') })).toBe(false);
  });

  it('leaves the development app and a test build open, for automated tests', () => {
    expect(drivenFromOutside({ packaged: false, testBuild: false, hasSwitch: started('remote-debugging-port') })).toBe(false);
    expect(drivenFromOutside({ packaged: true, testBuild: true, hasSwitch: started('remote-debugging-port', 'inspect') })).toBe(false);
  });
});
