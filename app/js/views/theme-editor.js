/* ═══════════════════════════════════════════════════════════════════
   La Forge — the Theme Editor (#/theme-editor)
   Where people make themes of their own. Ours can't be changed: a new one
   starts as a copy of La Forge, light or dark, and is the user's from
   there (CustomThemes keeps it). The controls stand beside a small chat,
   voice screen and card in the theme being made. The app around them stays
   as it is until Use is pressed, or Save on the theme in use. With the
   card in the preview, the controls are the card's: its words and bottom
   line, picture, colors, frame, foil, emblem and shape (CustomThemes.CARD).

   Code is the same theme written out, for those who would rather type:
   its styles, a reactor drawn by hand, and its words (ThemeCode reads all
   three). A color changed on one side is changed on the other.

   A reactor can also be described in words: a model draws it (ReactorMaker),
   and it is kept as the theme's own drawing, as if written on the Code side.

   A theme can be saved to a file and added again from it, here or on
   another device, and shared to the library (ThemeLibrary).

   What is changed and not saved yet is kept on this device under the
   theme's id, so a reload or a closed window loses nothing.
═══════════════════════════════════════════════════════════════════ */

const ThemeEditorView = (() => {
  const title = 'Theme Editor';
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;
  const DRAFTS = Utils.KEYS.themeDrafts;
  const TABS = [['chat', 'Chat'], ['voice', 'Voice'], ['card', 'Card']];

  const FILES = [['css', 'Styles'], ['drawing', 'Reactor'], ['words', 'Words']];

  let _side = 'design'; // or 'code'
  let _file = 'css';    // which of the code's files is open
  let _tab = 'chat';   // what the preview shows, for this visit to the app
  let _more = false;   // whether More colors is open
  let _now = null;     // the page on screen: { el, id, t, saved, frame, voices }
  let _state = 'idle'; // what the reactor in the preview does
  let _back = '';      // the button to put the keyboard back on once drawn again

  // The card's, in the same rows as the theme's.
  const CARD_COLORS = CustomThemes.CARD_COLORS;
  let _moreCard = false; // whether the card's More colors is open

  /* ── What isn't saved yet ────────────────────────────────────── */
  function _drafts() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(DRAFTS) || '[]'); } catch { /* none */ }
    return (Array.isArray(raw) ? raw : []).map(CustomThemes.clean).filter(Boolean);
  }
  function _keep(list) {
    try {
      if (list.length) localStorage.setItem(DRAFTS, JSON.stringify(list.slice(-10)));
      else localStorage.removeItem(DRAFTS);
    } catch { /* no room: it lasts as long as the page */ }
  }
  const _drop = (id) => _keep(_drafts().filter(d => d.id !== id));
  const _put = (t) => _keep([..._drafts().filter(d => d.id !== t.id), t]);
  const _names = (but = '') => _drafts().filter(d => d.id !== but).map(d => d.name);
  const _same = (a, b) => ThemeLibrary.same(a, b);
  // Whether anything was picked for it, or only its copy made.
  const _touched = (t) => !_same(t, { id: t.id, name: t.name, base: t.base, colors: {}, fonts: {} }) || !/^My theme( \d+)?$/.test(t.name);

  /* ── Drawing ─────────────────────────────────────────────────── */
  // The cards and the reactors are drawn by Themes, which may not be here yet.
  function render(el, params) {
    if (typeof ThemesView !== 'undefined') return _render(el, params);
    const mine = _now = { el };
    return LazyViews.load('ThemesView').then(() => { if (_now === mine) _render(el, params); });
  }

  function _render(el, params) {
    const id = (params && params.id) || '';
    if (CustomThemes.STARTS.includes(id)) {
      const t = CustomThemes.fresh(id, _names());
      _put(t);
      const kept = _drafts().some(d => d.id === t.id);
      if (!kept) _notSaved();
      location.replace('#/theme-editor' + (kept ? '/' + t.id : ''));
      return;
    }
    const saved = id ? CustomThemes.get(id) : null;
    const t = id ? _drafts().find(d => d.id === id) || saved : null;
    if (id && !t) { location.replace('#/theme-editor'); return; }
    _now = { el, id, t: t && JSON.parse(JSON.stringify(t)), saved, frame: 0 };
    if (t) _drawEditor(); else _drawStart();
    // Signed in or out on this page: other models, and what they cost.
    if (t) ['user', 'enabled_models'].forEach(k => State.onScoped(k, () => { if (_now && _now.t) _paintMaker(); }));
  }

  function _drawStart() {
    const { el } = _now;
    const h1 = document.getElementById('app-page-head-title');
    if (h1) h1.textContent = 'New theme';
    // Begun and never touched: nothing to come back to.
    const drafts = _drafts().filter(d => CustomThemes.get(d.id) || _touched(d));
    _keep(drafts);
    const open = drafts.filter(d => !CustomThemes.get(d.id)).reverse();
    el.innerHTML = `
      <div class="te-new">
        <h2>Start from La Forge</h2>
        <div class="te-starts">
          ${CustomThemes.STARTS.map(id => `<a class="te-start" href="#/theme-editor/${id}" aria-label="Start from La Forge ${id === 'nice' ? 'light' : 'dark'}">${ThemesView.card(Theme.getTheme(id), true)}</a>`).join('')}
        </div>
        <div class="te-or">
          ${open.map(d => `<a class="te-pill" href="#/theme-editor/${_attr(d.id)}">Continue ${_esc(d.name)}</a>`).join('')}
          <button type="button" class="te-pill" id="te-open">Add from a file</button>
        </div>
      </div>`;
    el.querySelector('#te-open').addEventListener('click', _chooseFile);
  }

  const _baseName = (t) => { const b = Theme.getTheme(t.base); return b ? b.name : 'La Forge'; };

  function _drawEditor() {
    const { el, t } = _now;
    const h1 = document.getElementById('app-page-head-title');
    if (h1) h1.innerHTML = `<input class="te-name" aria-label="Theme name" maxlength="${CustomThemes.NAME_MAX}" autocomplete="off" spellcheck="false" enterkeyhint="done" value="${_attr(t.name)}">`;
    const slot = Router.headActions && Router.headActions();
    if (slot) slot.innerHTML = '<div class="te-acts"><button type="button" class="te-pill" id="te-use">Use</button><button type="button" class="te-pill te-go" id="te-save">Save</button></div>';

    const color = ({ key, label }) => `
          <div class="te-row">
            <label class="te-color"><input type="color" data-color="${key}" aria-label="${label}"><span aria-hidden="true">${label}</span></label>
            <input type="text" class="te-hex" data-hex="${key}" aria-label="${label}, as a hex color" maxlength="7" autocomplete="off" autocapitalize="off" spellcheck="false">
          </div>`;
    // The parts of the card: as tiles that show each, or as words.
    const tiles = (key, label, tile) => `<div class="te-frames" role="group" aria-label="${label}">${CustomThemes.CARD[key].map(([k, name]) => `<button type="button" class="te-core" data-pick="${key}" data-is="${k}" aria-label="${name}" title="${name}">${tile(k)}</button>`).join('')}</div>`;
    const seg = (key, label) => `<div class="te-part"><span aria-hidden="true">${label}</span><div class="te-seg" role="group" aria-label="${label}">${CustomThemes.CARD[key].map(([k, name]) => `<button type="button" data-pick="${key}" data-is="${k}">${name}</button>`).join('')}</div></div>`;
    const canSpeak = typeof LocalVoice !== 'undefined' && LocalVoice.supported();
    el.innerHTML = `
      <div class="te-wrap">
        <div class="te-controls">
          <div class="te-tabs te-sides" role="group" aria-label="Edit by">${[['design', 'Design'], ['code', 'Code']].map(([k, label]) => `<button type="button" data-side="${k}" aria-pressed="${k === _side}">${label}</button>`).join('')}</div>
          <div class="te-coding" id="te-coding"></div>
          <div class="te-set" data-for="theme">
          <section>
            <h2>Colors</h2>
            ${CustomThemes.COLORS.filter(c => !c.more).map(color).join('')}
            <div id="te-more"${_more ? '' : ' hidden'}>${CustomThemes.COLORS.filter(c => c.more).map(color).join('')}</div>
            <button type="button" class="te-link" id="te-more-btn" aria-expanded="${_more}" aria-controls="te-more">${_more ? 'Fewer colors' : 'More colors'}</button>
            <p class="te-warn" role="status"></p>
          </section>
          <section>
            <h2>Fonts</h2>
            <button type="button" class="te-pick" data-font="h"><span></span><small>Headings</small></button>
            <button type="button" class="te-pick" data-font="b"><span></span><small>Text</small></button>
          </section>
          <section>
            <h2 id="te-corners">Corners</h2>
            <div class="te-corners"><i aria-hidden="true"></i><input type="range" class="te-range" id="te-radius" min="0" max="${CustomThemes.RADIUS_MAX}" step="1" aria-labelledby="te-corners"><output for="te-radius" aria-hidden="true"></output></div>
          </section>
          <section>
            <h2>Logo</h2>
            <div class="te-frames" role="group" aria-label="Logo">${[['', 'La Forge'], ...CustomThemes.LOGOS].map(([k, name]) => `<button type="button" class="te-core te-logo" data-logo="${k}" aria-label="${name}" title="${name}"><svg aria-hidden="true">${CustomThemes.logoArt(k)}</svg></button>`).join('')}<button type="button" class="te-core te-logo" data-logo="own" aria-label="Your own" title="Your own"><svg aria-hidden="true"></svg></button></div>
            <button type="button" class="te-link" id="te-logo">Choose another</button>
          </section>
          <section>
            <h2>Reactor</h2>
            <div class="te-cores" role="group" aria-label="Reactor"></div>
            <div class="te-maker" id="te-maker"></div>
          </section>
          ${canSpeak ? `<section>
            <h2>Voice</h2>
            <button type="button" class="te-pick" id="te-voice"><span></span><small></small></button>
          </section>` : ''}
          </div>
          <div class="te-set" data-for="card">
          <section>
            <h2 id="te-about-l">Words</h2>
            <textarea class="te-about" id="te-about" aria-labelledby="te-about-l" maxlength="${CustomThemes.DESC_MAX}" placeholder="${_attr(CustomThemes.build({ ...t, desc: '' }).desc)}">${_esc(t.desc || '')}</textarea>
          </section>
          <section>
            <h2 id="te-line-l">Bottom line</h2>
            <input type="text" class="te-line" id="te-line" aria-labelledby="te-line-l" maxlength="${CustomThemes.LINE_MAX}" autocomplete="off" placeholder="Your own message" value="${_attr((t.card && t.card.line) || '')}">
          </section>
          <section>
            <h2>Picture</h2>
            <div class="te-seg" role="group" aria-label="Picture"><button type="button" data-art="reactor">Reactor</button><button type="button" data-art="picture">Your own</button></div>
            <button type="button" class="te-link" id="te-picture">Choose another</button>
          </section>
          <section>
            <h2>Frame finish</h2>
            <div class="te-frames" role="group" aria-label="Frame finish">${CustomThemes.FINISHES.map(([name, a, b], i) => `<button type="button" class="te-core" data-finish="${i}" aria-label="${name}" title="${name}"><span class="tcg te-tex" data-frame="plain" data-two="yes" style="--c-frame:${a};--c-frame2:${b};--c-bg:#101010"></span></button>`).join('')}</div>
          </section>
          <section>
            <h2>Colors</h2>
            ${CARD_COLORS.filter(c => !c.more).map(color).join('')}
            <div id="te-card-more"${_moreCard ? '' : ' hidden'}>${CARD_COLORS.filter(c => c.more).map(color).join('')}</div>
            <div class="te-end"><button type="button" class="te-link" id="te-card-more-btn" aria-expanded="${_moreCard}" aria-controls="te-card-more">${_moreCard ? 'Fewer colors' : 'More colors'}</button>
            <button type="button" class="te-link" id="te-card-colors">Use the theme's colors</button></div>
            <p class="te-warn" id="te-card-warn" role="status"></p>
          </section>
          <section>
            <h2>Pattern</h2>
            ${tiles('pattern', 'Pattern', k => `<span class="tcg te-tex te-own" data-frame="${k}"></span>`)}
          </section>
          <section>
            <h2>Foil</h2>
            ${tiles('foil', 'Foil', k => `<span class="tcg te-sheen te-own" data-foil="${k}"></span>`)}
            <div id="te-foil-how">${seg('foilOn', 'Covers')}${seg('shine', 'Shine')}</div>
          </section>
          <section id="te-scene">
            <h2>Behind the reactor</h2>
            ${tiles('scene', 'Behind the reactor', k => `<span class="tcg te-back te-own" data-scene="${k}"></span>`)}
          </section>
          <section>
            <h2>Emblem</h2>
            ${tiles('emblem', 'Emblem', k => k === 'none' ? '<span class="te-none"></span>' : ThemesView.emblem(CustomThemes.build(t), k).replace(/ role="img" aria-label="[^"]*"/, ' aria-hidden="true"'))}
          </section>
          <section>
            <h2>Shape</h2>
            ${seg('title', 'Name')}${seg('edge', 'Picture')}${seg('stones', 'Gems')}${seg('width', 'Frame')}${seg('corners', 'Corners')}
          </section>
          </div>
          <div>
          <div class="te-share" id="te-share"></div>
          <button type="button" class="te-pill te-file" id="te-file">Save to a file</button>
          <button type="button" class="te-pill te-file" id="te-open">Add from a file</button>
          <div class="te-end">
            <button type="button" class="te-link" id="te-undo">${_now.saved ? 'Undo changes' : 'Start over'}</button>
            ${_now.saved ? '<button type="button" class="te-link" id="te-delete">Delete theme</button>' : ''}
          </div>
          </div>
        </div>
        <div class="te-preview">
          <div class="te-tabs" role="group" aria-label="Preview">${TABS.map(([k, label]) => `<button type="button" data-tab="${k}" aria-pressed="${k === _tab}">${label}</button>`).join('')}</div>
          <style id="te-own-css"></style>
          <div class="te-stage" id="te-stage" role="img"></div>
          <div class="te-tabs te-states" role="group" aria-label="What it is doing">${STATES.map(([k, , label]) => `<button type="button" data-state="${k}" aria-pressed="${k === _state}">${label}</button>`).join('')}</div>
        </div>
      </div>`;
    _drawCores();
    _drawMaker();
    _drawStage();
    _drawCode();
    _paint();
    _getFonts();
    _drawShare();
    ThemesView.tilt(el.querySelector('#te-stage'));
    _bind(h1, slot);
    if (_back) { const id = _back; _back = ''; _focusOn(id); }
  }

  // The keyboard on that button, or on the page once it can't be pressed.
  function _focusOn(id) {
    const b = document.getElementById(id);
    if (b && !b.disabled) b.focus({ preventScroll: true }); else Router.focusPage();
  }

  const _styles = (vars) => ThemesView.styles(vars), _varsOf = (built) => ThemesView.varsOf(_now.t, built);

  // Whose reactor it has, by the theme it is from.
  const _reactor = () => (_now.t.reactor !== CustomThemes.OWN || _now.t.drawing ? _now.t.reactor : '') || (CustomThemes.STARTS.includes(_now.t.base) ? 'nice' : _now.t.base.replace(/^office-dark$/, 'office'));

  function _drawCores() {
    const box = _now.el.querySelector('.te-cores');
    const built = CustomThemes.build(_now.t);
    const dark = built.look === 'nice-dark' || (!CustomThemes.STARTS.includes(built.look) && ThemesView.isDark(built));
    box.innerHTML = CustomThemes.REACTORS.map(id => {
      const worn = id === 'nice' ? built.look : id === 'office' && dark ? 'office-dark' : id;
      const t = Theme.getTheme(id === 'nice' ? id : worn), name = t.name;
      const vars = id === 'nice' ? _varsOf(built) : { ...t.data.colors, ...t.data.fonts };
      return `<button type="button" class="te-core" data-reactor="${id}" aria-label="${_attr(name)}" title="${_attr(name)}"><span class="tcg-art te-art" data-theme="${worn}" data-jv-state="idle" style="${_attr(_styles(vars))}" aria-hidden="true"><span class="tcg-core">${ThemesView.core(t, 'te-' + id)}</span></span></button>`;
    }).join('') + (_now.t.drawing ? '<button type="button" class="te-core te-core-own" data-reactor="own" aria-label="Your own" title="Your own"></button>' : '');
    _drawOwnCore(built);
    ThemesView.fitCores(box);
    _markCore();
  }
  // The one drawn on the Code side, among the others.
  function _drawOwnCore(built) {
    const own = _now.el.querySelector('.te-core-own');
    if (!own) return;
    const t = _now.t.reactor === CustomThemes.OWN ? built : CustomThemes.build({ ..._now.t, reactor: CustomThemes.OWN });
    own.innerHTML = `<span class="tcg-art te-art" data-theme="${built.look}" data-jv-state="idle" style="${_attr(_styles(_varsOf(built)))}" aria-hidden="true"><span class="tcg-core">${ThemesView.core(t, 'te-own')}</span></span>`;
  }
  function _markCore() {
    const on = _reactor();
    _press('[data-reactor]', b => b.dataset.reactor === on);
  }

  /* ── The preview ─────────────────────────────────────────────── */
  function _drawStage() {
    ThemesView.stage(_now.el.querySelector('#te-stage'), _now.t, _tab, _side === 'code' && _file === 'words');
    _act();
  }

  /* What the voice screen has the reactor do, without a microphone: it is
     put in the state picked, and hears a pretend voice in the two that have one. */
  const STATES = [['idle', 'idle', 'Idle'], ['listening', 'listening', 'Listening'], ['thinking', 'streaming', 'Thinking'], ['speaking', 'speaking', 'Speaking']];
  function _act() {
    const now = _now, art = () => _tab === 'voice' && now.el.querySelector('#te-stage .te-art');
    cancelAnimationFrame(now.acting);
    now.el.querySelector('.te-states').hidden = _tab !== 'voice';
    if (!art()) return;
    art().dataset.jvState = STATES.find(([k]) => k === _state)[1];
    if (!/^(listening|speaking)$/.test(_state)) { art().style.removeProperty('--jv-vol'); return; }
    const step = (at) => {
      const el = _now === now && art();
      if (!el) return;
      el.style.setProperty('--jv-vol', CoreReactor.pretend(at / 1000).toFixed(3));
      now.acting = requestAnimationFrame(step);
    };
    if (typeof CoreReactor !== 'undefined') now.acting = requestAnimationFrame(step);
  }

  /* ── A reactor from a description ────────────────────────────── */
  const MODEL = Utils.KEYS.reactorModel;
  const _own = (id) => typeof OwnKeys !== 'undefined' && (OwnKeys.isOwnKey(LLMConfig.resolve(id)) || !!(OwnKeys.blocked && OwnKeys.blocked(id)));
  // What was there before each one drawn here, by theme: [{ reactor, drawing, made }].
  const _befores = {};
  const _isOwn = () => _now.t.reactor === CustomThemes.OWN && !!_now.t.drawing;

  function _models() {
    const all = LLMConfig.available(), fit = all.filter(id => LLMConfig.fitsKind(id));
    return fit.length ? fit : all;
  }
  function _model() {
    let kept = '';
    try { kept = localStorage.getItem(MODEL) || ''; } catch { /* the usual one */ }
    const all = _models();
    return [kept, ReactorMaker.MODEL].find(id => all.includes(id)) || all.find(id => !LLMConfig.cost(id)) || all[0];
  }
  // What one costs, about: '' when La Forge charges nothing for it.
  const _price = (id) => { const n = _own(id) ? 0 : ReactorMaker.estimate(id, _isOwn() ? _now.t.drawing : ''); return n ? TokenConfig.formatDollars(n) : ''; };
  const _rows = () => _models().map(id => ({ id, label: LLMConfig.label(id), note: _price(id) ? `about ${_price(id)}` : _own(id) ? 'Your own key' : 'Free' }));

  function _drawMaker() {
    const box = _now.el.querySelector('#te-maker'), modes = _rows();
    _now.models = modes.map(m => m.id).join();
    box.innerHTML = `
      <textarea class="te-about" id="te-describe" aria-label="Describe a reactor" maxlength="${ReactorMaker.WORDS_MAX}" enterkeyhint="go">${_esc(_now.ask || '')}</textarea>
      ${ModeMenu.html('te-model', { label: 'Drawn by', heading: 'Drawn by', modes, value: _model(), keys: false, compact: true })}
      <div class="te-make"><button type="button" class="te-pill te-go" id="te-make"></button><button type="button" class="te-pill" id="te-new-one">Draw a new one</button><button type="button" class="te-pill" id="te-stop">Stop</button></div>
      <p class="te-made" role="status"></p>
      <button type="button" class="te-link" id="te-before">Go back to the one before</button>`;
    ModeMenu.mount('te-model', (id) => {
      try { localStorage.setItem(MODEL, id); } catch { /* for this visit */ }
      _now.said = '';
      _paintMaker();
    });
  }

  function _paintMaker() {
    const { el, t, job } = _now, $ = (id) => el.querySelector('#' + id);
    if (!$('te-describe')) return;
    const own = _isOwn(), model = _model(), rows = _rows(), ids = rows.map(m => m.id).join();
    if (_now.models !== ids) { _now.models = ids; ModeMenu.update('te-model', { modes: rows, value: model }); }
    const price = _price(model);
    $('te-describe').placeholder = own ? 'What to change: slower, more gold' : 'A blue jellyfish that pulses when it talks';
    $('te-describe').readOnly = !!job;
    $('te-make').textContent = own ? 'Change it' : 'Draw it';
    $('te-make').hidden = !!job;
    $('te-new-one').hidden = !!job || !own;
    $('te-stop').hidden = !job;
    const last = (_befores[t.id] || []).at(-1);
    $('te-before').hidden = !!job || !last || last.made !== t.drawing || !own;
    const says = job ? job.says : _now.said || (price ? `Uses about ${price} of your credit` : '');
    const line = el.querySelector('.te-made');
    if (line.textContent !== says) line.textContent = says;
  }

  async function _make(fresh) {
    const now = _now, field = now.el.querySelector('#te-describe'), words = field.value.trim(), model = _model();
    if (now.job) return;
    if (!words) { field.focus(); return; }
    if (!_own(model) && !ThemeLibrary.signedIn()) { if (typeof AuthModal !== 'undefined') AuthModal.open('Sign in to draw a reactor'); return; }
    const tell = (says) => { now.said = says; if (_now === now) _paintMaker(); };
    if (navigator.onLine === false) { tell(Utils.plainError('Failed to fetch')); return; }
    const from = !fresh && _isOwn() ? now.t.drawing : '';
    const job = now.job = { stop: false, says: 'Drawing…' };
    _paintMaker();
    now.el.querySelector('#te-stop').focus({ preventScroll: true });
    const got = await ReactorMaker.make({
      words, from, colors: CustomThemes.colors(now.t), model, shouldStop: () => job.stop,
      onStep: ({ fixing, shapes }) => {
        const says = `${fixing ? 'Putting it right' : 'Drawing'}…${shapes ? ` ${shapes} ${shapes === 1 ? 'shape' : 'shapes'}` : ''}`;
        if (job.says === says || now.job !== job) return;
        job.says = says;
        if (_now === now) _paintMaker();
      },
    });
    const cost = got.micros ? `${TokenConfig.formatDollars(got.micros)} of your credit` : '';
    // Stopped: said at once, and what it had cost once that is known.
    if (job.stop) { if (cost && now.said === job.said) tell(`Stopped. It used ${cost}.`); return; }
    now.job = null;
    if (_now !== now) return;
    const kept = document.activeElement === now.el.querySelector('#te-stop') || document.activeElement === document.body;
    if (got.drawing) {
      const { t } = now;
      (_befores[t.id] = _befores[t.id] || []).push({ reactor: t.reactor, drawing: t.drawing, made: got.drawing });
      now.ask = field.value = '';
      _putDrawing(CustomThemes.OWN, got.drawing);
      tell(got.downgraded ? 'Not enough credit, so a free model drew it.' : cost ? `Used ${cost}` : '');
    } else {
      const why = got.failed ? 'That drawing did not work out. Try other words or another model.' : Utils.plainError(got.error, 'It could not be drawn. Try again.');
      tell(cost ? `${why} It used ${cost}.` : why);
    }
    if (kept) now.el.querySelector('#te-describe').focus({ preventScroll: true });
  }

  function _stopMaking() {
    const { job } = _now;
    if (!job) return;
    job.stop = true;
    _now.job = null;
    _now.said = job.said = 'Stopped.';
    _paintMaker();
    _now.el.querySelector('#te-describe').focus({ preventScroll: true });
  }

  function _goBack() {
    const was = (_befores[_now.t.id] || []).pop();
    if (!was) return;
    _now.said = '';
    _putDrawing(was.reactor, was.drawing);
    _now.el.querySelector('#te-describe').focus({ preventScroll: true });
  }

  // Another drawing for the theme, or none, seen on the voice screen.
  function _putDrawing(reactor, drawing) {
    const { t } = _now;
    if (reactor) t.reactor = reactor; else delete t.reactor;
    if (drawing) t.drawing = drawing; else delete t.drawing;
    // The first time, it speaks: that is what was asked for.
    if (_tab !== 'voice') { _tab = 'voice'; _state = 'speaking'; }
    _press('[data-tab]', b => b.dataset.tab === _tab);
    _press('[data-state]', b => b.dataset.state === _state);
    _drawStage();
    _drawCores();
    if (_side === 'code' && _file === 'drawing') _drawCode();
    _paint();
    _changed();
  }

  // Puts what the theme is now on the page: the preview, and the controls.
  function _paint() {
    const { el, t, saved, id } = _now;
    const built = CustomThemes.build(t), c = CustomThemes.colors(t);
    const vars = _varsOf(built);
    // The page round the preview looks like the theme too. While it can't be
    // read the page stays as it was, and styles still being typed are for the
    // preview: the page has the ones that were saved.
    if (!CustomThemes.unreadable(t)) Theme.wear({ ...built, css: saved ? (Theme.getTheme(id) || {}).css || '' : '' });
    el.querySelector('#te-own-css').textContent = built.viewCss;
    if (_now.redraw) { _now.redraw = false; _drawStage(); if (_file === 'drawing') _drawOwnCore(built); }
    const app = el.querySelector('.te-app');
    if (app) app.setAttribute('style', _styles(vars));
    if (_tab === 'voice' && app) app.querySelector('.te-art').dataset.theme = built.reactorFrom || built.look;
    if (_tab === 'card') _drawStage();
    // La Forge's reactor is drawn from the theme's own background.
    const own = el.querySelector('.te-core[data-reactor="nice"] .te-art');
    if (own) { own.dataset.theme = built.look; own.setAttribute('style', _styles(vars)); }

    const card = t.card || {};
    Object.assign(c, CustomThemes.cardColors(t));
    el.querySelectorAll('.te-set').forEach(s => { s.hidden = _side === 'code' || (s.dataset.for === 'card') !== (_tab === 'card'); });
    el.querySelector('.te-wrap').dataset.side = _side;
    el.querySelector('#te-coding').hidden = _side !== 'code';
    _press('[data-art]', b => b.dataset.art === (card.picture ? 'picture' : 'reactor'));
    _press('[data-pick]', b => b.dataset.is === (card[b.dataset.pick] || CustomThemes.CARD[b.dataset.pick][0][0]));
    _press('[data-finish]', b => { const [, a, z] = CustomThemes.FINISHES[b.dataset.finish]; return card.frame === a && card.frame2 === z; });
    el.querySelectorAll('.te-own').forEach(x => {
      x.setAttribute('style', `--c-frame:${c.frame};--c-frame2:${c.frame2};--c-bg:${c.inside};--c-art:${c.bg};--c-accent:${c.accent};--c-trim:${c.trim}`);
      if (card.frame2) x.dataset.two = 'yes'; else delete x.dataset.two;
    });
    // A picture covers what is behind the reactor, and no foil has no place or shine.
    el.querySelector('#te-scene').hidden = !!card.picture;
    el.querySelector('#te-foil-how').hidden = card.foil === 'none';
    const wrong = CustomThemes.cardProblem(t), warnCard = el.querySelector('#te-card-warn');
    if (warnCard.textContent !== wrong) warnCard.textContent = wrong;
    el.querySelector('#te-picture').hidden = !card.picture;
    el.querySelector('#te-card-colors').hidden = !CARD_COLORS.some(k => card[k.key]);

    [...CustomThemes.COLORS, ...CARD_COLORS].forEach(({ key }) => {
      const pick = el.querySelector(`[data-color="${key}"]`), hex = el.querySelector(`[data-hex="${key}"]`);
      if (pick.value !== c[key]) pick.value = c[key];
      if (hex !== document.activeElement) hex.value = c[key];
    });
    [['h', '--font-h'], ['b', '--font-b']].forEach(([k, v]) => {
      const name = el.querySelector(`.te-pick[data-font="${k}"] span`), font = built.data.fonts[v];
      name.textContent = Font.name(font) || 'System';
      name.style.setProperty('font-family', font, 'important');
    });
    const range = el.querySelector('#te-radius');
    range.value = parseInt(built.data.radius, 10) || 0;
    range.style.setProperty('--at', range.value / CustomThemes.RADIUS_MAX * 100 + '%');
    // A corner beside it, as round as the theme's are, and how round that is.
    range.setAttribute('aria-valuetext', `${range.value} pixels`);
    range.previousElementSibling.style.borderTopLeftRadius = range.value + 'px';
    range.nextElementSibling.textContent = `${range.value} px`;
    range.setAttribute('aria-valuetext', range.value + ' pixels');
    _markCore();
    _paintMaker();
    // The last of the logos is the user's own: a plus until there is one.
    const pic = /^data:/.test(t.logo || '') ? t.logo : '';
    if (pic) _now.logo = pic;
    _press('[data-logo]', b => b.dataset.logo === (pic ? 'own' : t.logo || ''));
    const ownLogo = _now.logo ? CustomThemes.logoArt(_now.logo) : '<use href="#icon-plus"/>';
    if (_now.ownLogo !== ownLogo) { _now.ownLogo = ownLogo; el.querySelector('[data-logo="own"] svg').innerHTML = ownLogo; }
    el.querySelector('#te-logo').hidden = !pic;
    const voice = el.querySelector('#te-voice');
    if (voice) {
      voice.querySelector('span').textContent = t.voice || `Same as ${_baseName(t)}`;
      voice.querySelector('small').textContent = t.voice ? 'On this device' : '';
    }
    const says = CustomThemes.problem(t);
    const warn = el.querySelector('.te-warn');
    if (warn.textContent !== says) warn.textContent = says;
    _tell(says);

    const changed = !saved || !_same(t, saved), on = Theme.current() === id;
    const save = document.getElementById('te-save'), use = document.getElementById('te-use');
    if (save) { save.disabled = !changed; save.textContent = changed ? 'Save' : 'Saved'; }
    if (_now.shares) _paintShare();
    if (use) { use.disabled = on; use.textContent = on ? 'In use' : 'Use'; }
    el.querySelector('#te-undo').hidden = saved ? !changed : !_touched(t);
  }

  const _press = (sel, on) => _now.el.querySelectorAll(sel).forEach(b => b.setAttribute('aria-pressed', String(on(b))));

  // What is changed, on the device: a moment after the last change, for a
  // color dragged is many of them and a theme can hold a picture.
  function _keepNow(now = _now) {
    if (!now || !now.keeping) return;
    clearTimeout(now.keeping);
    now.keeping = 0;
    if (now.saved && _same(now.t, now.saved)) _drop(now.id); else _put(now.t);
  }
  window.addEventListener('pagehide', () => _keepNow());

  // After a change: kept, and drawn once however fast they come.
  function _changed() {
    const now = _now;
    clearTimeout(now.keeping);
    now.keeping = setTimeout(_keepNow, 250, now);
    if (now.frame) return;
    now.frame = requestAnimationFrame(() => {
      now.frame = 0;
      if (_now === now) _paint();
    });
  }

  /* ── The Code side ───────────────────────────────────────────── */
  const _textOf = () => _file === 'css' ? CustomThemes.styles(_now.t) : _file === 'drawing' ? _now.t.drawing || '' : _now.t.words || _wordsOf();

  // The words as they are, to change from.
  function _wordsOf() {
    const { NOUNS, SAID } = ThemeCode, t = Theme.getTheme(_now.t.base);
    return `/* ${SAID.assistant} */\nassistant: ${(t.persona && t.persona.name) || 'NICE'}\n\n/* ${SAID.greeting} */\ngreeting:\n\n/* One, and many */\n${Object.entries(NOUNS).map(([k, both]) => `${k}: ${both.join(', ')}`).join('\n')}\n`;
  }

  function _drawCode() {
    const box = _now.el.querySelector('#te-coding');
    if (_side !== 'code') { box.innerHTML = ''; return; }
    const undrawn = _file === 'drawing' && _reactor() !== CustomThemes.OWN;
    const label = FILES.find(([k]) => k === _file)[1];
    box.innerHTML = `
      <div class="te-files">
        <div role="group" aria-label="Code">${FILES.map(([k, l]) => `<button type="button" class="te-link" data-file="${k}" aria-pressed="${k === _file}">${l}</button>`).join('')}</div>
        <button type="button" class="te-link" id="te-guide" aria-haspopup="dialog">Guide</button>
      </div>
      ${undrawn ? `<div class="te-undrawn"><p>${_esc(`${_now.t.name} has the reactor from ${Theme.getTheme(_reactor()).name}.`)}</p><button type="button" class="te-pill" id="te-draw">${_now.t.drawing ? 'Use your drawing' : 'Draw your own'}</button></div>`
        : `<div class="te-code"><div class="te-code-in"><pre class="te-ink" aria-hidden="true"></pre><textarea class="te-src" id="te-src" aria-label="${label}" aria-describedby="te-says" wrap="off" maxlength="${ThemeCode.MAX[_file]}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></div></div>`}
      <p class="te-says" id="te-says" role="status"></p>`;
    const src = box.querySelector('#te-src');
    if (src) { src.value = _textOf(); _inkCode(); }
  }

  const _errors = (src) => (_file === 'css' ? ThemeCode.styles(src) : _file === 'drawing' ? ThemeCode.drawing(src) : ThemeCode.words(src)).errors;
  function _inkCode() {
    const src = _now.el.querySelector('#te-src');
    const first = _errors(src.value)[0];
    _now.bad = first ? `Line ${first.line}: ${first.text}` : '';
    _now.el.querySelector('.te-ink').innerHTML = ThemeCode.ink(_file, src.value, first && first.line);
  }
  // Under the code: the first line that isn't understood, or what the theme's own warning is.
  function _tell(problem) {
    const says = _now.el.querySelector('#te-says');
    if (!says) return;
    const text = (_now.el.querySelector('#te-src') && _now.bad) || _now.fontless || problem;
    if (says.textContent !== text) says.textContent = text;
  }

  function _typed(value) {
    const { t } = _now;
    if (_file === 'css') { CustomThemes.setStyles(t, value); clearTimeout(_now.fonts); _now.fonts = setTimeout(_getFonts, 700, _now); }
    else { t[_file] = value; _now.redraw = true; }
    _inkCode();
    _changed();
  }

  // The theme's fonts, for the preview: one typed by name may not exist.
  function _getFonts(now = _now) {
    if (!now || !now.t || !now.t.fonts) return;
    now.fontless = '';
    Object.values(now.t.fonts).forEach(f => Font.load(f).catch(() => {
      if (_now !== now || !Object.values(now.t.fonts).includes(f)) return;
      now.fontless = `${Font.name(f)} could not be found on Google Fonts.`;
      _tell(CustomThemes.problem(now.t));
    }));
  }

  // The reactor is seen on the voice screen, and the words on a new chat.
  function _showFile() {
    const want = _file === 'drawing' ? 'voice' : _tab === 'voice' ? 'chat' : _tab;
    if (_side === 'code' && want !== _tab) { _tab = want; _press('[data-tab]', b => b.dataset.tab === _tab); }
    _drawStage();
    _drawCode();
    if (_side === 'design') _drawCores();
    _paint();
  }

  function _guide() {
    const { VALUES, PARTS, PROPS, MOVES, PACES, WHENS, SHAPES, NOUNS, SAID } = ThemeCode;
    const rows = (list) => `<dl>${list.map(([k, about]) => `<div><dt>${_esc(k)}</dt><dd>${_esc(about)}</dd></div>`).join('')}</dl>`;
    const names = (list) => `<p class="te-guide-list">${list.map(n => `<code>${_esc(n)}</code>`).join(' ')}</p>`;
    const said = {
      css: () => `<h3>The theme's values, in .theme { }</h3>${rows(Object.entries(VALUES).map(([k, v]) => [k, v.about]))}
        <p>Each can be used on a part too, as var(--accent).</p>
        <h3>Parts</h3>${rows(Object.entries(PARTS).map(([k, v]) => ['.' + k, v.about]))}
        <p>Add :hover, :focus or :active for while it is used, and :open for the menu row of the open chat.</p>
        <h3>What a part can have</h3>${names(Object.keys(PROPS))}
        <p>Colors are hex, rgb() or var(). Backgrounds can be gradients.</p>`,
      drawing: () => `<p>A drawing in SVG. Start it with viewBox="0 0 400 400", where 200, 200 is the middle.</p>
        <h3>Movement, as class="turn"</h3>${rows(Object.entries(MOVES))}
        <p>A shape can have more than one: class="breathe voice".</p>
        <h3>Pace, beside a movement</h3>${rows(Object.entries(PACES))}
        <h3>States</h3>${rows(Object.entries(WHENS))}
        <p>Alone, the shape is only there then. In front of a movement, it only moves so then: class="thinking-turn".</p>
        <h3>Shapes</h3>${names(Object.keys(SHAPES).filter(k => k !== 'svg'))}
        <p>Colors are hex, rgb(), var(--accent) and the theme's other colors, or url(#name) for a gradient of yours.</p>`,
      words: () => `<p>One to a line: a name, a colon and the words.</p>${rows([...Object.entries(SAID), ...Object.entries(NOUNS).map(([k, [, many]]) => [k, `${many} in the menu`])])}
        <p>The last two take two words, one and many: Voyage, Voyages.</p>`,
    }[_file]();
    const now = _now, back = document.activeElement, box = document.createElement('dialog');
    box.className = 'font-picker te-guide';
    box.setAttribute('aria-label', 'Guide');
    box.innerHTML = `<header class="font-head"><h2>${FILES.find(([k]) => k === _file)[1]}</h2><button type="button" class="font-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></header><div class="te-guide-in" tabindex="0">${said}</div>`;
    const close = () => {
      if (now.guide !== close) return;
      now.guide = null;
      if (box.open && box.close) box.close();
      box.remove();
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
    now.guide = close;
    box.addEventListener('close', close);
    box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('.font-close')) close(); });
    document.body.appendChild(box);
    if (box.showModal) box.showModal(); else box.setAttribute('open', '');
  }

  /* ── Changing it ─────────────────────────────────────────────── */
  // What the old editor left in a theme gives way to what is picked here.
  function _clearExtra(names) {
    const { t } = _now;
    if (!t.extra) return;
    names.forEach(n => { delete t.extra[n]; });
    if (!Object.keys(t.extra).length) delete t.extra;
  }

  function _setColor(key, value) {
    const h = CustomThemes.hex(value);
    if (CARD_COLORS.some(c => c.key === key)) {
      if (h && h !== _shownColor(key)) _setCard(key, h);
      return;
    }
    if (!h || h === CustomThemes.colors(_now.t)[key]) return;
    _now.t.colors[key] = h;
    _clearExtra(CustomThemes.COLORS.find(c => c.key === key).sets);
    _changed();
  }

  function _shownColor(key) {
    return { ...CustomThemes.colors(_now.t), ...CustomThemes.cardColors(_now.t) }[key];
  }

  // One thing of the card's design, or none of it again.
  function _setCard(key, value) {
    const card = { ...(_now.t.card || {}) };
    if (value) card[key] = value; else delete card[key];
    if (Object.keys(card).length) _now.t.card = card; else delete _now.t.card;
    _changed();
  }

  /* ── Files ───────────────────────────────────────────────────── */
  function _choose(accept, then) {
    const pick = document.createElement('input');
    pick.type = 'file';
    pick.accept = accept;
    pick.addEventListener('change', () => { const f = pick.files && pick.files[0]; if (f) then(f); });
    pick.click();
  }

  // The card's picture: cut to the shape of its window and made small.
  const PIC_W = 640, PIC_H = 512;
  async function _addPicture(file) {
    const now = _now;
    let made = '';
    try {
      const img = await AttachmentUtils.open(file);
      const fit = Math.max(PIC_W / img.naturalWidth, PIC_H / img.naturalHeight), w = img.naturalWidth * fit, h = img.naturalHeight * fit;
      const canvas = document.createElement('canvas');
      canvas.width = PIC_W;
      canvas.height = PIC_H;
      const g = canvas.getContext('2d');
      // A see-through picture shows the theme's background.
      g.fillStyle = CustomThemes.colors(now.t).bg;
      g.fillRect(0, 0, PIC_W, PIC_H);
      g.drawImage(img, (PIC_W - w) / 2, (PIC_H - h) / 2, w, h);
      made = [0.85, 0.7, 0.55, 0.4, 0.25].map(q => () => canvas.toDataURL('image/jpeg', q)).reduce((had, make) => had && had.length <= CustomThemes.PICTURE_MAX ? had : make(), '');
    } catch { /* not a picture this browser can open */ }
    if (_now !== now) return;
    if (!made || made.length > CustomThemes.PICTURE_MAX) { Notify.toast('That picture could not be opened', 'Try a JPG or a PNG.'); return; }
    now.picture = made;
    _setCard('picture', made);
  }

  // A logo: all of it, on nothing, and as large as its room allows.
  async function _addLogo(file) {
    const now = _now;
    let made = '';
    try {
      const img = await AttachmentUtils.open(file), long = Math.max(img.naturalWidth, img.naturalHeight);
      for (const size of [128, 96, 72, 56]) {
        const canvas = document.createElement('canvas'), w = img.naturalWidth / long * size, h = img.naturalHeight / long * size;
        canvas.width = canvas.height = size;
        const g = canvas.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        made = canvas.toDataURL('image/png');
        if (made.length <= CustomThemes.LOGO_MAX) break;
      }
    } catch { /* not a picture this browser can open */ }
    if (_now !== now) return;
    if (!made || made.length > CustomThemes.LOGO_MAX) { Notify.toast('That picture could not be opened', 'Try a JPG or a PNG.'); return; }
    _setLogo(made);
  }
  function _setLogo(logo) {
    if (logo) _now.t.logo = logo; else delete _now.t.logo;
    _now.redraw = true;
    _changed();
  }

  async function _saveFile() {
    const { t } = _now;
    const name = t.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'My theme';
    try { await Utils.saveFile(`${/theme$/i.test(name) ? name : name + ' theme'}.json`, new Blob([CustomThemes.toFile(t)], { type: 'application/json' })); }
    catch { Notify.toast('Could not save the file', 'Try again.'); }
  }
  const _chooseFile = () => _choose('.json,application/json', _addFile);

  async function _addFile(file) {
    const now = _now;
    let t = null;
    // A theme is a fraction of this, so anything bigger isn't one.
    try { if (file.size < 1e6) t = CustomThemes.fromFile(await file.text()); } catch { /* it can't be read */ }
    if (_now !== now) return;
    if (!t) { Notify.toast('No theme in that file', 'Choose one saved from the Theme Editor.'); return; }
    const why = CustomThemes.save(t);
    if (why) { _notSaved(why); return; }
    // It opens here, saved, with Use beside its name.
    Router.navigate('#/theme-editor/' + t.id);
  }

  /* ── The library ─────────────────────────────────────────────── */
  // Where it stands there, asked once the page is up. One added from the
  // library is someone else's until it is changed.
  function _drawShare() {
    const now = _now;
    _paintShare();
    ThemeLibrary.shares().then((rows) => { if (_now !== now) return; now.shares = rows; _paintShare(); }, () => { /* only the button, then */ });
  }
  function _paintShare() {
    const box = _now.el.querySelector('#te-share'), { t, saved } = _now;
    const row = (_now.shares || {})[t.id], changed = !row || !ThemeLibrary.same(t, row.theme);
    const btn = (label) => `<button type="button" class="te-pill te-file" id="te-send">${label}</button>`;
    const out = (label) => `<button type="button" class="te-link" id="te-unsend">${label}</button>`;
    const html = !row ? (t.lib && saved && _same(t, saved) ? `<p>#${t.lib.no} in the library${t.lib.by ? `, by ${_esc(t.lib.by)}` : ''}</p>` : btn('Share to the library'))
      : (row.no ? `<p>#${row.no} in the library</p>` : '')
        + (row.state === 'waiting' ? `<p>${row.no ? 'Your changes are' : 'Shared, and'} waiting to be accepted</p>` : row.state === 'declined' ? `<p>${row.no ? 'Your changes were not accepted' : 'Not accepted'}${row.note ? `: ${_esc(row.note)}` : ''}</p>` : '')
        + (changed ? btn(row.no ? 'Share the changes' : 'Share it again') : '') + out(row.no ? 'Take it out of the library' : row.state === 'waiting' ? 'Take it back' : 'Forget it');
    if (box.dataset.was === html) return;
    const held = box.contains(document.activeElement);
    box.dataset.was = html;
    box.innerHTML = html;
    if (held) box.querySelector('button')?.focus({ preventScroll: true });
  }

  const BY = Utils.KEYS.themeBy;
  // The name last shared under; else the account's, unless that is only
  // the front of its email address, which is no one's to see.
  function _byName() {
    let by = '';
    try { by = localStorage.getItem(BY) || ''; } catch { /* asked again */ }
    const u = State.get('user') || {}, name = String(u.display_name || (u.user_metadata && u.user_metadata.display_name) || '');
    return by || (name && !name.includes('@') && name !== String(u.email || '').split('@')[0] ? name : '');
  }

  function _onSend() {
    const now = _now;
    if (!ThemeLibrary.signedIn()) { if (typeof AuthModal !== 'undefined') AuthModal.open('Sign in to share themes'); return; }
    const wrong = CustomThemes.problem(now.t);
    if (wrong) { Notify.toast('Not shared yet', wrong); return; }
    if (now.saved && !_same(now.t, now.saved) && _asksFirst(_onSend)) return;
    const back = document.activeElement, box = document.createElement('dialog');
    box.className = 'font-picker te-send';
    box.setAttribute('aria-labelledby', 'te-send-h');
    box.innerHTML = `<header class="font-head"><h2 id="te-send-h">Share ${_esc(now.t.name)}</h2><button type="button" class="font-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></header>
      <form class="te-send-in" novalidate>
        <label for="te-by">Your name on its card</label>
        <input type="text" id="te-by" maxlength="${ThemeLibrary.BY_MAX}" autocomplete="nickname" spellcheck="false" enterkeyhint="send" value="${_attr(_byName())}">
        <p>La Forge looks at each theme first. Once accepted, it gets its own number, and anyone can see it, add it and change their copy.</p>
        <p>By sharing it, you agree to the <a href="https://laforgeos.com/terms" target="_blank" rel="noopener noreferrer">Terms</a>.</p>
        <p class="te-send-says" role="status"></p>
        <button type="submit" class="te-pill te-go">Share</button>
      </form>`;
    const close = () => {
      if (now.guide !== close) return;
      now.guide = null;
      if (box.open && box.close) box.close();
      box.remove();
      const to = back && back.isConnected ? back : document.querySelector('#te-share button');
      if (to) to.focus({ preventScroll: true });
    };
    now.guide = close;
    box.addEventListener('close', close);
    box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('.font-close')) close(); });
    const go = box.querySelector('[type="submit"]'), says = box.querySelector('.te-send-says'), field = box.querySelector('#te-by');
    box.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const by = field.value.replace(/\s+/g, ' ').trim();
      if (!by || by.includes('@')) { says.textContent = by ? 'Use a name, not an email address.' : 'Type a name.'; field.focus(); return; }
      if (go.disabled || ((!now.saved || !_same(now.t, now.saved)) && !_save())) return;
      go.disabled = true;
      says.textContent = 'Sharing…';
      try {
        await ThemeLibrary.share(now.id, by);
        try { localStorage.setItem(BY, by); } catch { /* asked again */ }
        const rows = await ThemeLibrary.shares();
        if (_now !== now) return;
        now.shares = rows;
        _paint();
        close();
      } catch (err) { says.textContent = err.message; go.disabled = false; }
    });
    document.body.appendChild(box);
    if (box.showModal) box.showModal(); else box.setAttribute('open', '');
    field.focus();
  }

  async function _onUnsend() {
    const now = _now, row = now.shares[now.id];
    if (row.no && !await Confirm.ask({ title: `Take #${row.no} out of the library?`, message: 'Its number goes with it. People who added it keep their copy.', confirm: 'Take it out', danger: true })) return;
    try {
      await ThemeLibrary.unshare(now.id);
      delete now.t.lib;
      if (now.saved) delete now.saved.lib;
      const rows = await ThemeLibrary.shares();
      if (_now !== now) return;
      now.shares = rows;
      _paint();
    } catch (err) { Notify.toast('Nothing changed', err.message); }
  }

  function _pickFont(k) {
    const now = _now, label = k === 'h' ? 'Heading font' : 'Text font';
    Font.choose({
      title: label, value: now.t.fonts[k] || 'auto', own: { value: 'auto', label: `Same as ${_baseName(now.t)}` },
      onPick: (value) => {
        if (_now !== now) return;
        const font = Font.parse(value);
        if (font) now.t.fonts[k] = font; else delete now.t.fonts[k];
        _changed();
      },
    });
  }

  const _notSaved = (why) => Notify.toast('Not saved', why === 'many' ? 'You have 50 themes, the most there can be. Delete one to make room.' : 'This device has no room left. Clear some space and try again.');
  function _save() {
    const { t, saved } = _now;
    // Changed, it is no longer the one the library has the number for.
    const had = saved && _same(t, saved) && (CustomThemes.get(t.id) || {}).lib;
    if (had) t.lib = had; else delete t.lib;
    const why = CustomThemes.save(t);
    if (why) { _notSaved(why); return false; }
    clearTimeout(_now.keeping);
    _now.keeping = 0;
    _drop(t.id);
    _now.saved = CustomThemes.get(t.id);
    return true;
  }

  /* Saved in another window since it was opened here: asked about first, for
     what was saved there would be gone. A yes goes on with `then`. */
  function _asksFirst(then) {
    const now = _now, kept = now.saved && CustomThemes.get(now.id);
    if (!kept || _same(kept, now.saved) || _same(kept, now.t)) return false;
    Confirm.ask({ title: `Replace ${kept.name}?`, message: 'It was changed in another window. What was saved there will be gone.', confirm: 'Replace', danger: true })
      .then((yes) => { if (yes && _now === now) { now.saved = kept; then(); } });
    return true;
  }

  function _onSave() {
    const { id } = _now, fresh = !_now.saved;
    if (_asksFirst(_onSave) || !_save()) return;
    // The one in use goes on again as it is now, which draws this page again.
    if (Theme.current() === id) { _back = 'te-save'; Theme.set(id); } else if (fresh) { _back = 'te-save'; _drawEditor(); } else { _paint(); _focusOn('te-save'); }
  }

  function _onUse() {
    if ((!_now.saved || !_same(_now.t, _now.saved)) && (_asksFirst(_onUse) || !_save())) return;
    _back = 'te-use';
    CustomThemes.use(_now.id);
  }

  async function _onUndo() {
    const now = _now;
    if (!now.saved && !await Confirm.ask({ title: 'Start over?', message: `Everything you picked for ${now.t.name} goes back to ${_baseName(now.t)}.`, confirm: 'Start over', danger: true })) return;
    if (_now !== now) return;
    clearTimeout(now.keeping);
    now.keeping = 0;
    now.saved = now.saved && (CustomThemes.get(now.id) || now.saved);
    now.t = now.saved ? JSON.parse(JSON.stringify(now.saved)) : { ...CustomThemes.fresh(now.t.base, _names(now.id)), id: now.id };
    if (now.saved) _drop(now.id); else _put(now.t);
    _back = 'te-save'; // the button pressed is gone
    _drawEditor();
  }

  async function _onDelete() {
    const now = _now, on = Theme.current() === now.id;
    // One that was shared leaves the library with it: from here on there
    // would be nowhere to take it out.
    let row = null;
    try { row = (await ThemeLibrary.shares())[now.id]; } catch {
      Notify.toast('Not deleted', 'La Forge could not check whether you shared it. Try again.');
      return;
    }
    // Signed out there is no telling, unless nothing was ever shared from here.
    let maybe = false;
    try { maybe = !ThemeLibrary.signedIn() && !!localStorage.getItem(BY); } catch { /* as if not */ }
    const says = [on && `It is in use: ${_baseName(now.t)} goes on in its place.`, row && (row.no ? 'It leaves the library too, and its number is not used again.' : 'It is no longer shared.'), maybe && 'If you shared it, it stays in the library until you sign in and take it out.', "This can't be undone."].filter(Boolean).join(' ');
    if (!await Confirm.ask({ title: `Delete ${now.saved.name}?`, message: says, confirm: 'Delete', danger: true })) return;
    if (row) {
      try { await ThemeLibrary.unshare(now.id); } catch (err) { Notify.toast('Not deleted', err.message); return; }
    }
    if (!CustomThemes.remove(now.id)) return;
    clearTimeout(now.keeping);
    now.keeping = 0;
    _drop(now.id);
    Router.navigate('#/themes');
  }

  /* ── The voice list ──────────────────────────────────────────────
     The free voices made on this device, as on the voice screen. Each has
     a button that plays a line in it, picked or not. They come with their
     model, fetched when the list is first opened. */
  function _voices() {
    const now = _now;
    if (now.voices) return;
    const back = document.activeElement;
    const box = document.createElement('dialog');
    box.className = 'font-picker te-voices';
    box.setAttribute('aria-label', 'Voice');
    box.innerHTML = `
      <header class="font-head"><h2>Voice</h2><button type="button" class="font-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></header>
      <p class="font-said" role="status"></p>
      <div class="font-list" role="group" aria-label="Voices"></div>`;
    const list = box.querySelector('.font-list'), said = box.querySelector('.font-said');
    // The voice it has when none is picked: its own start's. One that uses
    // credit is not played here.
    const { voice: _picked, ...plain } = now.t;
    const ours = CustomThemes.build(plain).voice || {};
    const play = (value, label) => `<button type="button" class="te-hear" data-hear="${_attr(value)}" aria-pressed="false" aria-label="Play ${_attr(label)}">${Utils.icon('play', 'icon-sm')}<i aria-hidden="true"></i></button>`;
    const row = (value, label, about) => `<div class="te-voice-row">${value || ours.provider === 'phonon' ? play(value, value || ours.label || label) : ''}<button type="button" class="font-row" data-value="${_attr(value)}" aria-pressed="${value === (now.t.voice || '')}"><span class="font-row-name">${_esc(label)}</span>${about ? `<small>${_esc(about)}</small>` : ''}${Utils.icon('check', 'icon-sm')}</button></div>`;
    // One plays at a time; pressed again, it stops.
    const hear = (b) => {
      if (b.getAttribute('aria-pressed') === 'true') { LocalVoice.stop(); return; }
      const name = b.dataset.hear;
      // From the tap itself: Safari plays nothing from a sound started later.
      LocalVoice.unlock();
      // And an iPhone on silent plays it, as it does a song.
      const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* as it was */ } };
      said.textContent = '';
      b.classList.add('is-waiting');
      b.setAttribute('aria-pressed', 'true');
      LocalVoice.speak(`Hi, I'm ${name || ours.label || 'NICE'}. This is how I sound.`, name ? { voice: name, speed: 1 } : ours, {
        onStart: () => b.classList.remove('is-waiting'),
        onEnd: () => { session('auto'); b.classList.remove('is-waiting'); b.setAttribute('aria-pressed', 'false'); },
        onError: () => { said.textContent = 'That voice could not be played. Try again.'; },
      });
      if (b.getAttribute('aria-pressed') === 'true') session('playback');
    };
    const about = (v) => [{ 'en-us': 'American', 'en-gb': 'British' }[String(v.locale || '').toLowerCase()], { female: 'woman', male: 'man' }[String(v.gender || '').toLowerCase()]].filter(Boolean).join(' ');
    const fill = () => { said.textContent = ''; list.innerHTML = row('', `Same as ${_baseName(now.t)}`) + LocalVoice.voices().map(v => row(v.name, v.name, about(v))).join(''); };
    const close = () => {
      if (now.voices !== close) return;
      now.voices = null;
      LocalVoice.stop();
      if (box.open && box.close) box.close();
      box.remove();
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
    now.voices = close;
    box.addEventListener('close', close);
    box.addEventListener('click', (e) => {
      if (e.target === box || e.target.closest('.font-close')) { close(); return; }
      const heard = e.target.closest('.te-hear');
      if (heard) { hear(heard); return; }
      const b = e.target.closest('.font-row');
      if (!b) return;
      if (b.dataset.value) now.t.voice = b.dataset.value; else delete now.t.voice;
      list.querySelectorAll('.font-row').forEach(r => r.setAttribute('aria-pressed', String(r === b)));
      _changed();
    });
    document.body.appendChild(box);
    if (box.showModal) box.showModal(); else box.setAttribute('open', '');
    if (LocalVoice.loaded()) { fill(); return; }
    said.textContent = 'Getting the free voices ready…';
    LocalVoice.load((pct) => { if (now.voices === close) said.textContent = `Getting the free voices ready… ${Math.round(pct)}%`; }).then(
      () => { if (now.voices === close) fill(); },
      () => { said.textContent = 'The voices could not be loaded. Check your connection, then open this again.'; });
  }

  /* ── Events ──────────────────────────────────────────────────── */
  function _bind(h1, slot) {
    const { el } = _now;
    const wrap = el.querySelector('.te-wrap');
    slot?.querySelector('#te-save').addEventListener('click', _onSave);
    slot?.querySelector('#te-use').addEventListener('click', _onUse);

    const name = h1 && h1.querySelector('.te-name');
    name?.addEventListener('input', () => { _now.t.name = name.value; _changed(); });
    name?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !Utils.composing(e)) name.blur(); });
    // Left empty, it has the name it had.
    name?.addEventListener('blur', () => {
      if (!_now || !_now.t) return;
      const said = name.value.trim() || (_now.saved && _now.saved.name) || 'My theme';
      name.value = said;
      if (_now.t.name !== said) { _now.t.name = said; _changed(); }
    });

    wrap.addEventListener('input', (e) => {
      const b = e.target;
      if (b.id === 'te-src') _typed(b.value);
      else if (b.dataset.color) _setColor(b.dataset.color, b.value);
      // While it is typed only a whole color counts: #123 may be the start of #123456.
      else if (b.dataset.hex) { if (/^#?[0-9a-f]{6}$/i.test(b.value.trim())) _setColor(b.dataset.hex, b.value); }
      else if (b.id === 'te-describe') _now.ask = b.value;
      else if (b.id === 'te-about') { const said = b.value.replace(/\s+/g, ' ').trim(); if (said) _now.t.desc = said; else delete _now.t.desc; _changed(); }
      else if (b.id === 'te-line') _setCard('line', b.value.replace(/\s+/g, ' ').trim());
      else if (b.id === 'te-radius') { _now.t.radius = Number(b.value); _clearExtra(['--card-radius', '--btn-radius', '--prompt-radius']); _changed(); }
    });
    wrap.addEventListener('focusout', (e) => {
      const key = e.target.dataset.hex;
      if (!key || !_now || !_now.t) return;
      _setColor(key, e.target.value);
      e.target.value = _shownColor(key);
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.hex) e.target.blur();
      if (e.key === 'Enter' && e.target.id === 'te-describe' && !e.shiftKey && !Utils.composing(e)) { e.preventDefault(); _make(false); }
    });
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.side) {
        if (b.dataset.side === _side) return;
        _side = b.dataset.side;
        _press('button[data-side]', x => x === b);
        _showFile();
      } else if (b.dataset.file) {
        _file = b.dataset.file;
        _showFile();
        wrap.querySelector(`[data-file="${_file}"]`).focus({ preventScroll: true });
      } else if (b.id === 'te-guide') _guide();
      else if (b.id === 'te-draw') {
        if (!_now.t.drawing) _now.t.drawing = ThemeCode.START.drawing;
        _now.t.reactor = CustomThemes.OWN;
        _showFile();
        _changed();
        wrap.querySelector('#te-src').focus({ preventScroll: true });
      } else if (b.dataset.tab) {
        _tab = b.dataset.tab;
        wrap.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        _drawStage();
        _paint();
      } else if (b.dataset.state) {
        _state = b.dataset.state;
        _press('[data-state]', x => x === b);
        _act();
      } else if (b.id === 'te-make') _make(false);
      else if (b.id === 'te-new-one') _make(true);
      // The second click of a double on Draw it lands on Stop, in its place.
      else if (b.id === 'te-stop') { if (!Utils.secondPress(e)) _stopMaking(); }
      else if (b.id === 'te-before') _goBack();
      else if (b.dataset.reactor) {
        _now.t.reactor = b.dataset.reactor;
        if (_tab === 'voice') _drawStage();
        _changed();
      } else if (b.dataset.logo !== undefined) {
        if (b.dataset.logo !== 'own') _setLogo(b.dataset.logo);
        else if (!_now.logo) _choose('image/*', _addLogo);
        else if (_now.t.logo !== _now.logo) _setLogo(_now.logo);
      } else if (b.id === 'te-logo') _choose('image/*', _addLogo);
      else if (b.dataset.art) {
        const has = _now.t.card && _now.t.card.picture;
        if (b.dataset.art === 'reactor') { if (has) { _now.picture = has; _setCard('picture', ''); } }
        else if (!has) { if (_now.picture) _setCard('picture', _now.picture); else _choose('image/*', _addPicture); }
      } else if (b.id === 'te-picture') _choose('image/*', _addPicture);
      else if (b.dataset.pick) _setCard(b.dataset.pick, b.dataset.is === CustomThemes.CARD[b.dataset.pick][0][0] ? '' : b.dataset.is);
      else if (b.dataset.finish) { const [, a, z] = CustomThemes.FINISHES[b.dataset.finish]; _setCard('frame', a); _setCard('frame2', z); }
      else if (b.id === 'te-card-colors') CARD_COLORS.forEach(({ key }) => _setCard(key, ''));
      else if (b.id === 'te-file') _saveFile();
      else if (b.id === 'te-open') _chooseFile();
      else if (b.id === 'te-send') _onSend();
      else if (b.id === 'te-unsend') _onUnsend();
      else if (b.dataset.font) _pickFont(b.dataset.font);
      else if (b.id === 'te-voice') _voices();
      else if (b.id === 'te-undo') _onUndo();
      // It moves into the place of Undo changes, which goes once pressed.
      else if (b.id === 'te-delete') { if (!Utils.secondPress(e)) _onDelete(); }
      else if (b.id === 'te-more-btn' || b.id === 'te-card-more-btn') {
        const open = b.getAttribute('aria-expanded') !== 'true';
        if (b.id === 'te-more-btn') _more = open; else _moreCard = open;
        wrap.querySelector('#' + b.getAttribute('aria-controls')).hidden = !open;
        b.setAttribute('aria-expanded', String(open));
        b.textContent = open ? 'Fewer colors' : 'More colors';
      }
    });
  }

  function destroy() {
    const now = _now;
    _now = null;
    if (!now) return;
    Theme.wear(null);
    // A change made in the last moment is kept too.
    if (now.frame) cancelAnimationFrame(now.frame);
    cancelAnimationFrame(now.acting);
    if (now.job) now.job.stop = true;
    _keepNow(now);
    clearTimeout(now.fonts);
    if (now.voices) { const close = now.voices; close(); }
    if (now.guide) { const close = now.guide; close(); }
  }

  return { title, render, destroy };
})();
