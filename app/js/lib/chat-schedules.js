/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatSchedules
   Scheduled chats: a message La Forge sends for the account at set times
   (every day, on weekdays or once a week, at a time in the account's time
   zone), with the model and the connectors it names. The account's
   schedules and their runs are rows in its account (chat_schedules,
   chat_schedule_runs); the server answers each run while no one is here
   (the scheduled-chats function), using only the connectors' tools that
   read, and charges the account's credit as a chat does, up to each
   schedule's cap a month.

   Each answer comes into the schedule's chat on this device
   (ChatStore.addScheduledRun) when the page opens, comes back into view,
   and every two minutes while it is open. A run put in a chat here is
   remembered, so a chat deleted here isn't filled again.
═══════════════════════════════════════════════════════════════════ */
const ChatSchedules = (() => {
  const TABLE = 'chat_schedules';
  const RUNS = 'chat_schedule_runs';
  const MAX = 20;
  const TITLE_MAX = 120;
  const PROMPT_MAX = 8000;
  const CAP_DEFAULT = 1000000;   // $1 a month
  const CAP_MAX = 100000000;     // $100 a month
  const DELIVER_EVERY = 120000;
  const LOOKBACK_DAYS = 30;
  const SEEN_MAX = 2000;
  const PAGE = 200;              // runs asked for in one read
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const RUN_FIELDS = 'id,schedule_id,status,manual,prompt,model,reply,error,steps,cost_micros,tokens_in,tokens_out,queued_at,finished_at';
  const LINE_FIELDS = 'id,schedule_id,status,error,cost_micros,queued_at,finished_at'; // what the page says of a run

  let _timer = 0;
  let _started = false;
  let _delivering = null;

  const _client = () => (typeof SB !== 'undefined' && SB.client) || null;
  const _userId = () => { const u = typeof State !== 'undefined' ? State.get('user') : null; return (u && u.id) || null; };

  /** The device's time zone, which a schedule keeps: "Europe/London". */
  function timeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }

  /** A zone in words: "Tokyo time". */
  const zoneLabel = (tz) => String(tz).includes('/') ? `${tz.split('/').pop().replace(/_/g, ' ')} time` : String(tz);

  /** Whether the clock reads the same in both, now and half a year on. One
   *  zone can go by two names. */
  function sameClock(a, b) {
    const now = Date.now(), read = (tz) => [0, 182].map(d => new Date(now + d * 86400000).toLocaleString('en-US', { timeZone: tz })).join();
    try { return a === b || read(a) === read(b); } catch { return false; }
  }

  /* ── When ──
     { every: 'day' | 'weekdays' | 'week', day: 0–6 (Sunday first), hour, minute }
     as a cron line, and back. */
  function cronFor(w) {
    const h = Math.min(23, Math.max(0, Math.floor(Number(w && w.hour) || 0)));
    const m = Math.min(59, Math.max(0, Math.floor(Number(w && w.minute) || 0)));
    const every = w && w.every;
    const dow = every === 'weekdays' ? '1-5' : every === 'week' ? String(Math.min(6, Math.max(0, Math.floor(Number(w.day) || 0)))) : '*';
    return `${m} ${h} * * ${dow}`;
  }

  function whenOf(cron) {
    const p = String(cron || '').trim().split(/\s+/);
    if (p.length !== 5 || !/^\d{1,2}$/.test(p[0]) || !/^\d{1,2}$/.test(p[1]) || p[2] !== '*' || p[3] !== '*') return null;
    const minute = Number(p[0]), hour = Number(p[1]);
    if (minute > 59 || hour > 23) return null;
    if (p[4] === '*') return { every: 'day', day: 1, hour, minute };
    if (p[4] === '1-5') return { every: 'weekdays', day: 1, hour, minute };
    if (/^[0-6]$/.test(p[4])) return { every: 'week', day: Number(p[4]), hour, minute };
    return null;
  }

  /** "8:00 AM", as this device writes a time. */
  function timeLabel(hour, minute) {
    try { return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch { return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`; }
  }

  /** "Every day at 8:00 AM", "Weekdays at 8:00 AM", "Mondays at 8:00 AM", with
   *  its time zone when that is not this device's: "…, Tokyo time". */
  function describe(cron, tz) {
    const w = whenOf(cron);
    if (!w) return 'On a schedule of its own';
    const at = timeLabel(w.hour, w.minute) + (tz && !sameClock(tz, timeZone()) ? `, ${zoneLabel(tz)}` : '');
    if (w.every === 'day') return `Every day at ${at}`;
    if (w.every === 'weekdays') return `Weekdays at ${at}`;
    return `${DAYS[w.day]}s at ${at}`;
  }

  // A database refusal in words for people: its own sentence, without the table's name.
  function _err(error, fallback) {
    const msg = String((error && error.message) || '').replace(/^chat_schedules:\s*/, '');
    if (/permission denied|row-level security/i.test(msg)) return new Error('Sign in again to change scheduled chats.');
    const plain = Utils.plainError(msg, fallback);
    return new Error(plain.charAt(0).toUpperCase() + plain.slice(1));
  }

  /* ── The account's schedules ── */
  async function list() {
    const c = _client();
    if (!c || !_userId()) return [];
    const { data, error } = await c.from(TABLE).select('*').order('created_at', { ascending: true });
    if (error) throw _err(error, 'Scheduled chats could not load.');
    return data || [];
  }

  // A schedule's fields, as the table takes them; those not given are left.
  function _fields(f) {
    const out = {};
    if ('title' in f) out.title = String(f.title || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
    if ('prompt' in f) out.prompt = String(f.prompt || '').trim().slice(0, PROMPT_MAX);
    if ('model' in f) out.model = String(f.model || '');
    if ('cron' in f) out.cron = String(f.cron || '');
    if ('tz' in f) out.tz = String(f.tz || 'UTC');
    if ('connectors' in f) out.connectors = [...new Set((f.connectors || []).filter(x => typeof x === 'string' && x))].slice(0, 10);
    if ('monthly_cap_micros' in f) out.monthly_cap_micros = Math.min(CAP_MAX, Math.max(0, Math.round(Number(f.monthly_cap_micros) || 0)));
    if ('enabled' in f) out.enabled = !!f.enabled;
    return out;
  }

  async function save(fields, id) {
    const c = _client();
    if (!c || !_userId()) throw new Error('Sign in to schedule chats.');
    const row = _fields(fields || {});
    if (!id && (!row.title || !row.prompt)) throw new Error('Give it a name and a message.');
    const q = id ? c.from(TABLE).update(row).eq('id', id) : c.from(TABLE).insert(row);
    const { data, error } = await q.select().single();
    if (error) throw _err(error, 'It could not be saved.');
    return data;
  }

  async function remove(id) {
    const c = _client();
    if (!c) throw new Error('Sign in to change scheduled chats.');
    const { error } = await c.from(TABLE).delete().eq('id', id);
    if (error) throw _err(error, 'Try again in a moment.');
  }

  async function runNow(id) {
    const c = _client();
    if (!c || !_userId()) throw new Error('Sign in to run a scheduled chat.');
    const { data, error } = await c.rpc('run_chat_schedule_now', { p_schedule_id: id });
    if (error) throw _err(error, 'Try again in a moment.');
    return data;
  }

  /** When this month began, as the server counts what a schedule spent in it. */
  function monthStart() {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  }

  /** All the runs of this month, newest first, then the last one of each of
   *  `ids` that has none in it. */
  async function runs(ids = []) {
    const c = _client();
    if (!c || !_userId()) return [];
    const read = async (which) => {
      const { data, error } = await which(c.from(RUNS).select(LINE_FIELDS).order('queued_at', { ascending: false }).order('id', { ascending: false }));
      if (error) throw _err(error, 'Runs could not load.');
      return data || [];
    };
    const since = new Date(monthStart()).toISOString(), got = new Map();
    for (let from = 0, last = PAGE; last === PAGE; from += PAGE) {
      const some = await read(q => q.gte('queued_at', since).range(from, from + PAGE - 1));
      // By id: a run that starts meanwhile moves the rest on by one.
      some.forEach(r => got.set(r.id, r));
      last = some.length;
    }
    const now = [...got.values()], none = ids.filter(id => !now.some(r => r.schedule_id === id));
    return now.concat(...await Promise.all(none.map(id => read(q => q.eq('schedule_id', id).limit(1)))));
  }

  /* ── Answers into chats ── */
  const _seenKey = (uid) => 'nice-schedule-runs-' + uid;
  function _seen(uid) {
    try { const v = JSON.parse(localStorage.getItem(_seenKey(uid)) || '[]'); return new Set(Array.isArray(v) ? v : []); }
    catch { return new Set(); }
  }
  function _keepSeen(uid, set) {
    try { localStorage.setItem(_seenKey(uid), JSON.stringify([...set].slice(-SEEN_MAX))); } catch { /* next time */ }
  }

  // Put in while the device had no room: they are in this page only, so they
  // count as put in here and not at the next start.
  const _unkept = new Set();

  /** Puts the finished runs not yet here into their chats; how many it put. */
  function deliver() {
    if (_delivering) return _delivering;
    _delivering = (async () => {
      const c = _client(), uid = _userId();
      if (!c || !uid || typeof ChatStore === 'undefined') return 0;
      const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString();
      const seen = _seen(uid);
      // Newest first, a read at a time, until a read holds nothing new.
      // (Asked for oldest first, the newest answers waited behind every
      // older run in the window once it held more than one read.) A device
      // that has been away reads on until it has all it missed. If a read
      // fails nothing is put in, so the next try starts from the same place.
      const fresh = [], got = new Set();
      for (let from = 0; from < SEEN_MAX; from += PAGE) {
        const { data, error } = await c.from(RUNS)
          .select(RUN_FIELDS + ',chat_schedules(id,title,model,connectors)')
          .in('status', ['done', 'error']).gte('finished_at', since)
          .order('finished_at', { ascending: false }).order('id', { ascending: false })
          .range(from, from + PAGE - 1);
        if (error || !Array.isArray(data) || _userId() !== uid) return 0;
        const news = data.filter(run => !seen.has(run.id) && !_unkept.has(run.id) && !got.has(run.id));
        news.forEach(run => { got.add(run.id); fresh.push(run); });
        if (!news.length || data.length < PAGE) break;
      }
      let put = 0;
      // Oldest first, so the list of runs put in here keeps its newest.
      for (const run of fresh.reverse()) {
        const s = run.chat_schedules || { id: run.schedule_id, title: 'Scheduled chat' };
        if (ChatStore.addScheduledRun(s, run)) put++;
        _unkept.add(run.id);
      }
      if (_unkept.size && !ChatStore.unsaved()) {
        _unkept.forEach(id => seen.add(id));
        _unkept.clear();
        _keepSeen(uid, seen);
      }
      return put;
    })().catch(() => 0).finally(() => { _delivering = null; });
    return _delivering;
  }

  function _onUser() { deliver(); }

  function start() {
    if (_started || typeof document === 'undefined') return;
    _started = true;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') deliver(); });
    _timer = setInterval(() => { if (document.visibilityState !== 'hidden') deliver(); }, DELIVER_EVERY);
    if (typeof State !== 'undefined') State.on('user', _onUser);
    deliver();
  }

  function _reset() {
    clearInterval(_timer);
    _timer = 0; _delivering = null; _unkept.clear();
    if (_started && typeof State !== 'undefined' && State.off) State.off('user', _onUser);
    _started = false;
  }

  return {
    MAX, TITLE_MAX, PROMPT_MAX, CAP_DEFAULT, CAP_MAX, DAYS,
    timeZone, zoneLabel, sameClock, cronFor, whenOf, describe, timeLabel, monthStart,
    list, save, remove, runNow, runs, deliver, start, _reset,
  };
})();

if (typeof window !== 'undefined') window.ChatSchedules = ChatSchedules;
if (typeof module !== 'undefined' && module.exports) module.exports = ChatSchedules;
