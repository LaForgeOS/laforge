/* ═══════════════════════════════════════════════════════════════════
   NICE — Main Orchestrator
   Initializes all modules, registers routes, manages app lifecycle.
═══════════════════════════════════════════════════════════════════ */

/* ─────────────────────────────────────────────────────────────────
   MODULE: Theme Engine (reused from main site)
───────────────────────────────────────────────────────────────── */
const Theme = (() => {
  // BUILTIN derived from THEMES — no separate list to maintain
  let BUILTIN; // set after THEMES definition

  // Local key constants — Theme loads before Utils, so can't use Utils.KEYS
  const _K_THEME = 'ns-theme';
  const _K_FONT  = 'ns-font';
  const _K_AUTO  = 'ns-theme-auto';
  // Set once this device has started with dark as the default.
  const _K_DARK  = 'ns-theme-dark-default';
  // The theme to go back to when one being tried was never kept.
  const _K_TRIAL = 'nice-theme-trial';
  const DEFAULT  = 'nice-dark';

  // The themes that come in light and dark. While "Match system" is on,
  // either one of a pair follows the device's light or dark setting.
  const PAIRS = { nice: 'nice-dark', office: 'office-dark' };

  // CSS var keys to clear when switching themes
  const VAR_KEYS =['--bg','--bg2','--bg-alt','--surface','--surface2','--border','--border-hi','--accent','--accent2','--text','--fg','--text-muted','--text-dim','--glow','--glow-hi','--panel-bg','--panel-border','--nav-bg','--nav-bg-dk','--nav-text','--nav-text-muted','--nav-text-dim','--nav-border','--nav-surface','--nav-surface2','--font-h','--font-d','--font-b','--font-m','--radius','--scan','--border-width','--hero-grad','--bg-pattern','--on-accent','--color-success','--color-error'];

  // All available themes — directly accessible from HUD dock and GUI editor
  // `no` is the number on a theme's card, its own for good: a new theme takes
  // the next one, and a number is never moved or given out again.
  const THEMES = [
    // La Forge's own theme (NICE is who answers in it): light here, and dark, the default, below.
    // Monochrome: black, white and grays only;
    // color appears only as indicator dots (--dot-* in theme.css). --accent
    // is ink, so CTAs, active nav and selection read black on white.
    { id:'nice', no:1, name:'La Forge', desc:'Plain black on white.', persona:{ name:'NICE' }, chips:['Set up a project for my business','Recommend agents for marketing','What can NICE do for me?'], builtin:true, accent:'#0a0a0a', preview:['#ffffff','#0a0a0a','#a3a3a3'],
      data:{ colors:{ '--bg':'#ffffff','--bg2':'#fafafa','--bg-alt':'#fafafa','--surface':'#ffffff','--surface2':'#f5f5f5','--border':'transparent','--border-hi':'#d4d4d4','--accent':'#0a0a0a','--accent2':'#262626','--text':'#0a0a0a','--fg':'#0a0a0a','--text-muted':'#525252','--text-dim':'#a3a3a3','--glow':'none','--glow-hi':'none','--panel-bg':'rgba(255,255,255,0.92)','--panel-border':'transparent' }, fonts:{ '--font-h':"'Inter', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'10px' },
      // Voice — NICE's own, made on the device (LocalVoice): free to use,
      // with nothing sent to a server. `voice` is one of Phonon's catalog.
      voice:{ provider:'phonon', voice:'Delia', speed:1.0, label:'NICE' },
    },
    // Its dark half. Same persona, same voice, same monochrome rule:
    // surfaces flip to near-black and ink flips to near-white. The Themes
    // page (#/themes) shows both as La Forge, with a sun and a moon.
    { id:'nice-dark', no:2, name:'La Forge', desc:'Plain white on black.', persona:{ name:'NICE' }, chips:['Set up a project for my business','Recommend agents for marketing','What can NICE do for me?'], builtin:false, accent:'#fafafa', preview:['#0a0a0a','#fafafa','#737373'],
      data:{ colors:{ '--bg':'#0a0a0a','--bg2':'#141414','--bg-alt':'#141414','--surface':'#141414','--surface2':'#1f1f1f','--border':'rgba(255,255,255,0.08)','--border-hi':'#404040','--accent':'#fafafa','--accent2':'#e5e5e5','--text':'#fafafa','--fg':'#fafafa','--text-muted':'#a3a3a3','--text-dim':'#737373','--glow':'none','--glow-hi':'none','--panel-bg':'rgba(20,20,20,0.92)','--panel-border':'rgba(255,255,255,0.08)','--nav-bg':'rgba(10,10,10,0.92)' }, fonts:{ '--font-h':"'Inter', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'10px' },
      voice:{ provider:'phonon', voice:'Delia', speed:1.0, label:'NICE' },
    },
    { id:'hal-9000', no:5, name:'HAL-9000', desc:'A calm red eye on black, with HAL in the prompt.', persona:{ name:'HAL', callsign:'Dave' }, chips:['Run a full system diagnostic',"What's our mission status?",'Open the pod bay doors'], builtin:true, accent:'#ef4444', preview:['#000000','#ef4444','#8a8a90'],
      data:{ colors:{ '--bg':'#000000','--bg2':'#0a0a0a','--bg-alt':'#121212','--surface':'#121212','--surface2':'#1a1a1a','--border':'#2a2a2a','--border-hi':'#8a8a90','--accent':'#ef4444','--on-accent':'#000000','--accent2':'#b0b0b6','--text':'#f5f5f5','--text-muted':'#8a8a90','--text-dim':'#555555','--glow':'0 0 12px rgba(239,68,68,0.25)','--panel-bg':'#121212','--panel-border':'#2a2a2a' }, fonts:{ '--font-h':"'Inter', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'4px' },
      copy:{
        placeholders:{
          'Ask NICE\u2026': 'Ask HAL\u2026',
          'Ask NICE...': 'Ask HAL...',
        },
      },
      voice:{ provider:'elevenlabs', voice:'hal', speed:1.0, model:'eleven_flash_v2_5', label:'HAL 9000',
        // `spare` (here and on every provider's voice below) is the free
        // on-device voice that speaks for the theme once credit has run
        // out: the nearest in manner in Phonon's catalog (CoreVoice).
        spare:'Preston',
        // Slower than Majel, eerier consistency. Resolves to
        // ELEVENLABS_HAL_VOICE_ID server-side.
        settings:{ stability:0.9, similarity_boost:0.85, style:0, use_speaker_boost:true } } },
    { id:'grid', no:6, name:'The Grid', desc:'Electric blue lines on a dark grid, with light cycles racing below.', persona:{ name:'End of Line', callsign:'User' }, chips:['Initialize a new program cycle','Locate the user','Show me the Grid'], builtin:true, accent:'#18a0fb', preview:['#02090f','#18a0fb','#0a6bc4'],
      data:{ colors:{ '--bg':'#02090f','--bg2':'#041220','--bg-alt':'#041220','--surface':'rgba(24,120,220,0.05)','--surface2':'rgba(24,120,220,0.09)','--border':'rgba(24,160,251,0.25)','--border-hi':'rgba(24,160,251,0.6)','--accent':'#18a0fb','--on-accent':'#02090f','--accent2':'#0a6bc4','--text':'#c0d8f0','--text-muted':'rgba(24,160,251,0.85)','--glow':'0 0 16px rgba(24,160,251,0.22)','--panel-bg':'rgba(2,9,15,0.95)' }, fonts:{ '--font-h':"'Orbitron', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'2px' },
      voice:{ provider:'elevenlabs', voice:'grid', speed:1.0, model:'eleven_flash_v2_5', label:'End of Line', spare:'Trevor',
        // ElevenLabs Voice Design — Grid system PA (CLU/End of Line vibe).
        // Resolves to ELEVENLABS_GRID_VOICE_ID server-side. Stability tight
        // for PA-uniformity; faint style for synthetic edge.
        settings:{ stability:0.85, similarity_boost:0.85, style:0.1, use_speaker_boost:true } } },
    { id:'matrix', no:7, name:'The Matrix', desc:'Green code rain on black, in a terminal font.', persona:{ name:'Morpheus', callsign:'Neo' }, chips:['Show me the truth',"What do you know that I don't?",'Free my mind'], builtin:true, accent:'#00ff41', preview:['#000800','#00ff41','#00aa2a'],
      data:{ colors:{ '--bg':'#000800','--bg2':'#000c00','--bg-alt':'#000c00','--surface':'rgba(0,255,65,0.04)','--surface2':'rgba(0,255,65,0.08)','--border':'rgba(0,255,65,0.2)','--border-hi':'rgba(0,255,65,0.5)','--accent':'#00ff41','--on-accent':'#000800','--accent2':'#00aa2a','--text':'#00ff41','--text-muted':'rgba(0,255,65,0.54)','--glow':'0 0 12px rgba(0,255,65,0.3)','--panel-bg':'rgba(0,6,0,0.97)' }, fonts:{ '--font-h':"'Fira Code', monospace", '--font-b':"'Fira Code', monospace" }, radius:'0px' },
      voice:{ provider:'elevenlabs', voice:'morpheus', speed:1.0, model:'eleven_flash_v2_5', label:'Morpheus', spare:'Miles',
        // Fishburne-style mentor baritone. Resolves to
        // ELEVENLABS_MORPHEUS_VOICE_ID server-side. Style 0.1 unlocks the
        // prophetic emphasis without tipping into theatrical.
        settings:{ stability:0.75, similarity_boost:0.9, style:0.1, use_speaker_boost:true },
        intro:'Welcome, Neo.' } },
    { id:'lcars', no:8, name:'LCARS', desc:'Rounded console panels in orange and lavender.', persona:{ name:'Computer', callsign:'Captain' }, chips:['Run a level-1 diagnostic','Plot a course to the nearest objective','Locate the captain'], builtin:true, accent:'#ff9966', preview:['#000000','#ff9966','#cc99ff'],
      data:{ colors:{ '--bg':'#000000','--bg2':'#000000','--bg-alt':'#000000','--surface':'rgba(255,153,102,0.06)','--surface2':'rgba(204,153,255,0.06)','--border':'#cc7744','--border-hi':'#ff9966','--accent':'#ff9966','--on-accent':'#000000','--accent2':'#cc99ff','--text':'#ff9966','--text-muted':'#cc99ff','--glow':'none','--panel-bg':'#000000' }, fonts:{ '--font-h':"'Antonio', sans-serif", '--font-b':"'Antonio', sans-serif" }, radius:'24px' },
      voice:{ provider:'elevenlabs', voice:'computer', speed:1.0, model:'eleven_flash_v2_5', label:'Computer', spare:'Hadley',
        // Majel Barrett Roddenberry library voice — defaults locked, so tuning
        // is sent per-request via voice_settings (forwarded by CoreVoice).
        // High stability for the iconic monotone evenness — Computer should
        // sound like a computer.
        settings:{ stability:0.85, similarity_boost:0.85, style:0, use_speaker_boost:true } } },
    { id:'jarvis', no:9, name:'J.A.R.V.I.S.', desc:'A holographic blue HUD around an arc reactor.', persona:{ name:'JARVIS', callsign:'Sir' }, chips:['Status report, please','Bring up the schematics',"What's on the agenda, sir?"], builtin:true, accent:'#00e5ff', preview:['#070d1a','#00e5ff','#18ffff'],
      data:{ colors:{ '--bg':'#070d1a','--bg2':'#0c1829','--bg-alt':'#0c1829','--surface':'rgba(0,229,255,0.04)','--surface2':'rgba(0,229,255,0.08)','--border':'rgba(0,229,255,0.18)','--border-hi':'rgba(0,229,255,0.5)','--accent':'#00e5ff','--on-accent':'#070d1a','--accent2':'#18ffff','--text':'#b2ebf2','--text-muted':'rgba(0,229,255,0.59)','--glow':'0 0 16px rgba(0,229,255,0.2)','--panel-bg':'rgba(7,13,26,0.95)' }, fonts:{ '--font-h':"'Exo 2', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'3px' },
      // Personality bundle. `labels` and `placeholders` feed Theme.rewrite
      // + the in-DOM swap.
      // Keys must be full sentences — short fragments would catch chat
      // content. Per the #99 rule, nav/tab/sidebar labels stay constant.
      copy:{
        labels:{
          // Empty states
          'No agents deployed yet. Browse below.': 'No protocols engaged, sir. Browse below.',
          'No spaceships deployed yet. Browse below.': 'No systems engaged, sir. Browse below.',
          'No agents deployed yet.': 'No protocols engaged, sir.',
          'No spaceships deployed.': 'No systems engaged, sir.',
          'No agents yet.': 'No protocols active, sir.',
          'No missions yet.': 'No directives active, sir.',
          'No missions assigned yet.': 'No directives assigned, sir.',
          'No agents found': 'No protocols match, sir',
          'No results found': 'No results, sir',
          'No results': 'Nothing to report, sir',
          'Deploy a ship to start one.': 'Awaiting ship deployment, sir.',
          'No eligible blueprints': 'Nothing eligible, sir',
          'Try adjusting your filters or search terms.': 'Might I suggest adjusting your filters, sir.',
          'No Blueprints Found': 'Nothing in the archive, sir',
          'Standing by.': 'Standing by, sir.',
          // Toast titles. Values must be UNIQUE — `_reverseMap` uses
          // `Object.fromEntries` which silently collapses duplicate values,
          // corrupting the revert pass when JARVIS deactivates.
          'Installed': 'Protocol installed, sir.',
          'Activated!': 'Protocol engaged, sir.',
          'Published!': 'Protocol filed, sir.',
          'Rated!': 'Rating logged, sir.',
          'Copied to clipboard': 'Logged to clipboard, sir.',
        },
        placeholders:{
          'Ask NICE\u2026': 'Ask J.A.R.V.I.S.\u2026',
          'Ask NICE...': 'Ask J.A.R.V.I.S....',
        },
      },
      // Voice — CoreVoice forwards { provider, voice, speed, voice_settings }
      // to the `nice-tts` edge function. `label` is shown on the mute toggle.
      // `settings` (optional) tunes the voice per-request — needed for library
      // voices whose saved defaults are locked.
      // `intro` is the one-line greeting played on arrival at this theme
      // (CoreVoice.maybePlayThemeIntro). Plays when the theme just changed
      // from something else to this one; silent while dwelling. Cost is
      // ~1 standard token per arrival for Pro users, $0 for free (gated
      // by tier-aware mute). Pattern proven on JARVIS — themes with a
      // distinctive voiced persona opt in by adding `intro` here.
      voice:{ provider:'elevenlabs', voice:'jarvis', speed:1.0, model:'eleven_flash_v2_5', label:'J.A.R.V.I.S.', spare:'Edwin',
        intro:'All systems online, sir. Standing by.' } },
    { id:'cyberpunk', no:10, name:'Cyberpunk', desc:'Neon pink and cyan on a city at night.', persona:{ name:'Delamain', callsign:'V' }, chips:['Where are we going tonight?','Status of the fleet','Brief me on the city'], builtin:true, accent:'#ff2d6f', preview:['#0a0a0f','#ff2d6f','#00fff5'],
      data:{ colors:{ '--bg':'#0a0a0f','--bg2':'#12121a','--bg-alt':'#12121a','--surface':'#1a1a2e','--surface2':'#222240','--border':'#2a2a4a','--border-hi':'#ff2d6f','--accent':'#ff2d6f','--on-accent':'#0a0a0f','--accent2':'#00fff5','--text':'#e0e0ff','--text-muted':'#8a8aae','--glow':'0 0 15px rgba(255,45,111,0.3)','--glow-hi':'0 0 25px rgba(0,255,245,0.4)','--panel-bg':'rgba(10,10,15,0.97)' }, fonts:{ '--font-h':"'Orbitron', sans-serif", '--font-b':"'Fira Code', monospace" }, radius:'2px' },
      // Voice: a calm British butler of a machine, made on the device like
      // NICE's (LocalVoice), so it is free and needs no voice at a provider.
      // Spencer is the most even of the catalog's British men; he is set a
      // little lower (pitch, which also slows him: speed makes that up),
      // with a machine's sheen (fx).
      voice:{ provider:'phonon', voice:'Spencer', speed:1.03, pitch:0.96, fx:'synthetic', label:'Delamain',
        intro:'Welcome to Night City.' } },
    { id:'rx-78-2', no:11, name:'RX-78-2', desc:'Mobile suit blue, red and gold on armored panels.', persona:{ name:'Operator', callsign:'Pilot' }, chips:['Pilot, system status','Mobile suit launch sequence','Initiate combat protocols'], builtin:true, accent:'#2b4e8c', preview:['#12131a','#2b4e8c','#c0392b'],
      data:{ colors:{ '--bg':'#12131a','--bg2':'#191b24','--bg-alt':'#191b24','--surface':'#1e2030','--surface2':'#252838','--border':'#3a3f55','--border-hi':'#2b4e8c','--accent':'#2b4e8c','--on-accent':'#ffffff','--accent2':'#c0392b','--text':'#e0e0e8','--text-muted':'#8e92a5','--glow':'0 0 12px rgba(43,78,140,0.25)','--glow-hi':'0 0 20px rgba(192,57,43,0.3)','--panel-bg':'rgba(18,19,26,0.97)' }, fonts:{ '--font-h':"'Rajdhani', sans-serif", '--font-b':"'Rajdhani', sans-serif" }, radius:'2px' },
      voice:{ provider:'elevenlabs', voice:'operator', speed:1.0, model:'eleven_flash_v2_5', label:'Operator', spare:'Harper',
        // Anime-style female mobile suit operator with Japanese-English accent.
        // Resolves to ELEVENLABS_OPERATOR_VOICE_ID server-side. Style 0.15
        // lets the anime cadence + accent shifts come through.
        settings:{ stability:0.7, similarity_boost:0.85, style:0.15, use_speaker_boost:true } } },
    { id:'16bit', no:12, name:'16-BIT', desc:'Retro pixel art in gold and navy, in a pixel font.', persona:{ name:'Announcer', callsign:'Player One' }, chips:['Insert coin to continue','Player One ready','Show me the high score'], builtin:true, accent:'#e2b714', preview:['#1a1a2e','#e2b714','#2980b9'],
      data:{ colors:{ '--bg':'#1a1a2e','--bg2':'#16213e','--bg-alt':'#16213e','--surface':'#1f2b47','--surface2':'#253352','--border':'#2e4068','--border-hi':'#e2b714','--accent':'#e2b714','--color-error':'#ff8a8a','--on-accent':'#1a1a2e','--accent2':'#2980b9','--text':'#e8e0d0','--text-muted':'#a69d8d','--glow':'0 0 0 1px #e2b714','--glow-hi':'0 0 0 2px #2980b9','--panel-bg':'rgba(22,33,62,0.97)' }, fonts:{ '--font-h':"'Press Start 2P', monospace", '--font-b':"'Press Start 2P', monospace" }, radius:'0px' },
      voice:{ provider:'elevenlabs', voice:'announcer', speed:1.0, model:'eleven_v3', label:'Announcer', spare:'Russell',
        // Classic 1990s arcade-cabinet announcer — Mortal Kombat / Street
        // Fighter / NBA Jam vibe. Resolves to ELEVENLABS_ANNOUNCER_VOICE_ID
        // server-side. Low stability + high style for full arcade drama —
        // this is the persona where character IS the value.
        settings:{ stability:0.55, similarity_boost:0.85, style:0.3, use_speaker_boost:true },
        intro:'Player One — ready!' } },
    { id:'office', no:3, name:'The Office', desc:'A light, warm workspace in plain business words.', persona:{ name:'Dwight', callsign:'Captain' }, chips:['Run a security audit','Schedule the beet inventory','Identify all unauthorized personnel'], builtin:true, accent:'#0F52BA', preview:['#f0f0f2','#0F52BA','#3b7dd8'],
      data:{ colors:{ '--bg':'#e8e8ec','--bg2':'#dcdce0','--bg-alt':'#f0f0f2','--surface':'rgba(0,0,0,0.02)','--surface2':'#f5f5f7','--border':'#d4d4d8','--border-hi':'#0F52BA','--accent':'#0F52BA','--on-accent':'#ffffff','--color-error':'#b91c1c','--color-success':'#166534','--accent2':'#3b7dd8','--text':'#18181b','--text-muted':'#52525b','--text-dim':'#a1a1aa','--glow':'0 0 0 1px rgba(15,82,186,0.08)','--glow-hi':'0 0 12px rgba(15,82,186,0.12)','--panel-bg':'#ffffff','--panel-border':'#d4d4d8','--nav-bg':'#647591','--nav-bg-dk':'#0E4C92','--nav-bg-hover':'#0a3d78','--nav-text':'#ffffff','--nav-text-muted':'#ffffff','--nav-text-dim':'rgba(255,255,255,0.6)','--nav-border':'rgba(255,255,255,0.15)','--nav-surface':'rgba(0,0,0,0.12)','--nav-surface2':'rgba(0,0,0,0.18)' }, fonts:{ '--font-h':"'Inter', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'10px' },
      voice:{ provider:'elevenlabs', voice:'dwight', speed:1.0, model:'eleven_v3', label:'Dwight', spare:'Easton',
        // Dwight K. Schrute — declarative, emphatic, ASSISTANT TO the regional
        // manager. Resolves to ELEVENLABS_DWIGHT_VOICE_ID server-side. Low
        // stability + style 0.2 amplify the stressed-emphasis delivery.
        settings:{ stability:0.55, similarity_boost:0.9, style:0.2, use_speaker_boost:true },
        intro:'Identify yourself.' } },
    { id:'office-dark', no:4, name:'The Office', desc:'The Office after hours: dark surfaces, soft indigo.', persona:{ name:'Dwight', callsign:'Captain' }, chips:['Loyalty test all subordinates','Initiate Schrute Farms protocol','Identify all weaknesses'], builtin:false, accent:'#a5b4fc', preview:['#09090b','#a5b4fc','#e0e7ff'],
      data:{ colors:{ '--bg':'#09090b','--bg2':'#18181b','--bg-alt':'#18181b','--surface':'rgba(255,255,255,0.03)','--surface2':'#27272a','--border':'#3f3f46','--border-hi':'#71717a','--accent':'#e0e7ff','--on-accent':'#09090b','--accent2':'#a5b4fc','--text':'#fafafa','--text-muted':'#a1a1aa','--text-dim':'#3f3f46','--glow':'0 0 0 1px rgba(224,231,255,0.06)','--glow-hi':'0 0 12px rgba(224,231,255,0.08)','--panel-bg':'rgba(24,24,27,0.75)','--panel-border':'#3f3f46','--nav-bg':'#111114','--nav-bg-dk':'#3730a3','--nav-bg-hover':'#312e81','--nav-text':'#ffffff','--nav-text-muted':'rgba(255,255,255,0.85)','--nav-text-dim':'rgba(255,255,255,0.6)','--nav-border':'rgba(255,255,255,0.12)','--nav-surface':'rgba(255,255,255,0.06)','--nav-surface2':'rgba(255,255,255,0.1)' }, fonts:{ '--font-h':"'Inter', sans-serif", '--font-b':"'Inter', sans-serif" }, radius:'10px' },
      voice:{ provider:'elevenlabs', voice:'dwight', speed:1.0, model:'eleven_v3', label:'Dwight', spare:'Easton',
        // Drill-sergeant Dwight — slightly tighter than regular Office for the
        // controlled-authoritarian read, less style for cold edge over warmth.
        settings:{ stability:0.65, similarity_boost:0.9, style:0.15, use_speaker_boost:true },
        intro:'Identify yourself.' } },
  ];

  BUILTIN = THEMES.filter(t => t.builtin).map(t => t.id);

  let _hadFonts = false;  // whether the theme now on has fonts of its own
  let _put = [];  // the variables the theme now on set, for the next to clear

  function _wearCss(root, css) {
    let el = document.getElementById('theme-own-css');
    root.toggleAttribute('data-own', !!css);
    if (!css) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('style'); el.id = 'theme-own-css'; document.head.appendChild(el); }
    el.textContent = css;
  }

  // The mark that opens the menu, where one someone made has its own logo.
  let _logo = '';
  function _wearLogo(logo) {
    if (logo === _logo) return;
    _logo = logo;
    document.querySelectorAll('.app-float-mark, .mobile-bar-nice-logo').forEach(svg => { svg.innerHTML = CustomThemes.logoArt(logo); });
  }

  let _worn = null; // the theme the page wears for now, over the one that is on (wear)
  let _look = '';   // whose styles it wears

  // How a theme looks, put on the page: its values, its styles and what moves behind.
  function _dress(t) {
    const root = document.documentElement;
    // The styles go by data-theme. A theme someone made wears the styles of
    // the one of ours it came from (`look`), with its own values over them.
    const look = t.custom ? t.look : t.id, fresh = look !== _look || !_worn;
    // Everything the last one put there goes first.
    [...VAR_KEYS, ..._put].forEach(k => root.style.removeProperty(k));
    if (fresh) {
      root.removeAttribute('data-theme');
      MatrixRain.toggle(false);
      if (typeof StarField16 !== 'undefined') StarField16.toggle(false);
      if (typeof GundamField !== 'undefined') GundamField.toggle(false);
      root.setAttribute('data-theme', look);
      _look = look;
    }
    const put = { ...t.data.colors };
    if (t.data.fonts) Object.assign(put, { '--font-h': t.data.fonts['--font-h'], '--font-d': t.data.fonts['--font-h'], '--font-b': t.data.fonts['--font-b'] });
    if (t.data.radius) put['--radius'] = t.data.radius;
    Object.entries(put).forEach(([k, v]) => root.style.setProperty(k, v));
    _put = Object.keys(put);
    // One someone made may color the menu, which each theme's styles color their own way.
    root.toggleAttribute('data-menu', !!put['--menu-bg']);
    // What was written for its parts on the editor's Code side (ThemeCode).
    _wearCss(root, t.css || '');
    _wearLogo(t.logo || '');
    if (fresh) {
      MatrixRain.toggle(look === 'matrix');
      if (typeof StarField16 !== 'undefined') StarField16.toggle(look === '16bit');
      if (typeof GundamField !== 'undefined') GundamField.toggle(look === 'rx-78-2');
      // The Grid's are drawn by its styles, and hidden here for the rest.
      ['tron-grid', 'tron-city', 'tron-cycles'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = look === 'grid' ? '' : 'none'; });
    }

    // The font for every theme outlives a change of theme. The reset above
    // took it off with the old theme's, while [data-font] and Settings
    // still said it was on; it came back only at the next launch. A theme
    // with fonts of its own keeps them (Font.set).
    const fonts = Object.keys(t.ownFonts || {}).length > 0;
    if (typeof Font !== 'undefined' && (fonts || _hadFonts || Font.current() !== 'auto')) Font.set(Font.current());
    _hadFonts = fonts;

    // Update theme-color meta for PWA
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
      meta.setAttribute('content', bg || '#ffffff');
    }
  }

  /** Has the page look like another theme (the one in the Theme Editor),
   *  as getTheme gives it, or with none like the one that is on again.
   *  Which one is on, its words and its voice stay as they are. */
  function wear(t) {
    if (!t && !_worn) return;
    // Put on before it is dressed, for Font.set asks what is shown; what
    // moves behind starts anew only when the styles are another theme's.
    const was = _worn;
    _worn = t || null;
    if (!was || !t) _look = '';
    _dress(shown());
    if (typeof NativeApp !== 'undefined' && NativeApp.matchBars) NativeApp.matchBars();
  }

  /** The theme the page looks like now. */
  function shown() { return _worn || getTheme(current()) || getTheme(DEFAULT); }

  function set(name) {
    const t = getTheme(name);
    if (!t) return;
    _worn = null;
    localStorage.setItem(_K_THEME, name);
    _dress(t);

    // Theme-specific personality (body copy / toasts / placeholders)
    // — tab, button, sidebar, and brand labels stay constant across themes
    // for docs and onboarding consistency. Reads `copy.labels` and
    // `copy.placeholders` off the active theme entry; no-op for themes
    // without a personality bundle.
    _applyThemeLabels(name);
    // Noun SSOT — refresh static `data-term` elements (sidebar labels,
    // etc.) so the active theme's vocabulary wins. Dynamic views pick up
    // the change on the Router.refresh() below. Anything outside the view
    // tree listens for `nice:theme-change`.
    if (typeof Terminology !== 'undefined' && Terminology.applyDOM) Terminology.applyDOM();
    document.dispatchEvent(new CustomEvent('nice:theme-change', { detail: { theme: name } }));

    // Re-render the current view so any theme-specific DOM (Schematic's arc
    // reactor, JARVIS HUD rings, etc.) gets rebuilt against the new theme
    // instead of carrying stale markup from the previous one.
    if (typeof Router !== 'undefined' && Router.refresh) Router.refresh();
  }

  // Theme personality layer. Each theme entry can declare:
  //   copy: { labels: {...}, placeholders: {...} }
  // `labels` swap text content in body copy, toasts, and headers via the
  // selectors in _swapTextInDOM. `placeholders` swap input/textarea
  // placeholder attributes. Only body copy / toast titles / placeholders
  // swap — nav tabs, sub-tabs, sidebar links, and button labels stay
  // constant across themes (per the #99 rule) so docs and onboarding stay
  // consistent. Keys must be full sentences unlikely to appear in other
  // contexts, to avoid cross-context matches.
  let _activeLabelTheme = null;     // theme id whose labels are currently in DOM
  let _labelObserver = null;
  function _themeLabels(themeId) {
    const t = getTheme(themeId);
    return (t && t.copy && t.copy.labels) || null;
  }
  function _themePlaceholders(themeId) {
    const t = getTheme(themeId);
    return (t && t.copy && t.copy.placeholders) || null;
  }
  function _reverseMap(m) {
    return m ? Object.fromEntries(Object.entries(m).map(([k,v]) => [v,k])) : null;
  }

  function _applyThemeLabels(themeId) {
    // One of the user's own may have been given other words since.
    if (themeId === _activeLabelTheme && !(getTheme(themeId) || {}).custom) return;
    // Revert the previously active theme's swap (if any) before applying
    // the new one — otherwise prior text stays JARVISified after a swap.
    if (_activeLabelTheme) {
      const prev = _themeLabels(_activeLabelTheme);
      const prevPh = _themePlaceholders(_activeLabelTheme);
      if (prev) _swapTextInDOM(_reverseMap(prev));
      if (prevPh) _swapPlaceholders(_reverseMap(prevPh));
    }
    _activeLabelTheme = themeId;
    const next = _themeLabels(themeId);
    const nextPh = _themePlaceholders(themeId);
    if (next) _swapTextInDOM(next);
    if (nextPh) _swapPlaceholders(nextPh);
    // Observer keeps swapping new DOM as views render. Run it whenever
    // the active theme has labels OR placeholders — the prompt panel
    // mounts after `init()`, so a placeholder-only theme (e.g. HAL)
    // otherwise misses the input on first load.
    const needsObserver = !!next || !!nextPh;
    if (needsObserver && !_labelObserver) {
      _labelObserver = new MutationObserver(() => {
        const labels = _activeLabelTheme && _themeLabels(_activeLabelTheme);
        const ph = _activeLabelTheme && _themePlaceholders(_activeLabelTheme);
        if (labels) _swapTextInDOM(labels);
        if (ph) _swapPlaceholders(ph);
      });
      const main = document.querySelector('main') || document.querySelector('.app-main') || document.body;
      _labelObserver.observe(main, { childList: true, subtree: true, characterData: true });
    } else if (!needsObserver && _labelObserver) {
      _labelObserver.disconnect();
      _labelObserver = null;
    }
  }

  function _swapPlaceholders(map) {
    document.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
      const ph = el.getAttribute('placeholder');
      if (map[ph]) el.setAttribute('placeholder', map[ph]);
    });
  }

  function _swapTextInDOM(map) {
    // Sort keys longest-first to prevent partial matches (e.g. "Spaceships" before "Spaceship")
    const keys = Object.keys(map).sort((a, b) => b.length - a.length);
    // Tabs
    document.querySelectorAll('.bp-type-tab, .side-link span, .bp-sub-tab').forEach(el => {
      for (const k of keys) {
        if (el.textContent.trim() === k || el.textContent.trim().startsWith(k + ' ')) {
          el.childNodes.forEach(n => { if (n.nodeType === 3 && n.textContent.trim()) n.textContent = n.textContent.replace(k, map[k]); });
        }
      }
    });
    // Sidebar link text (direct text nodes)
    document.querySelectorAll('.side-link').forEach(el => {
      const nodes = [];
      el.childNodes.forEach(n => { if (n.nodeType === 3) nodes.push(n); });
      el.querySelectorAll('span').forEach(s => { s.childNodes.forEach(n => { if (n.nodeType === 3) nodes.push(n); }); });
      for (const k of keys) {
        nodes.forEach(n => { if (n.textContent.includes(k)) n.textContent = n.textContent.replace(k, map[k]); });
      }
    });
    // Hero header text, buttons, labels, legends, toast content
    // (.notify-toast-title / .notify-toast-msg cover runtime notifications —
    // toasts are appended to body so the MutationObserver catches new ones.)
    //
    // Word-boundary guards stop short keys (e.g. "Log" → "Telemetry") from
    // matching inside larger words like "Logged". \b is added at either end
    // only when the key begins/ends with a word character — keys that start
    // or end with punctuation (e.g. "Browse below.") skip the boundary on
    // that side because \b requires a word-char-adjacent position.
    document.querySelectorAll('h2, h3, p, .wizard-title, .btn-primary, .btn-sm, .builder-sub, .builder-legend, .builder-hint, legend, label, .notify-toast-title, .notify-toast-msg, .sch-mini-chat-idle').forEach(el => {
      for (const k of keys) {
        const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pre  = /^\w/.test(k) ? '\\b' : '';
        const post = /\w$/.test(k) ? '\\b' : '';
        const re = new RegExp(pre + escaped + post, 'g');
        el.childNodes.forEach(n => { if (n.nodeType === 3 && n.textContent.includes(k)) n.textContent = n.textContent.replace(re, map[k]); });
      }
    });
    // Placeholder attributes — pull from the active theme's placeholders
    // map (no-op if the theme doesn't define one). Revert paths in
    // _applyThemeLabels handle the reverse-map case explicitly.
    const ph = _activeLabelTheme && _themePlaceholders(_activeLabelTheme);
    if (ph) _swapPlaceholders(ph);
  }

  // The centerpiece each theme shows on the voice screen: HAL's eye, the
  // JARVIS reactor with its HUD, and the rest from ThemeCores (the plain
  // core stands in for a theme it has nothing for).
  const CORES = {
    'hal-9000': () => (typeof HalCore !== 'undefined' ? HalCore.html() : ''),
    jarvis: () => (typeof JarvisHUD !== 'undefined' ? JarvisHUD.hud() + JarvisHUD.arcReactor() : ''),
  };
  THEMES.forEach(t => {
    const own = CORES[t.id] || (() => (typeof ThemeCores !== 'undefined' && ThemeCores.html(t.id))
      || (typeof DefaultCore !== 'undefined' ? DefaultCore.html() : ''));
    t.reactor = { html: own };
  });

  // The themes people made (CustomThemes) come after ours.
  function _made() { return typeof CustomThemes !== 'undefined' ? CustomThemes.list() : []; }
  function list() { return [...THEMES, ..._made()]; }

  function getTheme(id) { return THEMES.find(t => t.id === id) || _made().find(t => t.id === id) || null; }

  /* ── Match system ── */
  function _systemDark() {
    return typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches : false;
  }

  // The light and dark twin of a theme, or null for a theme with one look.
  function pairOf(id) {
    if (PAIRS[id]) return { light: id, dark: PAIRS[id] };
    const light = Object.keys(PAIRS).find(k => PAIRS[k] === id);
    return light ? { light, dark: id } : null;
  }

  function followsSystem() {
    try { return localStorage.getItem(_K_AUTO) === '1'; } catch { return false; }
  }

  // The theme to show for `id` right now: its twin for the system's
  // setting when it has one and Match system is on.
  function _resolve(id) {
    const pair = followsSystem() && pairOf(id);
    return pair ? (_systemDark() ? pair.dark : pair.light) : id;
  }

  function setFollowSystem(on) {
    try { localStorage.setItem(_K_AUTO, on ? '1' : '0'); } catch {}
    const want = _resolve(current());
    if (want !== current()) set(want);
    document.dispatchEvent(new CustomEvent('nice:theme-auto', { detail: { on: !!on } }));
  }

  // How the app is lit, as one choice of three: 'system', 'light' or 'dark'.
  // A theme with one look (HAL, say) is none of them, so mode() is null
  // there, and choosing one goes to NICE in that light.
  function mode() {
    const pair = pairOf(current());
    if (!pair) return null;
    if (followsSystem()) return 'system';
    return current() === pair.dark ? 'dark' : 'light';
  }
  function setMode(m) {
    if (!['system', 'light', 'dark'].includes(m)) return;
    const pair = pairOf(current()) || pairOf('nice');
    try { localStorage.setItem(_K_AUTO, m === 'system' ? '1' : '0'); } catch {}
    const want = m === 'system' ? _resolve(pair.light) : pair[m];
    if (want !== current()) set(want);
    document.dispatchEvent(new CustomEvent('nice:theme-auto', { detail: { on: m === 'system' } }));
  }

  // The theme to start in: the one saved here, or NICE dark. NICE light was
  // the default once, and saved itself without being asked for: found with
  // no light or dark ever chosen, it turns dark, one time only.
  // One that is no longer here (a theme deleted, or never on this device)
  // is NICE dark too, and one closed while it was being tried goes back
  // (CustomThemes.use).
  function _saved() {
    const back = localStorage.getItem(_K_TRIAL);
    if (back !== null) localStorage.removeItem(_K_TRIAL);
    const saved = [back, localStorage.getItem(_K_THEME)].find(id => id && getTheme(id)) || DEFAULT;
    const moved = localStorage.getItem(_K_DARK) === '1';
    localStorage.setItem(_K_DARK, '1');
    return saved === 'nice' && !moved && localStorage.getItem(_K_AUTO) === null ? DEFAULT : saved;
  }

  function init() {
    set(_resolve(_saved()));
    if (typeof window !== 'undefined' && window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
        const want = _resolve(current());
        if (want !== current()) set(want);
      });
    }
    // Populate any `data-term` elements that rendered before set() ran.
    if (typeof Terminology !== 'undefined' && Terminology.applyDOM) Terminology.applyDOM();
  }

  function current() { return localStorage.getItem(_K_THEME) || DEFAULT; }

  /**
   * Apply the active theme's personality label map to a string. Used by
   * callers that render dynamic text outside the DOM text-swap's reach —
   * notifications, in-place generated messages, etc. Pure function: no
   * DOM side effects. Returns the input unchanged if the active theme has
   * no `copy.labels` map.
   */
  function rewrite(text) {
    if (typeof text !== 'string' || !text) return text;
    const map = _activeLabelTheme && _themeLabels(_activeLabelTheme);
    if (!map) return text;
    // Longest-first so full-phrase keys win over single-word ones
    const keys = Object.keys(map).sort((a, b) => b.length - a.length);
    let out = text;
    for (const k of keys) {
      if (!out.includes(k)) continue;
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pre  = /^\w/.test(k) ? '\\b' : '';
      const post = /\w$/.test(k) ? '\\b' : '';
      out = out.replace(new RegExp(pre + escaped + post, 'g'), map[k]);
    }
    return out;
  }

  return { set, init, pairOf, followsSystem, setFollowSystem, mode, setMode, wear, shown, list, getTheme, current, rewrite, THEMES, BUILTIN };
})();

/* ─────────────────────────────────────────────────────────────────
   MODULE: Matrix Rain (canvas)
───────────────────────────────────────────────────────────────── */
const MatrixRain = (() => {
  const canvas = document.getElementById('matrix-canvas');
  if (!canvas) return { toggle: () => {} };

  const ctx = canvas.getContext('2d');
  let _on = false, _raf = null;
  const chars = 'アカサタナハマヤラワ0123456789ABCDEF';
  let cols, drops;

  function _resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    cols  = Math.floor(canvas.width / 18);
    drops = Array(cols).fill(1);
  }

  let _lastDraw = 0;
  const _drawInterval = 80; // ms between frames (higher = slower rain)

  function _draw(time) {
    _raf = requestAnimationFrame(_draw);
    if (time - _lastDraw < _drawInterval) return;
    _lastDraw = time;

    ctx.fillStyle = 'rgba(0,0,0,0.05)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#00ff41';
    ctx.font = '15px monospace';
    for (let i = 0; i < cols; i++) {
      const ch = chars[Math.floor(Math.random() * chars.length)];
      ctx.fillText(ch, i * 18, drops[i] * 18);
      if (drops[i] * 18 > canvas.height && Math.random() > 0.975) drops[i] = 0;
      drops[i]++;
    }
  }

  function toggle(on) {
    _on = on;
    canvas.style.display = on ? 'block' : 'none';
    if (on) { _resize(); _draw(0); }
    else {
      if (_raf) { cancelAnimationFrame(_raf); _raf = null; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  window.addEventListener('resize', () => { if (_on) _resize(); });
  return { toggle };
})();

/* ─────────────────────────────────────────────────────────────────
   MODULE: Gundam Particles (canvas) — Minovsky particle debris
───────────────────────────────────────────────────────────────── */
const GundamField = (() => {
  const canvas = document.getElementById('gundam-canvas');
  if (!canvas) return { toggle: () => {} };

  const ctx = canvas.getContext('2d');
  let _on = false, _raf = null;

  const PARTICLE_COUNT = 60;
  let particles = [];

  function _init() {
    particles = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        size: 1 + Math.random() * 3,
        speedX: (Math.random() - 0.5) * 0.4,
        speedY: (Math.random() - 0.5) * 0.3,
        alpha: 0.15 + Math.random() * 0.4,
        // Color: mix of white debris, blue Minovsky, red thruster sparks
        color: i < 35 ? '#8090a8' : i < 50 ? '#4a7abb' : '#c04030',
        drift: Math.random() * Math.PI * 2,
        driftSpeed: 0.003 + Math.random() * 0.008,
        shape: Math.random() > 0.7 ? 'rect' : 'dot', // debris chunks vs particles
      });
    }
  }

  function _resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    _init();
  }

  let _lastDraw = 0;
  const _interval = 50;

  function _draw(time) {
    _raf = requestAnimationFrame(_draw);
    if (time - _lastDraw < _interval) return;
    _lastDraw = time;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.drift += p.driftSpeed;
      p.x += p.speedX + Math.sin(p.drift) * 0.2;
      p.y += p.speedY + Math.cos(p.drift) * 0.15;

      // Wrap around
      if (p.x < -10) p.x = canvas.width + 10;
      if (p.x > canvas.width + 10) p.x = -10;
      if (p.y < -10) p.y = canvas.height + 10;
      if (p.y > canvas.height + 10) p.y = -10;

      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        // Angular debris chunks — rotated rectangles
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.drift * 2);
        ctx.fillRect(-p.size, -p.size * 0.4, p.size * 2, p.size * 0.8);
        ctx.restore();
      } else {
        ctx.fillRect(Math.floor(p.x), Math.floor(p.y), p.size, p.size);
      }
    }
    ctx.globalAlpha = 1;
  }

  function toggle(on) {
    _on = on;
    canvas.style.display = on ? 'block' : 'none';
    if (on) { _resize(); _draw(0); }
    else {
      if (_raf) { cancelAnimationFrame(_raf); _raf = null; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  window.addEventListener('resize', () => { if (_on) _resize(); });
  return { toggle };
})();

/* ─────────────────────────────────────────────────────────────────
   MODULE: 16-BIT Starfield (canvas) — parallax pixel starfield
───────────────────────────────────────────────────────────────── */
const StarField16 = (() => {
  const canvas = document.getElementById('snes-canvas');
  if (!canvas) return { toggle: () => {} };

  const ctx = canvas.getContext('2d');
  let _on = false, _raf = null;

  const STAR_COUNT = 120;
  const LAYERS = [
    { speed: 0.3, size: 1, color: '#4a4060', count: 50 },   // far — dim purple
    { speed: 0.8, size: 2, color: '#8a8070', count: 40 },   // mid — warm gray
    { speed: 1.8, size: 3, color: '#e8e0d0', count: 20 },   // near — bright
    { speed: 2.5, size: 4, color: '#e2b714', count: 10 },   // accent — gold twinkle
  ];

  let stars = [];

  function _init() {
    stars = [];
    LAYERS.forEach(layer => {
      for (let i = 0; i < layer.count; i++) {
        stars.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          speed: layer.speed + Math.random() * 0.3,
          size: layer.size,
          color: layer.color,
          twinkle: Math.random() * Math.PI * 2,
        });
      }
    });
  }

  function _resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    _init();
  }

  let _lastDraw = 0;
  const _interval = 50; // ~20fps for retro feel
  let _sky = null, _scan = null;
  function _tile(w, h, paint) {
    const t = document.createElement('canvas'); t.width = w; t.height = h;
    paint(t.getContext('2d'));
    return ctx.createPattern(t, 'repeat');
  }

  function _draw(time) {
    _raf = requestAnimationFrame(_draw);
    if (time - _lastDraw < _interval) return;
    _lastDraw = time;

    // The sky with its subtle pixel grid, one tile repeated.
    if (!_sky) {
      _sky = _tile(4, 4, (g) => { g.fillStyle = '#1a1a2e'; g.fillRect(0, 0, 4, 4); g.fillStyle = 'rgba(255,255,255,0.012)'; g.fillRect(0, 0, 1, 1); });
      _scan = _tile(1, 3, (g) => { g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(0, 0, 1, 1); });
    }
    ctx.fillStyle = _sky;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw and move stars
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.x -= s.speed;
      s.twinkle += 0.05;
      if (s.x < -4) { s.x = canvas.width + 4; s.y = Math.random() * canvas.height; }

      const alpha = 0.5 + 0.5 * Math.sin(s.twinkle);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      // Pixel-snapped rendering (no anti-alias feel)
      const px = Math.floor(s.x);
      const py = Math.floor(s.y);
      ctx.fillRect(px, py, s.size, s.size);
    }
    ctx.globalAlpha = 1;

    // Scanline overlay
    ctx.fillStyle = _scan;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function toggle(on) {
    _on = on;
    canvas.style.display = on ? 'block' : 'none';
    if (on) { _resize(); _draw(0); }
    else {
      if (_raf) { cancelAnimationFrame(_raf); _raf = null; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  window.addEventListener('resize', () => { if (_on) _resize(); });
  return { toggle };
})();

/* ─────────────────────────────────────────────────────────────────
   MODULE: NICE App Controller
───────────────────────────────────────────────────────────────── */
const NICE = (() => {

  /* ── Sidebar ──
     Desktop: a docked sidebar, open by default, that the user can close
     (remembered); closed, only the La Forge mark floats top left to open
     it. Phones: a drawer over the page, opened from the mark in the
     mobile bar. */
  const _mobileMQ = window.matchMedia('(max-width:768px)');
  function _isMobile() { return _mobileMQ.matches; }

  function _applySidebarDefault(sidebar) {
    if (_isMobile()) { sidebar.classList.remove('open'); return; }
    sidebar.classList.toggle('open', localStorage.getItem(Utils.KEYS.sidebarCollapsed) !== '1');
  }

  // A question waiting in Code (leave for a step, or a long step's price) is
  // drawn only in Code, and the toast that says so is gone in a few seconds.
  // Until it is answered the switch's Code side carries a dot (app.css) and
  // says so in its name and on hover; so does the button that opens a
  // closed sidebar. Code tells the page when a question
  // starts or stops waiting (CodeView.ASK_EVENT); each change of page asks
  // it again, in case a question was put away without a word.
  function _initCodeAsk() {
    const btn = document.getElementById('app-mode-code');
    if (!btn || typeof CodeView === 'undefined') return;
    const paint = (waiting) => {
      const label = waiting ? 'Code is waiting for your answer' : 'Code';
      btn.classList.toggle('is-asking', waiting);
      btn.setAttribute('aria-label', label);
      btn.dataset.tip = label;
      // Closed, the sidebar hides the switch: the button that opens it
      // carries the dot, and a screen reader hears why after its name.
      ['app-float-toggle', 'mobile-sidebar-toggle'].forEach(id => {
        const b = document.getElementById(id);
        if (!b) return;
        b.classList.toggle('is-asking', waiting);
        if (waiting) b.setAttribute('aria-description', 'Code is waiting for your answer');
        else b.removeAttribute('aria-description');
      });
    };
    const asking = () => typeof CodeView.asking === 'function' && !!CodeView.asking();
    document.addEventListener(CodeView.ASK_EVENT || 'nice:code-ask', (e) => paint(!!(e.detail && e.detail.waiting)));
    window.addEventListener('hashchange', () => paint(asking()));
    paint(asking());
  }

  // Match system, light and dark, beside Themes in the account menu. The
  // menu stays open, so the change shows and can be taken back.
  function _initMenuModes(menu) {
    const btns = [...menu.querySelectorAll('[data-theme-mode]')];
    const paint = () => { const now = Theme.mode(); btns.forEach(b => b.setAttribute('aria-checked', String(b.dataset.themeMode === now))); };
    btns.forEach(b => b.addEventListener('click', () => {
      const before = Theme.current();
      Theme.setMode(b.dataset.themeMode);
      // The Themes page's list says which themes match the system. A new
      // theme redraws the page; one that already matched does not.
      if (Theme.current() === before && Router.path() === '/themes') Router.refresh();
    }));
    document.addEventListener('nice:theme-change', paint);
    document.addEventListener('nice:theme-auto', paint);
    paint();
  }

  // Picking something closes the sidebar at every size, and a reload keeps
  // it closed. What only works the list leaves it open: search, folding a
  // group, a row's options, and + on Projects, whose name is typed in the
  // list. So does the NICE / Code switch where the sidebar is docked: it
  // changes what is listed there. A click for a new tab or window picks
  // nothing in this one.
  function _initCloseOnPick(sidebar) {
    sidebar.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      const phone = _isMobile();
      if (!e.target.closest('.side-link, .side-voice, .side-popover-item, .side-menu-id, .side-group-add[data-new="chat"]' + (phone ? ', [data-home-link]' : ''))) return;
      sidebar.classList.remove('open');
      if (!phone) localStorage.setItem(Utils.KEYS.sidebarCollapsed, '1');
    });
  }

  function _initSidebar() {
    const sidebar = document.getElementById('app-sidebar');
    const overlay = document.getElementById('sidebar-overlay');

    _applySidebarDefault(sidebar);
    _mobileMQ.addEventListener('change', () => _applySidebarDefault(sidebar));

    // Sidebar header toggle: closes the sidebar (and remembers the choice);
    // on phones it closes the drawer.
    const toggle = document.getElementById('app-sidebar-toggle');
    const syncToggle = () => {
      if (!toggle) return;
      const open = sidebar.classList.contains('open');
      const label = open ? 'Close sidebar' : 'Open sidebar';
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', label);
      toggle.dataset.tip = label;
    };
    if (toggle) {
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = !sidebar.classList.contains('open');
        sidebar.classList.toggle('open', open);
        if (!_isMobile()) {
          if (open) localStorage.removeItem(Utils.KEYS.sidebarCollapsed);
          else localStorage.setItem(Utils.KEYS.sidebarCollapsed, '1');
        }
      });
      new MutationObserver(syncToggle).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
      syncToggle();
    }
    // Desktop and tablet: closed, the sidebar takes no room and the La Forge
    // mark floats top left to open it. Focus follows the sidebar in and out.
    const floatBtn = document.getElementById('app-float-toggle');
    if (floatBtn) {
      floatBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sidebar.classList.add('open');
        localStorage.removeItem(Utils.KEYS.sidebarCollapsed);
        // The mark hides as the sidebar opens: focus goes to its toggle.
        toggle?.focus({ preventScroll: true });
      });
      let wasOpen = sidebar.classList.contains('open');
      new MutationObserver(() => {
        const open = sidebar.classList.contains('open');
        floatBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (!open && wasOpen && !_isMobile() && sidebar.contains(document.activeElement)) floatBtn.focus();
        wasOpen = open;
      }).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    }
    // Back and forward walk this page's own history. With the Navigation
    // API they switch off where the next step would leave the app (the tab's
    // first entry, or a page before it); without it (older Safari and
    // Firefox) they act like the browser's own, so Back can leave there.
    const backBtn = document.getElementById('app-nav-back');
    const fwdBtn = document.getElementById('app-nav-forward');
    const nav = window.navigation;
    const _inApp = (e) => { try { const u = new URL(e.url); return u.origin === location.origin && u.pathname === location.pathname; } catch { return false; } };
    const _neighbour = (step) => {
      if (!nav || !nav.entries || !nav.currentEntry) return null;
      return nav.entries().find(e => e.index === nav.currentEntry.index + step) || null;
    };
    const syncHistory = () => {
      if (!nav || !nav.entries || !nav.currentEntry) return;
      const back = _neighbour(-1), fwd = _neighbour(1);
      if (backBtn) backBtn.disabled = !(back && _inApp(back));
      if (fwdBtn) fwdBtn.disabled = !(fwd && _inApp(fwd));
    };
    backBtn?.addEventListener('click', () => { if (!backBtn.disabled) history.back(); });
    fwdBtn?.addEventListener('click', () => { if (!fwdBtn.disabled) history.forward(); });
    if (nav && nav.addEventListener) nav.addEventListener('currententrychange', syncHistory);
    window.addEventListener('hashchange', syncHistory);
    syncHistory();

    // Hover labels for the sidebar's icon buttons: one label on <body>, so
    // nothing in the sidebar clips it. Under the button, or beside it on
    // the collapsed rail. Mouse hover or keyboard focus only (a tap on a
    // phone leaves no label behind).
    const tip = document.createElement('div');
    tip.className = 'side-tip';
    tip.setAttribute('aria-hidden', 'true');
    tip.hidden = true;
    document.body.appendChild(tip);
    const showTip = (el) => {
      const text = el.dataset.tip;
      if (!text) return;
      tip.textContent = text;
      tip.hidden = false;
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      const rail = !sidebar.classList.contains('open') && !_isMobile();
      let left, top;
      if (rail) { left = r.right + 8; top = r.top + r.height / 2 - h / 2; }
      else { left = r.left + r.width / 2 - w / 2; top = r.bottom + 6; }
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      tip.style.setProperty('--tip-x', Math.round(left) + 'px');
      tip.style.setProperty('--tip-y', Math.round(top) + 'px');
    };
    const hideTip = () => { tip.hidden = true; };
    // Only the header's icon buttons, Search among them.
    const tipTarget = (node) => (node && node.closest && node.closest('.side-header [data-tip]')) || null;
    sidebar.addEventListener('pointerover', (e) => {
      const el = tipTarget(e.target);
      if (el && e.pointerType === 'mouse') showTip(el);
    });
    sidebar.addEventListener('pointerout', (e) => {
      const el = tipTarget(e.target);
      if (el && !el.contains(e.relatedTarget)) hideTip();
    });
    sidebar.addEventListener('focusin', (e) => {
      const el = tipTarget(e.target);
      if (el && el.matches(':focus-visible')) showTip(el);
    });
    sidebar.addEventListener('focusout', hideTip);
    sidebar.addEventListener('click', hideTip);
    window.addEventListener('scroll', hideTip, true);
    window.addEventListener('hashchange', hideTip);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
    new MutationObserver(hideTip).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    document.getElementById('side-search')?.addEventListener('click', () => {
      if (typeof CommandPalette !== 'undefined' && CommandPalette.open) CommandPalette.open();
    });
    // NICE / Code switch: the mode the page on screen belongs to (a
    // Blueprints page has no button there for now, so neither lights).
    // NICE's own button keeps Router's aria-current (it is a home link).
    const syncMode = () => {
      const mode = _modeOf();
      document.documentElement.dataset.appMode = mode;
      document.querySelectorAll('.app-mode-btn').forEach(b => {
        const on = b.dataset.mode === mode;
        b.classList.toggle('is-on', on);
        if (b.dataset.mode === 'nice') return;
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      });
    };
    window.addEventListener('nice:navsync', syncMode);
    window.addEventListener('hashchange', syncMode);
    syncMode();
    _initCodeAsk();

    // On a phone the La Forge mark in the top bar opens and closes the
    // sidebar; its label and state follow the drawer however it moves.
    const mobileToggle = document.getElementById('mobile-sidebar-toggle');
    if (mobileToggle) {
      mobileToggle.addEventListener('click', () => {
        sidebar.classList.toggle('open');
      });
      // While open the mark is hidden (the sidebar has its own close
      // button), so focus moves into the drawer on open, and back to the
      // mark on close if it was inside; Escape closes it.
      let wasOpen = sidebar.classList.contains('open');
      // On a phone the open drawer covers the page, so the page under it is
      // out of the keyboard's and a screen reader's reach until it closes.
      const main = document.querySelector('.app-main');
      const syncPage = () => { if (main) main.inert = _isMobile() && sidebar.classList.contains('open'); };
      if (_mobileMQ.addEventListener) _mobileMQ.addEventListener('change', syncPage);
      const syncToggle = () => {
        const open = sidebar.classList.contains('open');
        mobileToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        mobileToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
        syncPage();
        if (!_isMobile() || open === wasOpen) { wasOpen = open; return; }
        wasOpen = open;
        if (open && document.activeElement === mobileToggle) document.getElementById('app-sidebar-toggle')?.focus();
        else if (!open && sidebar.contains(document.activeElement)) mobileToggle.focus();
      };
      new MutationObserver(syncToggle).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
      syncToggle();
      // On the document, not the drawer: focus can sit on the sign-in
      // banner above it, and Escape should still close the drawer.
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !_isMobile() || !sidebar.classList.contains('open') || e.defaultPrevented) return;
        // Escape belongs to what is open first: a dialog, the account menu,
        // or a name being typed (a rename).
        if (document.querySelector('#side-popover.open') || e.target.closest('input, textarea, [contenteditable="true"], [aria-modal="true"]')) return;
        const inside = sidebar.contains(document.activeElement);
        e.preventDefault();
        sidebar.classList.remove('open');
        if (!inside) mobileToggle.focus();
      });
    }

    if (overlay) {
      overlay.addEventListener('click', () => {
        sidebar.classList.remove('open');
      });
    }

    // The phone drawer closes on an outside tap; the docked sidebar stays.
    document.addEventListener('click', (e) => {
      if (!_isMobile() || !sidebar.classList.contains('open')) return;
      // New project opened it, with this same tap, to be named in it.
      if (_renaming) return;
      // Asked of the tap's path, not of where its target is now: a tap that
      // redraws the list (+, or folding a group) has taken its button away.
      if (e.composedPath().includes(sidebar)) return;
      if (e.target.closest('#mobile-sidebar-toggle, #side-ship-menu, .preview-panel, .nice-monitor')) return;
      sidebar.classList.remove('open');
    });
    _initCloseOnPick(sidebar);

    _initSidebarShips();

    // Swipe gesture to open/close sidebar on mobile
    _initSwipeGesture(sidebar, overlay);

    // Close button inside sidebar drawer
    const closeBtn = document.getElementById('sidebar-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        sidebar.classList.remove('open');
      });
    }

    // Account menu: the button in the sidebar footer opens it.
    const moreBtn = document.getElementById('side-more-btn');
    const popover = document.getElementById('side-popover');
    if (moreBtn && popover) {
      const setMenu = (open) => {
        popover.classList.toggle('open', open);
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        // The button's dot stands in for the rows' dots only while the menu is closed.
        _updateAlertIndicators();
      };
      // Its rows, as the arrow keys walk them (hidden ones left out).
      const rows = () => [...popover.querySelectorAll('[role^="menuitem"]')].filter(n => !n.hidden);
      const focusRow = (i) => { const r = rows(); if (r.length) r[(i + r.length) % r.length].focus(); };
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = !popover.classList.contains('open');
        setMenu(open);
        // Opened from the keyboard (Enter or Space): focus goes to its first row.
        if (open && e.detail === 0) focusRow(0);
      });
      moreBtn.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        setMenu(true);
        focusRow(e.key === 'ArrowDown' ? 0 : -1);
      });
      popover.addEventListener('keydown', (e) => {
        const at = rows().indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); focusRow(at + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); focusRow(at - 1); }
        else if (e.key === 'Home') { e.preventDefault(); focusRow(0); }
        else if (e.key === 'End') { e.preventDefault(); focusRow(-1); }
      });
      document.addEventListener('click', (e) => {
        if (popover.classList.contains('open') && !popover.contains(e.target) && !moreBtn.contains(e.target)) setMenu(false);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && popover.classList.contains('open')) { e.preventDefault(); setMenu(false); moreBtn.focus(); }
      });
      _initMenuModes(popover);
      // Any row closes the menu.
      popover.addEventListener('click', (e) => {
        if (e.target.closest('.side-popover-item, .side-menu-id')) setMenu(false);
      });
      // Export data button
      const exportBtn = document.getElementById('btn-export-data');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => {
          popover.classList.remove('open');
          // Dispatch the registered command so chat, Cmd+K, and this button
          // share one definition (command bus, Phase 4).
          if (typeof ToolRegistry !== 'undefined') ToolRegistry.execute('export-data').catch(() => {});
        });
      }
      // Log out button
      const logoutBtn = document.getElementById('btn-logout');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
          popover.classList.remove('open');
          await signOut();
        });
      }
    }

  }

  /* ── Sidebar: the NICE chat's projects and chats, or Code's folders ── */
  // Which mode a page belongs to: Code while #/code is open, NICE on its
  // chats. Pages of no mode (Settings, Profile, Wallet…) keep the mode they
  // were opened from.
  const _onCodeRoute = () => /^#\/code(\?|$)/.test(location.hash);
  const _NICE_ROUTE = /^#\/(project\/|chat\/|(nice|voice)(\?|$)|$|\?)|^#?$/;
  let _lastMode = 'nice';
  function _modeOf() {
    const h = location.hash || '';
    if (_onCodeRoute()) _lastMode = 'code';
    else if (_NICE_ROUTE.test(h)) _lastMode = 'nice';
    return _lastMode;
  }
  let _sidebarMode = null;

  function _renderSidebarShips() {
    const el = document.getElementById('side-ships');
    if (!el) return;
    _sidebarMode = _modeOf();
    if (_sidebarMode === 'code') { _renderSidebarFolders(); return; }
    _folderSeq++;
    _renderSidebarChats();
  }

  /* ── Sidebar in NICE: projects and their chats, then loose chats ──
     A project opens to its own page; its chats sit under it. Chats made
     outside any project follow under Chats. Every row's dot button opens
     its menu, and Rename turns the row into a box in place (no prompt(),
     which the desktop app does not have). Links carry no query, so Router
     highlights the open one. */
  let _renaming = null; // { kind, id } while a row is being renamed
  let _chatListShown = null;
  // Which sidebar groups are folded, kept on this device. Archived starts folded.
  function _folded(id) {
    try {
      const f = JSON.parse(localStorage.getItem(Utils.KEYS.sideFolded) || '{}');
      return id in f ? !!f[id] : id === 'archived';
    } catch { return id === 'archived'; }
  }
  function _setFolded(id, on) {
    let f = {};
    try { f = JSON.parse(localStorage.getItem(Utils.KEYS.sideFolded) || '{}') || {}; } catch {}
    f[id] = !!on;
    try { localStorage.setItem(Utils.KEYS.sideFolded, JSON.stringify(f)); } catch {}
  }

  // One heading for every group: a chevron that folds it, the name, a count
  // when it has one, and a + when the group can make something.
  function _groupHdr(id, label, { count = null, add = null } = {}) {
    const open = !_folded(id);
    const plus = '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><use href="#icon-plus"/></svg>';
    const chev = '<svg class="icon icon-xs side-group-chev" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-chevron-right"/></svg>';
    return `<div class="side-group-hdr"><h2 id="side-group-${id}"><button type="button" class="side-group-toggle" data-group="${id}" aria-expanded="${open}" aria-controls="side-group-${id}-list">${chev}${Utils.esc(label)}${count != null ? ` <span class="side-group-count">${count}</span>` : ''}</button></h2>${add ? `<button type="button" class="side-group-add" data-new="${add.kind}" aria-label="${Utils.escAttr(add.label)}" title="${Utils.escAttr(add.label)}">${plus}</button>` : ''}</div>`;
  }
  const _chatListKey = () => {
    const a = ChatStore.archived();
    return JSON.stringify([
      typeof Conductor !== 'undefined' ? Conductor.name() : '',
      ChatStore.projects().map(p => [p.id, p.name, ChatStore.chats(p.id).map(c => [c.id, c.title])]),
      ChatStore.chats(null).map(c => [c.id, c.title]),
      a.projects.map(p => [p.id, p.name]), a.chats.map(c => [c.id, c.title]),
    ]);
  };

  function _chatRowHTML(c, nested, archived) {
    const title = c.title || 'New chat';
    return `<div class="side-ship-row side-chat-row${nested ? ' is-nested' : ''}" data-row="chat:${Utils.escAttr(c.id)}">
        <a href="#/chat/${encodeURIComponent(c.id)}" class="side-link side-chat" data-chat="${Utils.escAttr(c.id)}" title="${Utils.escAttr(title)}"><span>${Utils.esc(title)}</span></a>
        <button type="button" class="side-ship-more" data-chat="${Utils.escAttr(c.id)}"${archived ? ' data-archived="1"' : ''} aria-haspopup="menu" aria-expanded="false" aria-label="${Utils.escAttr(title + ' options')}">
          <svg class="icon icon-sm" fill="currentColor" aria-hidden="true"><use href="#icon-more"/></svg>
        </button>
      </div>`;
  }

  function _projectRowHTML(p, archived) {
    const attr = Utils.escAttr;
    return `<div class="side-ship-row side-project-row" data-row="project:${attr(p.id)}">
            <a href="#/project/${encodeURIComponent(p.id)}" class="side-link side-project" data-project="${attr(p.id)}" title="${attr(p.name)}">
              <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-folder"/></svg>
              <span>${Utils.esc(p.name)}</span>
            </a>
            <button type="button" class="side-ship-more" data-project="${attr(p.id)}"${archived ? ' data-archived="1"' : ''} aria-haspopup="menu" aria-expanded="false" aria-label="${attr(p.name + ' options')}">
              <svg class="icon icon-sm" fill="currentColor" aria-hidden="true"><use href="#icon-more"/></svg>
            </button>
          </div>`;
  }

  // Archived projects and chats, under a heading that folds them away.
  function _archivedHTML() {
    const a = ChatStore.archived();
    const n = a.projects.length + a.chats.length;
    if (!n) return '';
    return `
      <section class="side-group side-archived${_folded('archived') ? '' : ' is-open'}" aria-labelledby="side-group-archived">
        ${_groupHdr('archived', 'Archived', { count: n })}
        <div class="side-group-list" id="side-group-archived-list"${_folded('archived') ? ' hidden' : ''}>
          ${a.projects.map(p => _projectRowHTML(p, true)).join('')}
          ${a.chats.map(c => _chatRowHTML(c, false, true)).join('')}
        </div>
      </section>`;
  }

  // The conductor's button, above Projects: the one control with the
  // gradient outline. It wears the conductor's name (the user's own, the
  // theme's, or NICE) and opens its conversation. Like every row, its dot
  // button opens a menu, and Rename turns it into a box in place.
  function _conductorLinkHTML() {
    if (typeof Conductor === 'undefined') return '';
    const name = Conductor.name();
    // Beside it, where the browser can hear: a spoken conversation with it.
    const voice = typeof VoiceEngine !== 'undefined' && VoiceEngine.supported()
      ? `<a href="#/voice" class="side-voice" aria-label="${Utils.escAttr('Talk to ' + name)}" title="${Utils.escAttr('Talk to ' + name)}">
          <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><use href="#icon-voice"/></svg>
        </a>` : '';
    return `<div class="side-conductor-bar"><div class="side-ship-row side-conductor-row" data-row="conductor:nice">
        <a href="#/nice" class="side-link side-conductor" title="${Utils.escAttr('Ask ' + name)}">
          <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-sparkle"/></svg>
          <span>${Utils.esc(name)}</span>
        </a>
        <button type="button" class="side-ship-more" data-conductor="nice" aria-haspopup="menu" aria-expanded="false" aria-label="${Utils.escAttr(name + ' options')}">
          <svg class="icon icon-sm" fill="currentColor" aria-hidden="true"><use href="#icon-more"/></svg>
        </button>
      </div>${voice}</div>`;
  }

  function _renderSidebarChats() {
    const el = document.getElementById('side-ships');
    if (!el || typeof ChatStore === 'undefined') return;
    if (_renaming && el.querySelector('.side-rename')) return; // redraws after the rename
    const projects = ChatStore.projects();
    const loose = ChatStore.chats(null);
    _chatListShown = _chatListKey();
    const refocus = _menuFocus('project') || _menuFocus('chat');
    const onConductor = !!_menuFocus('conductor');
    _closeShipMenu();
    el.innerHTML = `${_conductorLinkHTML()}
      <section class="side-group${_folded('projects') ? '' : ' is-open'}" aria-labelledby="side-group-projects">
        ${_groupHdr('projects', Terminology.named('project', true), { add: { kind: 'project', label: 'New ' + Terminology.named('project').toLowerCase() } })}
        <div class="side-group-list" id="side-group-projects-list"${_folded('projects') ? ' hidden' : ''}>
        ${projects.map(p => _projectRowHTML(p, false) + ChatStore.chats(p.id).map(c => _chatRowHTML(c, true)).join('')).join('')}
        ${projects.length ? '' : `<p class="side-empty">No ${Utils.esc(Terminology.named('project', true).toLowerCase())} yet</p>`}
        </div>
      </section>
      <section class="side-group${_folded('chats') ? '' : ' is-open'}" aria-labelledby="side-group-chats">
        ${_groupHdr('chats', Terminology.named('chat', true), { add: { kind: 'chat', label: 'New ' + Terminology.named('chat').toLowerCase() } })}
        <div class="side-group-list" id="side-group-chats-list"${_folded('chats') ? ' hidden' : ''}>
        ${loose.map(c => _chatRowHTML(c, false)).join('')}
        ${loose.length ? '' : `<p class="side-empty">No ${Utils.esc(Terminology.named('chat', true).toLowerCase())} yet</p>`}
        </div>
      </section>${_archivedHTML()}`;
    if (refocus) el.querySelector(`.side-ship-more[data-project="${CSS.escape(refocus)}"], .side-ship-more[data-chat="${CSS.escape(refocus)}"]`)?.focus();
    if (onConductor) el.querySelector('.side-ship-more[data-conductor]')?.focus();
    el.querySelectorAll('.side-group-toggle').forEach(t => t.addEventListener('click', () => {
      const id = t.dataset.group;
      _setFolded(id, !_folded(id));
      _renderSidebarChats();
      el.querySelector(`.side-group-toggle[data-group="${id}"]`)?.focus();
    }));
    if (typeof Router !== 'undefined' && Router.syncNav) Router.syncNav();
    if (_renaming) _startRename(_renaming.kind, _renaming.id);
  }

  function _startRename(kind, id) {
    const row = document.querySelector(`#side-ships [data-row="${kind}:${CSS.escape(id)}"]`);
    const conductor = kind === 'conductor' && typeof Conductor !== 'undefined';
    const item = conductor ? {} : kind === 'project' ? ChatStore.project(id) : ChatStore.chat(id);
    if (!row || !item) { _renaming = null; return; }
    _renaming = { kind, id };
    // In a closed sidebar the box is out of sight and can't take the cursor
    // (New project on the chat page starts a naming there). It opens for the
    // naming and closes after it.
    const side = document.getElementById('app-sidebar');
    const opened = !!side && !side.classList.contains('open');
    if (opened) side.classList.add('open');
    row.classList.add('is-renaming');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'side-rename';
    input.maxLength = conductor ? ChatStore.CONDUCTOR_NAME_MAX : kind === 'project' ? ChatStore.NAME_MAX : ChatStore.TITLE_MAX;
    input.value = conductor ? Conductor.name() : kind === 'project' ? item.name : (item.title || '');
    input.setAttribute('aria-label', conductor ? 'Name' : kind === 'project' ? 'Project name' : 'Chat name');
    row.insertBefore(input, row.firstChild);
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      _renaming = null;
      if (save) {
        // The conductor keeps a name only when it differs from the theme's:
        // left as it was, or emptied, it goes on following the theme.
        if (conductor) { const v = input.value.trim(); Conductor.rename(v === (Conductor.themeName() || Conductor.DEFAULT) ? '' : v); }
        else if (kind === 'project') ChatStore.renameProject(id, input.value);
        else ChatStore.renameChat(id, input.value);
      }
      _renderSidebarChats();
      document.querySelector(`#side-ships .side-ship-more[data-${kind}="${CSS.escape(id)}"]`)?.focus();
      if (opened) side.classList.remove('open');
    };
    input.addEventListener('keydown', (e) => {
      if (Utils.composing(e)) return;
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.focus();
    input.select();
    // A box nobody can type in would hold the list as it is for good.
    if (document.activeElement !== input) finish(false);
  }

  async function _chatAction(kind, act, id) {
    if (kind === 'conductor') {
      if (act === 'rename') _startRename('conductor', id);
      else if (act === 'reset' && typeof Conductor !== 'undefined') Conductor.rename('');
      else if (act === 'delete') {
        const own = ChatStore.conductorChat(false);
        if (own && await Confirm.ask({ title: `Delete the conversation with ${Conductor.name()}?`, message: "Your chats and its notes about you stay. This can't be undone.", confirm: 'Delete', danger: true })) ChatStore.deleteChat(own.id);
      }
      return;
    }
    if (kind === 'project') {
      const p = ChatStore.project(id);
      if (!p) return;
      if (act === 'new-chat') NiceChatView.newChat(id);
      else if (act === 'rename') _startRename('project', id);
      else if (act === 'archive') ChatStore.archiveProject(id, true);
      else if (act === 'unarchive') ChatStore.archiveProject(id, false);
      else if (act === 'delete') {
        const n = ChatStore.chats(undefined).concat(ChatStore.archived().chats).filter(c => c.project_id === id).length;
        const also = n ? ` Its ${n === 1 ? 'chat goes' : n + ' chats go'} with it.` : '';
        if (await Confirm.ask({ title: `Delete the project "${p.name}"?`, message: `${also.trim()} This can't be undone.`.trim(), confirm: 'Delete', danger: true })) ChatStore.deleteProject(id);
      }
    } else {
      const c = ChatStore.chat(id);
      if (!c) return;
      if (act === 'rename') _startRename('chat', id);
      else if (act === 'archive') ChatStore.archiveChat(id, true);
      else if (act === 'unarchive') ChatStore.archiveChat(id, false);
      else if (act === 'delete' && await Confirm.ask({ title: `Delete the chat "${c.title || 'New chat'}"?`, message: "This can't be undone.", confirm: 'Delete', danger: true })) ChatStore.deleteChat(id);
    }
  }

  /* ── Sidebar in Code: the desktop app's recent folders ──
     Code works on a folder, not a project, so while it is open the list
     shows the folders it has opened, newest first, the open one marked.
     The desktop app keeps the list and opens an entry only by its id, so
     the page never hands it a path. Links carry a query so Router leaves
     their highlighting to this module. */
  let _folderSeq = 0;
  let _currentFolder = null;

  async function _renderSidebarFolders() {
    const el = document.getElementById('side-ships');
    if (!el) return;
    const seq = ++_folderSeq;
    const host = window.NiceDesktop && window.NiceDesktop.code;
    let folders = [];
    if (host && host.recent) { try { folders = await host.recent(); } catch { folders = []; } }
    if (seq !== _folderSeq || !_onCodeRoute()) return;
    const esc = Utils.esc;
    // Folder names and paths come from disk, where a name may hold quotes.
    const attr = Utils.escAttr;
    const refocus = _menuFocus('folder');
    _closeShipMenu();
    el.innerHTML = `
      ${folders.map(f => `<div class="side-ship-row">
          <a href="#/code?folder=${encodeURIComponent(f.id)}" class="side-link side-folder" data-folder="${attr(f.id)}" title="${attr(f.root)}">
            <b class="side-ship-mark" aria-hidden="true">${esc(Utils.initials(f.name))}</b>
            <span>${esc(f.name)}</span>
          </a>
          <button type="button" class="side-ship-more" data-folder="${attr(f.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${attr(f.name + ' options')}">
            <svg class="icon icon-sm" fill="currentColor" aria-hidden="true"><use href="#icon-more"/></svg>
          </button>
        </div>`).join('')}
      ${host ? `<a href="#/code?open=folder" class="side-link side-ship-new side-folder-open" title="Open folder">
        <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><use href="#icon-plus"/></svg>
        <span>Open folder</span>
      </a>` : '<p class="side-empty">Your folders show here in the desktop app</p>'}`;
    _currentFolder = (folders.find(f => f.current) || {}).id || null;
    _highlightSidebarFolder();
    if (refocus) el.querySelector(`.side-ship-more[data-folder="${CSS.escape(refocus)}"]`)?.focus();
  }

  // Router clears links that carry a query on every route change, so the
  // open folder is marked again on nice:navsync, as the projects are.
  function _highlightSidebarFolder() {
    document.querySelectorAll('#side-ships .side-folder').forEach(a => {
      const on = _onCodeRoute() && a.dataset.folder === _currentFolder;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  /* ── The menu behind a sidebar row's dot button ──
     One menu element, moved beside whichever button opened it: a NICE
     project or chat, or a Code folder. */
  let _shipMenu = null;
  let _shipMenuBtn = null;

  // The id of the row whose menu holds focus, when it is of this kind, so a
  // redraw can put focus back on that row's new button.
  const _menuFocus = (kind) => (_shipMenu && _shipMenu.dataset.kind === kind && _shipMenu.contains(document.activeElement)) ? _shipMenu.dataset.id : null;

  function _shipMenuEl() {
    if (_shipMenu) return _shipMenu;
    _shipMenu = document.createElement('div');
    _shipMenu.className = 'side-popover side-ship-menu';
    _shipMenu.id = 'side-ship-menu';
    _shipMenu.setAttribute('role', 'menu');
    document.body.appendChild(_shipMenu);
    _shipMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-act]');
      if (!item) return;
      const { id, kind } = _shipMenu.dataset;
      _closeShipMenu();
      if (kind === 'folder') _folderAction(item.dataset.act, id);
      else _chatAction(kind, item.dataset.act, id);
    });
    _shipMenu.addEventListener('keydown', (e) => {
      const items = [..._shipMenu.querySelectorAll('[role="menuitem"]')];
      const at = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); const btn = _shipMenuBtn; _closeShipMenu(); btn?.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
      // Back on the button first, so Tab carries on from the row, not from
      // the end of the page where the menu lives.
      else if (e.key === 'Tab') { const btn = _shipMenuBtn; _closeShipMenu(); btn?.focus(); }
    });
    return _shipMenu;
  }

  function _openShipMenu(btn) {
    const menu = _shipMenuEl();
    const icon = (name) => `<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
    const item = (act, ic, label) => `<button type="button" class="side-popover-item" role="menuitem" data-act="${act}">${icon(ic)}<span>${Utils.esc(label)}</span></button>`;
    const divider = '<div class="side-divider" role="separator"></div>';
    if (btn.dataset.project || btn.dataset.chat) {
      const kind = btn.dataset.project ? 'project' : 'chat';
      const id = btn.dataset[kind];
      const entry = kind === 'project' ? ChatStore.project(id) : ChatStore.chat(id);
      if (!entry) return;
      const name = kind === 'project' ? entry.name : (entry.title || 'New chat');
      menu.dataset.kind = kind;
      menu.dataset.id = id;
      menu.setAttribute('aria-label', `${name} options`);
      menu.innerHTML = btn.dataset.archived
        ? item('unarchive', 'unarchive', 'Unarchive') + divider + item('delete', 'x', 'Delete')
        : (kind === 'project' ? item('new-chat', 'plus', 'New chat') : '')
          + item('rename', 'edit', 'Rename') + item('archive', 'archive', 'Archive') + divider + item('delete', 'x', 'Delete');
    } else if (btn.dataset.conductor && typeof Conductor !== 'undefined') {
      const usual = Conductor.themeName() || Conductor.DEFAULT;
      const own = ChatStore.conductorChat(false);
      menu.dataset.kind = 'conductor';
      menu.dataset.id = btn.dataset.conductor;
      menu.setAttribute('aria-label', `${Conductor.name()} options`);
      menu.innerHTML = item('rename', 'edit', 'Rename')
        + (Conductor.customName() ? item('reset', 'x', `Go back to ${usual}`) : '')
        + (own && ChatStore.messages(own.id).length ? divider + item('delete', 'x', 'Delete conversation') : '');
    } else if (btn.dataset.folder) {
      const id = btn.dataset.folder;
      const name = btn.closest('.side-ship-row')?.querySelector('.side-folder span')?.textContent || 'Folder';
      menu.dataset.kind = 'folder';
      menu.dataset.id = id;
      menu.setAttribute('aria-label', `${name} options`);
      menu.innerHTML = item('reveal', 'folder', window.NiceDesktop?.platform === 'darwin' ? 'Show in Finder' : 'Show in folder')
        + divider + item('forget', 'x', 'Remove from list');
    } else return;
    if (_shipMenuBtn) _shipMenuBtn.setAttribute('aria-expanded', 'false');
    _shipMenuBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    btn.closest('.side-ship-row')?.classList.add('menu-open');
    menu.classList.add('open');
    const r = btn.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = r.bottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : below;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.querySelector('[role="menuitem"]')?.focus();
  }

  function _closeShipMenu() {
    if (!_shipMenu || !_shipMenu.classList.contains('open')) return;
    _shipMenu.classList.remove('open');
    if (_shipMenuBtn) {
      _shipMenuBtn.setAttribute('aria-expanded', 'false');
      _shipMenuBtn.closest('.side-ship-row')?.classList.remove('menu-open');
    }
    _shipMenuBtn = null;
  }

  async function _folderAction(act, id) {
    const host = window.NiceDesktop && window.NiceDesktop.code;
    if (!host) return;
    try {
      if (act === 'reveal') await host.revealRecent(id);
      else if (act === 'forget') { await host.forgetRecent(id); _renderSidebarShips(); }
    } catch (e) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Could not do that', message: e.message || String(e), type: 'error' });
      _renderSidebarShips();
    }
  }

  function _initSidebarShips() {
    const list = document.getElementById('side-ships');
    list?.addEventListener('click', (e) => {
      const btn = e.target.closest('.side-ship-more');
      if (btn) {
        e.preventDefault();
        if (_shipMenuBtn === btn) _closeShipMenu();
        else _openShipMenu(btn);
        return;
      }
      const add = e.target.closest('.side-group-add');
      if (add) {
        if (add.dataset.new === 'project') NiceChatView.newProject();
        else NiceChatView.newChat(null);
        return;
      }
      // Folder links never navigate: Code is already open, and the folder
      // opens through CodeView so the conversation resets with it.
      const folder = e.target.closest('.side-folder, .side-folder-open');
      if (!folder || typeof CodeView === 'undefined') return;
      e.preventDefault();
      if (folder.classList.contains('side-folder-open')) CodeView.openFolder();
      else if (!folder.classList.contains('active')) CodeView.openRecent(folder.dataset.folder);
    });
    document.addEventListener('nice:code-folder', _renderSidebarShips);
    if (typeof ChatStore !== 'undefined') {
      // Replies landing change no row, so they leave the list (and an open
      // row menu) alone; a new chat, a title, a rename or a delete redraws.
      document.addEventListener(ChatStore.EVENT, () => { if (_sidebarMode === 'nice' && _chatListKey() !== _chatListShown) _renderSidebarChats(); });
      document.addEventListener('nice:chat-rename', (e) => {
        const d = e.detail || {};
        if (_sidebarMode !== 'nice' || !d.id) return;
        _renaming = { kind: d.kind, id: d.id };
        if (d.kind === 'project') _setFolded('projects', false);
        _renderSidebarChats();
      });
    }
    window.addEventListener('hashchange', () => { if (_modeOf() !== _sidebarMode) _renderSidebarShips(); });
    // The voice button is no row, so the router does not mark it: it is lit while its screen is open.
    window.addEventListener('nice:navsync', (e) => {
      const on = !!(e.detail && e.detail.path === '/voice');
      const b = document.querySelector('#side-ships .side-voice');
      if (b) { b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    });
    list?.addEventListener('scroll', _closeShipMenu, { passive: true });
    document.addEventListener('pointerdown', (e) => {
      if (!_shipMenuBtn) return;
      if (e.target.closest('#side-ship-menu') || e.target.closest('.side-ship-more') === _shipMenuBtn) return;
      _closeShipMenu();
    });
    window.addEventListener('resize', _closeShipMenu);
    const sidebar = document.querySelector('.app-sidebar');
    if (sidebar) new MutationObserver(_closeShipMenu).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('hashchange', _closeShipMenu);
    _renderSidebarShips();
    State.on('user', _renderSidebarShips);
    document.addEventListener('nice:theme-change', _renderSidebarShips);
    window.addEventListener('nice:navsync', _highlightSidebarFolder);
  }

  /* ── Mobile swipe gesture for sidebar ── */
  function _initSwipeGesture(sidebar, overlay) {
    if (!sidebar || !overlay) return;

    let _touchStartX = 0;
    let _touchStartY = 0;
    let _tracking = false;
    const SWIPE_THRESHOLD = 50;
    const EDGE_ZONE = 30; // px from left edge to trigger open

    document.addEventListener('touchstart', (e) => {
      _touchStartX = e.touches[0].clientX;
      _touchStartY = e.touches[0].clientY;
      // Only track if starting from left edge (for open) or sidebar is open (for close)
      _tracking = (_touchStartX <= EDGE_ZONE) || sidebar.classList.contains('open');
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!_tracking || window.innerWidth > 768) return;
      _tracking = false;

      const touchEndX = e.changedTouches[0].clientX;
      const touchEndY = e.changedTouches[0].clientY;
      const deltaX = touchEndX - _touchStartX;
      const deltaY = Math.abs(touchEndY - _touchStartY);

      // Only register horizontal swipes (deltaX > deltaY)
      if (deltaY > Math.abs(deltaX)) return;

      if (deltaX > SWIPE_THRESHOLD && _touchStartX <= EDGE_ZONE && !sidebar.classList.contains('open')) {
        // Swipe right from edge → open
        sidebar.classList.add('open');
      } else if (deltaX < -SWIPE_THRESHOLD && sidebar.classList.contains('open')) {
        // Swipe left → close
        sidebar.classList.remove('open');
      }
    }, { passive: true });
  }

  /* ── Header user info (Name) ── */
  let _planUserId = null;   // the account whose subscription has finished loading
  document.addEventListener('nice:subscription-change', (e) => {
    _planUserId = e.detail?.userId || null;
    _updateHeaderUser();
  });

  function _updateHeaderUser() {
    const user = State.get('user');
    const nameEl = document.getElementById('hdr-username');
    if (!nameEl) return;
    const meta = user?.user_metadata || {};
    const name = String(meta.display_name || user?.email?.split('@')[0] || '');
    nameEl.textContent = name || Terminology.label('account');

    // The plan shows only once this account's subscription has loaded, so it
    // never reads "Free" for a paying user or carries over from another account.
    const planEl = document.getElementById('side-account-plan');
    if (planEl) {
      // No plans since 2026-12-03: the menu's Credit row shows the balance.
      planEl.textContent = '';
      planEl.hidden = true;
    }
    const idEl = document.getElementById('side-menu-id');
    if (idEl) idEl.textContent = user?.email || 'Sign in';
    const logout = document.getElementById('btn-logout');
    if (logout) logout.hidden = !user;

    // Photo if there is one, else the first letter of the name, else the outline icon.
    const avatar = document.getElementById('hdr-user');
    if (avatar) {
      const url = user ? (meta.avatar_url || localStorage.getItem(Utils.KEYS.avatarUrl) || '') : '';
      const letter = () => {
        if (name) avatar.textContent = (Array.from(name)[0] || '').toUpperCase();
        else avatar.innerHTML = '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-profile"/></svg>';
      };
      avatar.textContent = '';
      if (url) {
        const img = document.createElement('img');
        img.alt = '';
        // An expired or broken photo falls back to the letter, unless a newer render replaced it.
        img.onerror = () => { if (img.isConnected) letter(); };
        img.src = url;
        avatar.appendChild(img);
      } else {
        letter();
      }
    }
  }

  /* ── Scroll to top on navigation ── */
  function _initScrollToTop() {
    window.addEventListener('hashchange', () => {
      const main = document.querySelector('.app-main');
      if (main) main.scrollTo({ top: 0, behavior: 'instant' });
    });
  }

  /* ── Shell buttons ── */
  function _initShellButtons() {
    // Auth modal close (replaces inline onclick)
    const authClose = document.getElementById('auth-modal-close-btn');
    if (authClose) authClose.addEventListener('click', () => NICE.closeModal('modal-auth'));

    // The skip link. Followed as a link, its "#app-view" would be read by
    // the router as a page that does not exist; move focus to the page.
    const skip = document.querySelector('.skip-to-content');
    const view = document.getElementById('app-view');
    if (skip && view) {
      skip.addEventListener('click', (e) => {
        e.preventDefault();
        if (!view.hasAttribute('tabindex')) view.setAttribute('tabindex', '-1');
        view.focus();
      });
    }
  }

  /**
   * Signs out and reloads. The NICE chat keeps each account's chats apart
   * (ChatStore), so nothing needs wiping here. Only
   * this device signs out unless { scope: 'global' } asks to end every session
   * on the account (Settings → Sign out of all devices).
   */
  async function signOut({ scope = 'local' } = {}) {
    // Asked for here, and the page reloads: the listener below has nothing
    // to tell the user.
    _askedOut = true;
    try {
      if (typeof SB !== 'undefined') await SB.auth.signOut({ scope });
    } catch (err) {
      // The flag still up: the listener heard no SIGNED_OUT, so the failure
      // ended nothing (every device's sign-out keeps the session until the
      // server answers). Taken down: the session did end. With no connection
      // the client drops this device's session first and only then fails to
      // tell the server. The account is out, so reload like any sign-out;
      // throwing here left an emptied page with nothing said.
      if (_askedOut) {
        _askedOut = false;
        throw err;
      }
    }
    window.location.reload();
  }
  // Up while the page itself is signing out. The auth listener takes it down
  // when it hears SIGNED_OUT.
  let _askedOut = false;

  /* Whether an auth event is someone signing in just now, which lands on the
     chat, or the client repeating itself about an account the page already
     has. The client says SIGNED_IN again each time the window is shown, at
     start-up for a stored session, and in every tab when one tab hears it;
     none of those may move the page. `known` is the account the page already
     counts as in. `restored` says the page started with its session stored,
     not handed back in the address. Returns { land, known }. */
  function _signInStep({ event, user, known, restored, sawInitial }) {
    if (!user) return { land: false, known: null };
    if (user.id === known) return { land: false, known };
    if (event === 'SIGNED_IN') {
      // Start-up: the stored session, announced before INITIAL_SESSION.
      if (restored && !sawInitial) return { land: false, known: user.id };
      return { land: true, known: user.id };
    }
    // A sign-in handed back in the address is reported in INITIAL_SESSION
    // first; its SIGNED_IN follows, and that is the one that lands.
    if (event === 'INITIAL_SESSION' && !restored) return { land: false, known };
    return { land: false, known: user.id };
  }

  /* ── Auth state listener ── */
  function _initAuth() {
    const _isDevMode = location.hostname === 'localhost' || location.hostname === '127.0.0.1';

    // Ephemeral session: if "Remember me" was unchecked, sign out on new browser session
    if (localStorage.getItem(Utils.KEYS.ephemeralSession) === '1' && !sessionStorage.getItem(Utils.KEYS.ephemeralSession)) {
      localStorage.removeItem(Utils.KEYS.ephemeralSession);
      // The page's own doing, like signOut above, so the listener keeps
      // quiet: the client can show the stored account for a moment first,
      // and the "You are signed out" toast would greet the launch. The
      // client reports before this call settles; after that the quiet is
      // over, whether or not anything ended.
      _askedOut = true;
      SB.auth.signOut().catch(() => {}).then(() => { _askedOut = false; });
    }

    // Loads the signed-in account's MCP connections into State up front (the
    // Mission Composer and agents read them before Integrations is ever
    // opened) and drops them when the account changes.
    if (typeof McpBridge !== 'undefined') McpBridge.watchAccount();

    // An account with two-step sign-in stays out until its code is given
    // (TwoStep.gate). Holding back an account that was already in also stops
    // what was streaming for it.
    const twoStep = typeof TwoStep !== 'undefined';
    const hold = () => {
      if (State.get('user')) _teardownAccount();
      State.set('user', null);
      known = null;
    };
    if (twoStep) TwoStep.onSignOut(() => signOut().catch(() => window.location.reload()));

    // What _signInStep goes by. Read before listening: the client stores a
    // sign-in that came back in the address (#access_token=…) and clears
    // the address at any moment after.
    let known = null;
    let sawInitial = false;
    const restored = Utils.hasAuthSession() && !/[#&?]access_token=/.test(location.href);

    SB.auth.onAuthChange((user, session, event) => {
      if (event === 'INITIAL_SESSION') sawInitial = true;
      if (twoStep) {
        const g = TwoStep.gate(user ? session : null, event);
        if (g.hold) { hold(); return; }
        event = g.event;
      }
      const before = State.get('user');
      const step = _signInStep({ event, user, known, restored, sawInitial });
      known = step.known;
      State.set('user', user);
      if (user) {
        // Send the user back to where they were before signing in, if a
        // stashed return path is present. Only on a fresh sign-in event —
        // INITIAL_SESSION on page load should leave the current route
        // alone (otherwise a refresh on #/bridge would yank back to a
        // stale stash from a prior session).
        if (step.land) {
          // Fresh sign-in lands on the NICE chat. Only honor a stashed return
          // when it's a real content destination worth deep-linking back to
          // (a chat, a project). Utility pages (Settings / Security / Profile /
          // Wallet / Theme editor) are a poor place to land right after
          // signing in, so they fall back to the chat. (Only a sign-in made
          // just now gets here; _signInStep turns away the client's repeats,
          // which used to throw the user onto a new chat each time the window
          // was shown again.)
          const ret = _authPopReturn();
          const utility = /^#\/(settings|security|profile|billing|usage|wallet|theme-editor)\b/;
          const dest = (ret && !utility.test(ret)) ? ret : '#/';
          if (location.hash !== dest) location.hash = dest;
        }
        _loadTokenBalance(user);
        _loadAdminFlag(user);
        // Load subscription + auto-enable entitled models. Settings view
        // also calls this, but the app needs it up front so the prompt
        // panel's model dropdown populates with the user's paid-tier
        // models the moment they land on any view.
        if (typeof Subscription !== 'undefined' && Subscription.init) {
          Subscription.init().catch(() => {}).then(() => document.dispatchEvent(new CustomEvent('nice:subscription-change', { detail: { userId: user.id } })));
        }
        if (typeof Notify !== 'undefined') Notify.subscribePush().catch(() => {});
        // Hydrate the notification store from Supabase so the Alerts page and
        // PWA badge survive a reload (the store was previously session-only).
        if (typeof Notify !== 'undefined' && Notify.load) Notify.load(user);
      } else {
        _teardownAccount();
        // Signed out from somewhere else (all devices, a changed password, a
        // session the server no longer takes): the chats leave the sidebar,
        // and with nothing said that reads as chats lost. Say what happened,
        // in the sign-in window.
        if (event === 'SIGNED_OUT') {
          if (before && !_askedOut) {
            State.set('guestMode', true);
            if (typeof AuthModal !== 'undefined') AuthModal.open('You are signed out. Sign in again to see your chats.', { show: true });
          }
          _askedOut = false;
        }
      }
      // Handle session expiry — prompt re-login
      if (event === 'TOKEN_REFRESHED' && !user) {
        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Session Expired', message: 'Please sign in again to continue.', type: 'warning' });
        }
        if (typeof AuthModal !== 'undefined') AuthModal.open('Your session expired. Please sign in again.', { show: true });
      }
      if (typeof AuditLog !== 'undefined') {
        AuditLog.log('auth', { description: user ? 'Signed in as ' + (user.email || 'user') : 'Signed out' });
      }
    });

    // The one-time training-data consent ask (ConsentPrompt.init) is off:
    // its wording covers missions, which La Forge does not have. Settings
    // shows the toggle only to someone who already opted in.

    // Check initial session
    // The stored session can be older than the account: two-step sign-in
    // may have been turned on elsewhere. Check again with the fresh user; a
    // session that cannot be read counts as one without its code.
    // Only the server saying the session is no good signs the account out
    // here: opened offline, or with the server failing, the account kept on
    // this device stays in, and is checked again once the device is back
    // online.
    const check = () => (SB.auth.checkUser ? SB.auth.checkUser() : SB.auth.getUser().then(user => ({ user, reachable: true })));
    const settle = async ({ user, reachable }) => {
      if (user && twoStep) {
        const session = await SB.auth.getSession();
        if (TwoStep.gate(Object.assign({}, session || {}, { user }), 'INITIAL_SESSION').hold) { hold(); return; }
      }
      if (!reachable) {
        const listen = () => { window.removeEventListener('online', listen); check().then(settle).catch(() => {}); };
        window.addEventListener('online', listen);
        // The client may already have shown the stored account; this only
        // keeps it, never puts one in place of another.
        const now = State.get('user');
        if (!user || (now && now.id !== user.id)) return;
        if (now) return;
      }
      State.set('user', user);
      if (user) { _loadTokenBalance(user); _loadAdminFlag(user); }
    };
    check().then(settle).catch(() => {
      State.set('user', null);
    });
  }

  /* ── Admin Flag ──
     Calls the is_admin() RPC and attaches the boolean to the user object
     in State. Any admin-gated UI
     should treat a missing flag as "not admin" and let the server-side
     RPC reject if someone forges the flag. */
  async function _loadAdminFlag(user) {
    if (!user || !SB.isReady()) return;
    try {
      const { data } = await SB.client.rpc('is_admin');
      const flag = data === true;
      const current = State.get('user');
      if (current && current.id === user.id) {
        State.set('user', Object.assign({}, current, { is_admin: flag }));
      }
    } catch (err) {
      // RPC missing (pre-C3.5 DBs) should not block the app — flag stays
      // undefined, admin surfaces stay hidden, non-admin UX is the default.
      console.warn('[NICE] Admin flag lookup failed:', err?.message);
    }
  }

  /* ── Admin-only sidebar links ──
     Elements marked .admin-only are `hidden` by default. We flip them
     visible when State.user carries is_admin=true, and revert on sign-out
     or revocation. Sidebar is the only admin-only surface for v1; if more
     admin links appear the same class makes them all pick up the toggle. */
  function _initAdminSurfaces() {
    const apply = (user) => {
      const show = !!(user && user.is_admin);
      document.querySelectorAll('.admin-only').forEach(el => {
        if (show) el.removeAttribute('hidden');
        else      el.setAttribute('hidden', '');
      });
    };
    apply(State.get('user'));
    State.on('user', apply);
  }

  /* ── Token Balance ── */
  let _tokenBalanceSub = null;

  // Stops what streams for an account once it is out: notifications and
  // the token balance. The service worker also drops the API answers it
  // kept for reading offline (sw.js files them under the account).
  function _teardownAccount() {
    if (typeof Notify !== 'undefined' && Notify.teardownRealtime) Notify.teardownRealtime();
    if (_tokenBalanceSub) {
      try { SB.client.removeChannel(_tokenBalanceSub); } catch { /* already gone */ }
      _tokenBalanceSub = null;
    }
    State.set('token_balance', null);
    State.set('credit_usage', null);
    clearTimeout(_usageTimer);
    _usageSeq++; // a read still in flight belongs to the old account
    try {
      const sw = typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller;
      if (sw) sw.postMessage({ type: 'FORGET_ACCOUNT_DATA' });
    } catch { /* the worker is gone: nothing to tell */ }
  }

  /* The last 30 days of spend (TokenConfig.summarizeUsage of the
     credit_transactions 'charge' rows): text tokens in and out, dollars,
     replies and the newest reply's model, for the account menu and the
     Credit header. Read again a moment after the balance moves. */
  const USAGE_DAYS = 30;
  let _usageTimer = 0;
  let _usageSeq = 0;
  async function _loadCreditUsage(user) {
    if (!user || !SB.isReady() || typeof TokenConfig === 'undefined' || !TokenConfig.summarizeUsage) return;
    const seq = ++_usageSeq;
    const since = new Date(Date.now() - USAGE_DAYS * 86400000).toISOString();
    const rows = [];
    try {
      for (let page = 0; page < 20; page++) {
        const { data, error } = await SB.client.from('credit_transactions')
          .select('type, model, tokens_in, tokens_out, amount_micros, created_at')
          .eq('type', 'charge').gte('created_at', since)
          .order('created_at', { ascending: false })
          .range(page * 1000, page * 1000 + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
    } catch (err) {
      console.warn('[NICE] Failed to load credit usage:', err.message);
      return;
    }
    // A later read has started (or the account changed): this one is stale.
    if (seq !== _usageSeq || (State.get('user') || {}).id !== user.id) return;
    State.set('credit_usage', TokenConfig.summarizeUsage(rows));
  }
  function _reloadCreditUsageSoon() {
    const user = State.get('user');
    if (!user) return;
    clearTimeout(_usageTimer);
    _usageTimer = setTimeout(() => _loadCreditUsage(user), 2000);
  }

  let _usageUser = null;
  async function _loadTokenBalance(user) {
    if (!user || !SB.isReady()) return;
    // Another account's usage must not price this one's balance meanwhile.
    if (_usageUser !== user.id) {
      State.set('credit_usage', null);
      clearTimeout(_usageTimer);
      // The balance feed listens for one account only.
      if (_tokenBalanceSub) {
        try { SB.client.removeChannel(_tokenBalanceSub); } catch { /* already gone */ }
        _tokenBalanceSub = null;
      }
      _usageUser = user.id;
    }
    _loadCreditUsage(user);
    try {
      // The dollar balance (billing by real tokens): { balance_micros,
      // held_micros }. A user who never bought credit has no row; the
      // realtime subscription below fills State when a purchase creates it,
      // and a missing row reads as $0.00 (TokenConfig.availableMicros).
      const { data } = await SB.client
        .from('credit_balances')
        .select('balance_micros, held_micros, lifetime_purchased_micros, updated_at')
        .eq('user_id', user.id)
        .maybeSingle();
      // The account may have been held back for its code meanwhile.
      if ((State.get('user') || {}).id !== user.id) return;
      if (data) State.set('token_balance', data);
    } catch (err) {
      console.warn('[NICE] Failed to load token balance:', err.message);
    }

    // Subscribe to realtime balance updates (e.g. after Stripe webhook credits)
    if (!_tokenBalanceSub) {
      _tokenBalanceSub = SB.client
        .channel('credit-balance')
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'credit_balances',
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          // A deleted row (the account going) clears the balance, not $0.00.
          if (payload.eventType === 'DELETE') State.set('token_balance', null);
          else if (payload.new) State.set('token_balance', payload.new);
          // A reply was charged, or credit added: the 30-day usage moves too.
          _reloadCreditUsageSoon();
        })
        .subscribe();
    }
  }

  /* ── Register routes ── */
  function _initRoutes() {
    // Screens reached only by their own address. On laforgeos.com each
    // ships apart from the app's script and loads when first opened
    // (LazyViews; build.js's LAZY lists them). Each `get` names its view.
    const lazy = (name, title, get) => (typeof LazyViews !== 'undefined' ? LazyViews.view(name, title, get) : get());
    Router.on('/', NiceChatView);                    // NICE: start a chat
    Router.on('/project/:id', NiceChatView);         // A NICE project: its chats, start one in it
    Router.on('/chat/:id', NiceChatView);            // One NICE chat
    Router.on('/nice', NiceChatView);                // The conductor: NICE, or the name it was given
    if (typeof SharedChatView !== 'undefined') Router.on('/shared/:data', SharedChatView); // A chat shared by link (ChatShare)
    if (typeof VoiceView !== 'undefined') Router.on('/voice', VoiceView); // A spoken conversation with it
    // Code: one agent on a folder (desktop app). In the iPhone and iPad
    // app, Code is the remote for Code on the user's computer.
    const appRemote = typeof RemoteView !== 'undefined' && typeof NativeApp !== 'undefined' && NativeApp.isApp();
    Router.on('/code', appRemote ? RemoteView : CodeView);
    if (typeof RemoteView !== 'undefined') Router.on('/remote', RemoteView); // Remote: pair a phone, or work a paired computer
    Router.on('/connections', ConnectionsView);      // Connectors (old ?tab=models links move on to Models)
    Router.on('/scheduled', lazy('ScheduledView', 'Scheduled', () => typeof ScheduledView !== 'undefined' ? ScheduledView : null)); // Scheduled chats (ChatSchedules)
    Router.on('/models', lazy('VaultView', 'Models', () => typeof VaultView !== 'undefined' ? VaultView : null)); // Models
    const themes = lazy('ThemesView', 'Themes', () => typeof ThemesView !== 'undefined' ? ThemesView : null);
    Router.on('/themes', themes);                                           // Themes (was a pop-up in the sidebar)
    Router.on('/themes/:tab', themes);                                      // library, or waiting for who accepts them
    // Old names, so OAuth returns and saved links land.
    Router.on('/integrations', { title: 'Connectors', render: () => { location.replace('#/connections'); } });
    Router.on('/vault', { title: 'Models', render: () => { location.replace('#/models'); } });
    Router.on('/security', lazy('SecurityView', 'Security', () => typeof SecurityView !== 'undefined' ? SecurityView : null));
    Router.on('/profile', lazy('ProfileView', 'Profile', () => typeof ProfileView !== 'undefined' ? ProfileView : null));
    Router.on('/alerts', lazy('AlertsView', 'Alerts', () => typeof AlertsView !== 'undefined' ? AlertsView : null));
    Router.on('/settings', lazy('SettingsView', 'Settings', () => typeof SettingsView !== 'undefined' ? SettingsView : null));
    Router.on('/billing', WalletView);               // Credit (the address is where Stripe returns to)
    Router.on('/usage', lazy('UsageView', 'Usage', () => typeof UsageView !== 'undefined' ? UsageView : null)); // Usage
    Router.on('/wallet', { title: 'Credit', render: () => { location.replace('#/billing'); } });
    // The Theme Editor: what to start from, then a theme (one of ours to copy, or one made before).
    const editor = lazy('ThemeEditorView', 'Theme Editor', () => typeof ThemeEditorView !== 'undefined' ? ThemeEditorView : null);
    Router.on('/theme-editor', editor);
    Router.on('/theme-editor/:id', editor);
    Router.on('/theme-creator', editor);
    Router.on('/docs', lazy('DocsView', 'Documentation', () => typeof DocsView !== 'undefined' ? DocsView : null)); // Documentation ("Documentation" in the account menu)
  }

  /* ── Modal helpers ── */
  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('open');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    _focusTrapCleanup = _trapFocus(modal);
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.remove('open');
    if (_focusTrapCleanup) { _focusTrapCleanup(); _focusTrapCleanup = null; }
  }

  /* ── Service Worker ── */
  /* ── PWA Install Prompt — suppressed, users install via browser menu ── */
  let _deferredInstallPrompt = null;
  function _initPWAInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      _deferredInstallPrompt = e;
    });

    window.addEventListener('appinstalled', () => {
      _deferredInstallPrompt = null;
      if (typeof Notify !== 'undefined') Notify.send({ title: 'La Forge installed', message: 'La Forge is on this device.', type: 'success' });
    });
  }

  // SW update prompt state. A new SW now WAITS instead of stealing control
  // (see sw.js) — we surface a sticky "Reload" toast and only reload once the
  // user accepts, so a deploy never swaps assets under a running session.
  let _updatePrompted = false;
  let _updateAccepted = false;

  // A top banner rather than a toast: the prompt stays up until answered, and
  // a floating toast covered the newest chat message for that whole time.
  // A page that has only just opened, before the user has done anything,
  // has nothing to lose: when it is the only La Forge window, it takes the
  // update right away instead of asking. Other windows still running the
  // old files keep the prompt, and so does a worker too old to answer.
  const _QUIET_UPDATE_MS = 20000;
  const _pageOpenedAt = Date.now();
  let _userActed = false;
  ['pointerdown', 'keydown', 'drop', 'paste', 'input'].forEach(t => window.addEventListener(t, () => { _userActed = true; }, { once: true, capture: true }));

  function _quietUpdate(worker) {
    return new Promise(resolve => {
      if (_userActed || Date.now() - _pageOpenedAt > _QUIET_UPDATE_MS || typeof MessageChannel === 'undefined') { resolve(false); return; }
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(false), 1500);
      ch.port1.onmessage = (e) => {
        clearTimeout(timer);
        resolve(!!(e.data && e.data.alone) && !_userActed);
      };
      try { worker.postMessage({ type: 'ALONE?' }, [ch.port2]); } catch (_) { clearTimeout(timer); resolve(false); }
    });
  }

  function _promptSWUpdate(worker) {
    if (!worker || _updatePrompted) return;
    _updatePrompted = true;
    _quietUpdate(worker).then(alone => {
      if (alone) _applySWUpdate();
      else _showSWUpdateBanner();
    });
  }

  function _showSWUpdateBanner() {
    const banner = document.createElement('div');
    banner.id = 'update-banner';
    banner.className = 'app-banner update-banner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = '<span>A new version of La Forge is ready.</span>'
      + '<button type="button" class="btn btn-xs btn-primary update-banner-reload">Reload</button>'
      + '<button type="button" class="update-banner-dismiss" aria-label="Dismiss">&times;</button>';
    banner.querySelector('.update-banner-reload').addEventListener('click', (e) => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = 'Reloading…';
      _applySWUpdate();
    });
    banner.querySelector('.update-banner-dismiss').addEventListener('click', () => _removeBanner('update-banner'));
    _bannerStack().append(banner);
    _updateBannerHeight();
  }

  /* The desktop app's banner for a newer release (lib/desktop-update.js). */
  function _watchDesktopRelease() {
    DesktopUpdate.watch(window.NiceDesktop, _banners);
  }

  /* Activate the update that is waiting now, not the one the banner was put
     up for: a later deploy replaces that worker, and a message to a replaced
     worker goes nowhere, so Reload did nothing. With none waiting (another
     tab activated it), or if the switch never lands, reload anyway: the page
     fetches its files fresh either way. */
  async function _applySWUpdate() {
    let waiting = null;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      waiting = reg && reg.waiting;
    } catch (_) { /* no registration: reload below */ }
    if (!waiting) { window.location.reload(); return; }
    _updateAccepted = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(() => { if (_updateAccepted) window.location.reload(); }, 3000);
  }

  function _registerSW() {
    if (!('serviceWorker' in navigator)) return;
    // The desktop app serves NICE from its own files; there is nothing to
    // cache. It updates by a new download instead: say when one is out.
    if (window.NiceDesktop && window.NiceDesktop.isDesktop) { _watchDesktopRelease(); return; }

    // Reload exactly once, and only for a user-accepted update — never on the
    // first-install controller claim (which also fires controllerchange).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!_updateAccepted) return;
      _updateAccepted = false; // guard against a reload loop
      window.location.reload();
    });

    navigator.serviceWorker.register('./sw.js')
      .then(async (reg) => {
        // Register periodic sync (12h interval)
        if ('periodicSync' in reg) {
          try {
            await reg.periodicSync.register('nice-sync', { minInterval: 12 * 60 * 60 * 1000 });
          } catch (e) { /* periodic sync not supported or permission denied */ }
        }

        // An update may already be waiting from a previous visit.
        if (reg.waiting && navigator.serviceWorker.controller) _promptSWUpdate(reg.waiting);

        // A new SW found while another one runs = an update. Which kind it
        // is gets read when it is found: Safari can hand the page a first
        // install's states all at once after the worker has already claimed
        // it, so a controller read at 'installed' took a first visit for an
        // update, and the page reloaded itself a moment after it opened.
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          const replacing = !!reg.active && reg.active !== installing;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && replacing && navigator.serviceWorker.controller) {
              _promptSWUpdate(installing);
            }
          });
        });

        // The browser looks for a new version only when a page loads: a
        // window left open for days looks when the person comes back to it.
        let looked = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.hidden || Date.now() - looked < 60 * 60 * 1000) return;
          looked = Date.now();
          reg.update().catch(() => { /* offline: next time */ });
        });

        // Listen for SW messages
        navigator.serviceWorker.addEventListener('message', (e) => {
          if (e.data?.type === 'SYNC_READY' && typeof Notify !== 'undefined') {
            Notify.send({ title: 'Back Online', message: 'Connection restored. Data synced.', type: 'system' });
          }
        });
      })
      .catch(err => {
        console.warn('SW registration failed:', err);
      });
  }

  /* ── localStorage migration ── */
  function _migrateStorage() {
    // Retired model ids: rewrite enabled-model keys to their canonical
    // replacements so every consumer of enabled_models sees current ids
    // without per-consumer aliasing. First shipped for grok-4-1-fast ->
    // grok-4-3 and llama-4-scout -> gpt-oss-120b (both retired upstream
    // 2026). The rewrite itself lives in LLMConfig.canonicalizeEnabledMap.
    try {
      const raw = localStorage.getItem(Utils.KEYS.enabledModels);
      if (raw && typeof LLMConfig !== 'undefined') {
        const { changed, map } = LLMConfig.canonicalizeEnabledMap(JSON.parse(raw));
        if (changed) localStorage.setItem(Utils.KEYS.enabledModels, JSON.stringify(map));
      }
    } catch (_) { /* malformed JSON: leave it, boot proceeds on defaults */ }
  }

  /* ── Realtime Presence ── */
  let _presenceChannel = null;

  function _initPresence() {
    const user = State.get('user');
    if (!user?.id || typeof SB === 'undefined' || !SB.client) return;

    try {
      const displayName = user.user_metadata?.display_name || user.email?.split('@')[0] || Terminology.label('guest');
      _presenceChannel = SB.client.channel('nice-presence', {
        config: { presence: { key: user.id } },
      });

      _presenceChannel
        .on('presence', { event: 'sync' }, () => {
          const state = _presenceChannel.presenceState();
          const users = Object.values(state).flat();
          State.set('onlineUsers', users);
          _updatePresenceUI(users);
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await _presenceChannel.track({
              user_id: user.id,
              display_name: displayName,
              current_view: Utils.loggedPath(),
              online_at: new Date().toISOString(),
            });
          }
        });

      // Update presence on route change
      window.addEventListener('hashchange', () => {
        if (_presenceChannel) {
          _presenceChannel.track({
            user_id: user.id,
            display_name: displayName,
            current_view: Utils.loggedPath(),
            online_at: new Date().toISOString(),
          }).catch(() => {});
        }
      });
    } catch (e) {
      console.warn('[NICE] Presence init failed:', e);
    }
  }

  function _updatePresenceUI(users) {
    const el = document.getElementById('sidebar-presence');
    if (!el) return;
    const currentUser = State.get('user');
    const others = users.filter(u => u.user_id !== currentUser?.id);
    const count = users.length;

    const avatarHTML = others.slice(0, 5).map(u => {
      const initials = (u.display_name || 'U').slice(0, 2).toUpperCase();
      const viewLabel = (u.current_view || '/').replace(/^\//, '') || 'Home';
      return `<span class="presence-avatar" title="${Utils.escAttr((u.display_name || 'User') + ' viewing ' + viewLabel)}" style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--accent);color:var(--bg);font-size:.6rem;font-weight:700;cursor:default">${Utils.esc(initials)}</span>`;
    }).join('');

    el.innerHTML = `
      <div class="presence-indicator">
        <span class="presence-dot"></span>
        <span class="presence-count">${count} online</span>
        ${others.length ? `<div class="presence-avatars" style="display:flex;gap:2px;margin-left:6px">${avatarHTML}${others.length > 5 ? `<span class="presence-avatar presence-more" style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--border);color:var(--text-muted);font-size:.55rem;font-weight:600">+${others.length - 5}</span>` : ''}</div>` : ''}
      </div>`;
  }

  /* ── Idle session timeout (lib/idle-timeout.js counts use across tabs) ── */
  function _initIdleTimeout() {
    if (typeof IdleTimeout === 'undefined') return;
    IdleTimeout.start({
      warn: _showIdleWarning,
      dismiss: _dismissIdleWarning,
      expire: () => {
        // Another tab may have signed out already.
        if (!State.get('user')) return;
        if (typeof SB !== 'undefined') {
          SB.auth.signOut().catch(() => {});
        }
        State.set('user', null);
        window.location.hash = '#/profile';
        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Session Expired', message: 'You were signed out due to inactivity.', type: 'system' });
        }
      },
    });
  }

  function _showIdleWarning() {
    if (document.getElementById('idle-warning-modal')) return;
    const overlay = document.createElement('div');
    overlay.id = 'idle-warning-modal';
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box" role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-text" style="max-width:400px;text-align:center;">
        <div class="modal-hdr"><h3 class="modal-title" id="idle-title">Session Expiring</h3></div>
        <div class="modal-body">
          <p id="idle-text" style="margin-bottom:16px;">Your session will expire in 5 minutes due to inactivity.</p>
          <button class="btn btn-primary btn-sm" id="idle-dismiss-btn">I'm still here</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    Utils.openWindow(overlay, { first: '#idle-dismiss-btn', onShut: () => overlay.remove() });
    document.getElementById('idle-dismiss-btn')?.addEventListener('click', _dismissIdleWarning);
  }

  function _dismissIdleWarning() {
    Utils.shutWindow(document.getElementById('idle-warning-modal'));
  }

  /* ── Global error handlers ── */
  let _errorQueue = [];
  let _errorFlushTimer = null;

  function _logErrorToDb(entry) {
    _errorQueue.push(entry);
    if (!_errorFlushTimer) {
      _errorFlushTimer = setTimeout(_flushErrors, 2000);
    }
  }

  async function _flushErrors() {
    _errorFlushTimer = null;
    if (!_errorQueue.length) return;
    const batch = _errorQueue.splice(0, 10);
    if (typeof SB === 'undefined' || !SB.isReady()) return;
    const user = typeof State !== 'undefined' ? State.get('user') : null;
    for (const e of batch) {
      try {
        await SB.db('error_log').create({
          user_id: user ? user.id : null,
          message: (e.message || '').slice(0, 500),
          source: (e.source || '').slice(0, 200),
          line: e.line || null,
          col: e.col || null,
          stack: (e.stack || '').slice(0, 2000),
          url: location.origin + location.pathname + '#' + Utils.loggedPath(),
          user_agent: navigator.userAgent.slice(0, 200),
        });
      } catch { /* don't recurse on error logging failures */ }
    }
  }

  function _initErrorHandlers() {
    window.onerror = function(msg, src, line, col, err) {
      const message = err?.message || (typeof msg === 'string' ? msg : 'Unknown error');
      // Benign browser noise, not an application error: every load fired it
      // (the banner stack's own ResizeObserver) and users saw a red System
      // Error toast as their first impression. Never log, never toast.
      if (/ResizeObserver loop/i.test(message)) return true;
      const location = src ? ` at ${src}:${line}:${col}` : '';
      console.error(`[NICE] Error: ${message}${location}`);
      // Log to DB
      _logErrorToDb({ message, source: src, line, col, stack: err?.stack });
      // Suppress Supabase/network errors from notification spam
      if (/supabase|fetch|network|CORS|ERR_/i.test(message)) return false;
      if (typeof Notify !== 'undefined') {
        Notify.send({ title: 'System Error', message: message.slice(0, 80), type: 'system' });
      }
      return false;
    };

    window.addEventListener('unhandledrejection', (e) => {
      const reason = e.reason;
      const message = reason?.message || (typeof reason === 'string' ? reason : 'Unhandled async error');
      console.error(`[NICE] Unhandled rejection: ${message}`);
      // Log to DB
      _logErrorToDb({ message, stack: reason?.stack, source: 'unhandledrejection' });
      // Suppress Supabase/network errors from notification spam
      if (/supabase|fetch|network|CORS|ERR_|Failed to fetch|Load failed/i.test(message)) return;
      if (typeof Notify !== 'undefined') {
        Notify.send({ title: 'Async Error', message: message.slice(0, 80), type: 'system' });
      }
    });
  }

  /* ── Focus trapping for modals ── */
  let _focusTrapCleanup = null;

  function _trapFocus(modal) {
    const focusable = modal.querySelectorAll('a,button,input,select,textarea,[tabindex]:not([tabindex="-1"])');
    if (!focusable.length) return () => {};
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    function handler(e) {
      if (e.key !== 'Tab') return;
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    modal.addEventListener('keydown', handler);
    first.focus();
    return () => modal.removeEventListener('keydown', handler);
  }

  /* ── Sidebar drag & drop reordering ── */
  let _draggedNavLink = null;

  function _applySidebarOrder() {
    const saved = localStorage.getItem(Utils.KEYS.sidebarOrder);
    if (!saved) return;
    try {
      const order = JSON.parse(saved);
      const container = document.getElementById('nav-group-main-items');
      if (!container) return;
      const links = Array.from(container.querySelectorAll('.side-link'));
      const map = {};
      links.forEach(l => { map[l.dataset.view] = l; });
      order.forEach(id => { if (map[id]) container.appendChild(map[id]); });
    } catch(e) { /* ignore */ }
  }

  function _saveSidebarOrder() {
    const container = document.getElementById('nav-group-main-items');
    if (!container) return;
    const order = Array.from(container.querySelectorAll('.side-link')).map(l => l.dataset.view);
    localStorage.setItem(Utils.KEYS.sidebarOrder, JSON.stringify(order));
  }

  function _initSidebarDnD() {
    const container = document.getElementById('nav-group-main-items');
    if (!container || window.innerWidth <= 768) return;

    _applySidebarOrder();

    container.querySelectorAll('.side-link').forEach(link => {
      link.setAttribute('draggable', 'true');

      link.addEventListener('dragstart', (e) => {
        _draggedNavLink = link;
        link.classList.add('side-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', link.dataset.view);
      });

      link.addEventListener('dragend', () => {
        link.classList.remove('side-dragging');
        container.querySelectorAll('.side-link').forEach(l => l.classList.remove('side-drag-over'));
        _draggedNavLink = null;
      });

      link.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (_draggedNavLink && _draggedNavLink !== link) {
          link.classList.add('side-drag-over');
        }
      });

      link.addEventListener('dragleave', () => {
        link.classList.remove('side-drag-over');
      });

      link.addEventListener('drop', (e) => {
        e.preventDefault();
        link.classList.remove('side-drag-over');
        if (_draggedNavLink && _draggedNavLink !== link) {
          const children = Array.from(container.querySelectorAll('.side-link'));
          const dragIdx = children.indexOf(_draggedNavLink);
          const dropIdx = children.indexOf(link);
          if (dragIdx < dropIdx) {
            container.insertBefore(_draggedNavLink, link.nextSibling);
          } else {
            container.insertBefore(_draggedNavLink, link);
          }
          _saveSidebarOrder();
        }
      });
    });
  }

  /* ── Sidebar keyboard navigation ── */
  function _initSidebarKeyboard() {
    const links = Array.from(document.querySelectorAll('.side-link'));
    links.forEach((link, i) => {
      link.setAttribute('tabindex', '0');
      link.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); links[(i + 1) % links.length].focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); links[(i - 1 + links.length) % links.length].focus(); }
      });
    });
  }

  /* ── UTM / referral capture ── */
  function _captureUTM() {
    const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref'];
    // The referral link puts ?ref= after the hash (#/?ref=...), so merge the
    // hash query with the search string; hash wins on conflict.
    const params = Object.assign({}, Router.query(), Router.hashQuery());
    const captured = {};
    keys.forEach(k => { if (params[k]) captured[k] = params[k]; });
    if (!Object.keys(captured).length) return;

    // First-touch: never overwrite
    if (!localStorage.getItem(Utils.KEYS.utmFirst)) {
      localStorage.setItem(Utils.KEYS.utmFirst, JSON.stringify(captured));
    }
    // Last-touch: always overwrite
    localStorage.setItem(Utils.KEYS.utmLast, JSON.stringify(captured));
  }

  /* ── Step 50: Pull-to-refresh ── */
  function _initPullToRefresh() {
    const main = document.querySelector('.app-main');
    if (!main || !('ontouchstart' in window)) return;

    let _startY = 0;
    let _pulling = false;
    let _indicator = null;

    // Create indicator element
    _indicator = document.createElement('div');
    _indicator.className = 'pull-refresh-indicator';
    _indicator.textContent = '↻';
    main.style.position = 'relative';
    main.appendChild(_indicator);

    main.addEventListener('touchstart', (e) => {
      if (main.scrollTop <= 0) {
        _startY = e.touches[0].clientY;
        _pulling = true;
      }
    }, { passive: true });

    main.addEventListener('touchmove', (e) => {
      if (!_pulling) return;
      const deltaY = e.touches[0].clientY - _startY;
      if (deltaY > 20 && main.scrollTop <= 0) {
        _indicator.classList.add('visible');
      }
      if (deltaY > 60) {
        _indicator.classList.add('refreshing');
      }
    }, { passive: true });

    main.addEventListener('touchend', () => {
      if (!_pulling) return;
      _pulling = false;
      if (_indicator.classList.contains('refreshing')) {
        // Reload current view
        const hash = location.hash || '#/';
        if (typeof Router !== 'undefined') Router.navigate(hash);
        _announce('Page refreshed');
      }
      setTimeout(() => {
        _indicator.classList.remove('visible', 'refreshing');
      }, 300);
    }, { passive: true });
  }

  /* ── Step 56: Screen reader announcements ── */
  function _announce(message) {
    const el = document.getElementById('sr-announcer');
    if (!el) return;
    el.textContent = '';
    // Force re-announcement by clearing first
    requestAnimationFrame(() => { el.textContent = message; });
  }

  /* ── Guest / Demo mode ── */
  function _initGuestMode() {
    const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';
    const guest = isDemo || !State.get('user');
    State.set('guestMode', guest);
    if (guest && !isDemo) _offerSignIn();
  }

  // Someone signed out gets the sign-in window as the app opens: once a
  // visit, and closing it leaves the app to look around in. After that it
  // comes up when something needs an account. Not over a dialog (a two-step
  // code), the sign-in page, or a chat shared by link, which is there to be
  // read; and not while a saved or arriving session is still being checked.
  const _OFFERED = 'nice-signin-offered';
  const _arriving = /[#&?](?:access_token|code)=/.test(location.href);
  function _offerSignIn() {
    if (typeof AuthModal === 'undefined' || State.get('user') || Utils.hasAuthSession() || _arriving) return;
    if (/^#\/(profile|shared)\b/.test(location.hash)) return;
    if ([...document.querySelectorAll('[aria-modal="true"]')].some(n => n.getClientRects().length)) return;
    try {
      if (sessionStorage.getItem(_OFFERED)) return;
      sessionStorage.setItem(_OFFERED, '1');
    } catch { /* storage blocked: it comes up again on a reload */ }
    AuthModal.open('Sign in to chat and connect your apps, or close this to look around.');
  }

  /* ── Top banners ──
     The update and offline banners stack in one fixed strip (#app-banners)
     above the app. Its height is measured and exposed as --app-banner-height
     on <html>; the sidebar, mobile bar, and app-main all offset from it, so a
     banner never covers the page. */
  const _banners = { stack: () => _bannerStack(), remove: (id) => _removeBanner(id), resized: () => _updateBannerHeight() };
  function _updateBannerHeight() {
    const stack = document.getElementById('app-banners');
    if (!stack) return;
    document.documentElement.style.setProperty('--app-banner-height', stack.offsetHeight + 'px');
  }

  /* A strip that says the device is offline, for as long as it is. The app
     said nothing: pages just failed one by one. */
  function _syncOffline() {
    const off = navigator.onLine === false;
    const have = document.getElementById('offline-banner');
    if (!off) { if (have) _removeBanner('offline-banner'); return; }
    if (have) return;
    const banner = document.createElement('div');
    banner.id = 'offline-banner';
    banner.className = 'app-banner offline-banner';
    banner.setAttribute('role', 'status');
    banner.textContent = "You're offline. Your chats on this device are still here. New replies need a connection.";
    _bannerStack().append(banner);
    _updateBannerHeight();
  }

  function _bannerStack() {
    let stack = document.getElementById('app-banners');
    if (stack) return stack;
    stack = document.createElement('div');
    stack.id = 'app-banners';
    stack.className = 'app-banners';
    stack.setAttribute('role', 'region');
    stack.setAttribute('aria-label', 'Notices');
    document.body.prepend(stack);
    if (window.ResizeObserver) {
      stack._resizeObserver = new ResizeObserver(_updateBannerHeight);
      // Its whole box: in the iPhone app the status bar's room is padding
      // (app.css), and it arrives after start-up, with no change of content.
      stack._resizeObserver.observe(stack, { box: 'border-box' });
    } else {
      window.addEventListener('resize', _updateBannerHeight);
    }
    return stack;
  }

  function _removeBanner(id) {
    const banner = document.getElementById(id);
    if (banner) banner.remove();
    const stack = document.getElementById('app-banners');
    if (!stack) return;
    // In the phone app the stack also holds the status bar's room, so it
    // stays with no banner in it, or the page slides up under the clock.
    if (stack.children.length || document.documentElement.classList.contains('native-app')) {
      _updateBannerHeight();
      return;
    }
    if (stack._resizeObserver) stack._resizeObserver.disconnect();
    else window.removeEventListener('resize', _updateBannerHeight);
    stack.remove();
    document.documentElement.style.removeProperty('--app-banner-height');
  }

  /* ── Auth return-path stash ──
     After sign-in (any method) we want to send the user back to the route
     they were browsing, not to the default #/ chat view. Stash captures the
     current hash on every sign-in entry point (the AuthModal form, an OAuth
     button click in either AuthModal or ProfileView). Pop runs in the
     SIGNED_IN handler and restores the stashed route. Skip stashing if
     the user is already on #/ or #/profile so we don't loop. */
  function _authStashReturn() {
    try {
      const h = location.hash;
      if (h && h !== '#/' && !h.startsWith('#/profile')) {
        sessionStorage.setItem('nice-auth-return', h);
      } else {
        sessionStorage.removeItem('nice-auth-return');
      }
    } catch {}
  }
  function _authPopReturn() {
    try {
      const h = sessionStorage.getItem('nice-auth-return');
      if (h) sessionStorage.removeItem('nice-auth-return');
      return h;
    } catch { return null; }
  }
  // Expose to AuthModal + ProfileView so OAuth handlers can stash before
  // signInWithOAuth kicks off the redirect, and so the inline profile form
  // can pop the stash directly after a synchronous email/password success.
  window._authStashReturn = _authStashReturn;
  window._authPopReturn = _authPopReturn;

  /** Check if a write operation is allowed (blocks in guest mode) */
  function guardWrite(action) {
    if (State.get('guestMode')) {
      if (typeof Notify !== 'undefined') {
        Notify.send({ title: 'Sign in required', message: 'Sign in to ' + (action || 'save changes') + '.', type: 'system' });
      }
      return false;
    }
    return true;
  }

  /* Seed State.enabled_models synchronously at boot so consumers that
     resolve models early (llm-config's capability-downgrade guard,
     mission-runner, the prompt-panel dropdown) never observe `undefined`
     during the async window before Subscription.init() lands. Reads the
     user's saved toggles from localStorage; if absent, falls back to the
     free-only default via the TokenConfig SSOT. Subscription.init() still
     runs later and *widens* this additively as entitlements resolve, so a
     paid user's premium models light up once their subscription loads.
     Decouples first-paint model access from the subscription module. */
  function _hydrateEnabledModels() {
    if (typeof State === 'undefined') return;
    if (State.get('enabled_models')) return; // already seeded this session
    let enabled = null;
    try {
      const saved = localStorage.getItem(Utils.KEYS.enabledModels);
      if (saved) enabled = JSON.parse(saved);
    } catch { /* ignore corrupt JSON — fall through to default */ }
    if (!enabled || typeof enabled !== 'object') {
      enabled = (typeof TokenConfig !== 'undefined' && TokenConfig.defaultEnabledModels)
        ? TokenConfig.defaultEnabledModels()
        : {};
    }
    State.set('enabled_models', enabled);
  }

  // The Mac window's buttons keep their size when the page is zoomed (View >
  // Zoom In / Zoom Out / Actual Size), so the room left for them is 80px
  // divided by the zoom factor (--win-btns, app.css). The factor goes on
  // <html> as --win-zoom. It is the desktop app's own reading: the window's
  // width over the page's is wrong while the window is maximized, restored
  // or leaves full screen, when the two change at different moments, and
  // that put the sidebar's button under the window's. A change of zoom
  // resizes the page, so that is when it is read again.
  function _followWinZoom() {
    const root = document.documentElement;
    const read = window.NiceDesktop && window.NiceDesktop.zoom;
    if (typeof read !== 'function') return;
    let shown = '';
    const sync = () => {
      let factor = NaN;
      try { factor = Number(read()); } catch { /* no reading: the last one stays */ }
      // Zoom runs from 25% to 500%. Anything else is no reading.
      if (!Number.isFinite(factor) || factor < 0.25 || factor > 5) return;
      const zoom = String(Math.round(factor * 100) / 100);
      if (zoom === shown) return;
      shown = zoom;
      root.style.setProperty('--win-zoom', zoom);
    };
    window.addEventListener('resize', sync);
    sync();
  }

  // A file let go where nothing takes it: the browser would open it, in
  // place of the app or in a tab of its own. Nothing happens instead.
  function _refuseDrops() {
    for (const type of ['dragover', 'drop']) document.addEventListener(type, (e) => {
      if (e.defaultPrevented || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    });
  }

  /* ── Init ── */
  function init() {
    _initErrorHandlers();
    _refuseDrops();
    // The Mac desktop app draws its window buttons over the page's top-left
    // corner, and its header rows move the window (app.css).
    if (window.NiceDesktop && window.NiceDesktop.isDesktop && window.NiceDesktop.platform === 'darwin') {
      document.documentElement.classList.add('desktop-mac');
      _followWinZoom();
    }
    // The phone and tablet app draws the page under the status bar. The
    // banner stack, which the layout already sits below, takes the status
    // bar's height (app.css), so it's there even with no banner showing.
    if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
      document.documentElement.classList.add('native-app', 'native-' + NativeApp.platform());
      // The status bar's icons read against the theme, not the phone's mode.
      NativeApp.matchBars();
      document.addEventListener('nice:theme-change', NativeApp.matchBars);
      NativeApp.followBack();
      _bannerStack();
      _updateBannerHeight();
      // A pairing code scanned with the Camera opens the app with it.
      if (typeof RemoteView !== 'undefined') RemoteView.listen();
    }
    // Remote: the desktop app pairs phones and listens for them; the phone
    // app works a paired computer. The account menu offers it on both.
    const remoteHere = (window.NiceDesktop && window.NiceDesktop.isDesktop) || (typeof NativeApp !== 'undefined' && NativeApp.isApp());
    const remoteItem = document.getElementById('menu-remote');
    if (remoteItem && remoteHere && typeof RemoteView !== 'undefined') remoteItem.hidden = false;
    if (window.NiceDesktop && window.NiceDesktop.isDesktop && typeof RemoteHost !== 'undefined') RemoteHost.start();
    _migrateStorage();
    _hydrateEnabledModels();
    _captureUTM();
    Theme.init();
    Font.init();
    if (typeof Skin !== 'undefined') Skin.init();
    if (typeof CustomThemes !== 'undefined') CustomThemes.moveOldEdits();
    // Restore high contrast mode (Step 54)
    if (localStorage.getItem(Utils.KEYS.highContrast) === '1') {
      document.documentElement.setAttribute('data-contrast', 'high');
    }
    if (typeof ChatStore !== 'undefined') ChatStore.init();
    // A signed-in account's chats on its other devices too.
    if (typeof ChatSync !== 'undefined' && typeof ChatStore !== 'undefined') ChatSync.start({ banners: _banners });
    // Answers to its scheduled chats, into their chats.
    if (typeof ChatSchedules !== 'undefined' && typeof ChatStore !== 'undefined') ChatSchedules.start();
    Utils.keepPageSettled();
    _initSidebar();
    _initSidebarDnD();
    _initSidebarKeyboard();
    _initScrollToTop();
    _initShellButtons();
    _initAuth();
    Utils.holdRoom(); // the sign-in has been read
    _initAdminSurfaces();
    _initRoutes();
    _registerSW();
    window.addEventListener('online', _syncOffline);
    window.addEventListener('offline', _syncOffline);
    _syncOffline();
    _initPWAInstall();
    Notify.init();

    // Register navigation/UI verbs on the command bus before the palette
    // projects them (command bus Phase 2). Runs at bootstrap because
    // tool-registry.js loads after nav-commands.js.
    if (typeof NavCommands !== 'undefined') NavCommands.init();

    // Initialize command palette and keyboard shortcuts
    if (typeof CommandPalette !== 'undefined') CommandPalette.init();
    if (typeof Keyboard !== 'undefined') Keyboard.init();

    // Header user info
    _updateHeaderUser();
    State.on('user', _updateHeaderUser);
    document.addEventListener('nice:theme-change', _updateHeaderUser);

    // A visitor with no saved session is signed out for certain. A sign-in
    // coming back in the address is left to the later check (_initGuestMode).
    if (!Utils.hasAuthSession() && !/[#&?](?:access_token|code|error_description)=/.test(location.href)) State.set('guestMode', true);

    // Start router. A fresh launch lands on the NICE chat (#/).
    const appView = document.getElementById('app-view');
    Router.init(appView);

    // Quick Notes panel
    if (typeof QuickNotes !== 'undefined') QuickNotes.init();

    // Favorites / Bookmarks
    if (typeof Favorites !== 'undefined') Favorites.init();

    // Realtime presence
    _initPresence();

    // Idle session timeout
    _initIdleTimeout();

    // Account menu alert indicators
    _updateAlertIndicators();
    ['mcp_connections', 'token_balance']
      .forEach(k => State.on(k, _updateAlertIndicators));
    _paintMenuBalance();
    State.on('token_balance', _paintMenuBalance);
    State.on('credit_usage', _paintMenuBalance);

    // Re-render current view when skin changes
    State.on('skin', () => {
      const hash = window.location.hash || '#/';
      if (typeof Router !== 'undefined') Router.navigate(hash);
    });

    // Offline queue (Step 52)
    if (typeof OfflineQueue !== 'undefined') OfflineQueue.init();

    // Pull-to-refresh (Step 50)
    _initPullToRefresh();

    // Nav highlighting (.active + aria-current) is owned by Router._updateNav.
    window.addEventListener('hashchange', () => {
      // Screen reader announce view change (Step 56)
      const title = document.getElementById('app-page-title');
      if (title) _announce('Navigated to ' + title.textContent);
    });

    // Announce notification count changes for screen readers (Step 56). The
    // visual bell is gone (history lives in the Log tab now); Notify toasts +
    // the PWA app badge still surface new notifications.
    State.on('notifications', (notifs) => {
      const unread = (notifs || []).filter(n => !n.read).length;
      if (unread > 0) _announce(unread + ' new notification' + (unread !== 1 ? 's' : ''));
    });

    // Guest/demo mode (after auth init has set user)
    setTimeout(_initGuestMode, 500);
    State.on('user', (user) => {
      if (user) {
        State.set('guestMode', false);
        // Signed in some other way (another tab): the window has nothing left
        // to ask. The new-password dialog is another form, and stays.
        if (document.getElementById('am-form-signin')) AuthModal.close();
      }
    });
  }

  // The Credit row shows about how many tokens the credit buys at the rate
  // of the model used last (the credit itself before any paid model has
  // been used; the title always has both). Nothing shows until there is a
  // balance.
  function _paintMenuBalance() {
    const el = document.getElementById('menu-balance');
    if (!el || typeof TokenConfig === 'undefined') return;
    const bal = State.get('token_balance');
    el.hidden = !bal;
    if (!bal) { el.textContent = ''; el.removeAttribute('title'); return; }
    const left = TokenConfig.formatDollars(TokenConfig.availableMicros(bal));
    const more = typeof WalletView !== 'undefined' && WalletView.tokensLeft ? WalletView.tokensLeft() : null;
    el.textContent = more ? `${TokenConfig.formatTokens(more.n)} tokens left` : `${left} left`;
    el.title = `${left} of credit left` + (more ? `, about ${TokenConfig.formatTokens(more.n)} tokens at ${more.name}'s rate` : '');
  }

  // One rule (item dot when count > 0; a parent shows the sum), all sourced
  // from the AlertCounts SSOT: the account menu items (integrations, wallet)
  // each show their own dot; the gear aggregates them, but only
  // while the menu is closed, since once open the item dots are visible.
  function _updateAlertIndicators() {
    if (typeof AlertCounts === 'undefined') return;
    _setDot('alert-dot-integrations', AlertCounts.count('integrations'));
    _setDot('alert-dot-wallet',       AlertCounts.count('wallet'));
    const popoverOpen = document.getElementById('side-popover')?.classList.contains('open');
    _setDot('gear-alert-dot', popoverOpen ? 0 : AlertCounts.sum('settings'));
  }

  function _setDot(id, count) {
    const el = document.getElementById(id);
    if (el) el.hidden = !(count > 0);
  }

  // _initAuth, _removeBanner, _syncOffline and _offerSignIn are here for
  // the tests.
  return { init, openModal, closeModal, guardWrite, signOut, newChat: () => NiceChatView.newChat(null), _trapFocus, _initAuth, _removeBanner, _syncOffline, _offerSignIn };
})();

/* ── Boot ──
   The app is many separate scripts. If one fails to arrive (a weak
   connection, a server hiccup), starting up throws part-way and the page
   was left blank with nothing said. Say so, with a way to try again. */
document.addEventListener('DOMContentLoaded', () => {
  Utils.useWebFonts();
  try {
    NICE.init();
  } catch (err) {
    console.error('[NICE] Startup failed:', err);
    const view = document.getElementById('app-view');
    if (!view || view.children.length) return;
    view.innerHTML = '<div class="app-empty" role="alert"><h2>La Forge did not finish loading</h2>'
      + '<p>Part of the app did not arrive, most often because of a weak connection.</p>'
      + '<div class="app-empty-acts"><button type="button" class="btn btn-primary btn-sm">Reload</button></div></div>';
    view.querySelector('button').addEventListener('click', () => location.reload());
  }
});
