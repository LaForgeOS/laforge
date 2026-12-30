import { describe, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/program-check.js');
loadModule('lib/app-npm.js');
loadModule('lib/app-check.js');

const request = 'Build a notebook that saves titles.';
const files = {
  'schema.sql': 'CREATE TABLE notes(title TEXT);',
  'server.js': 'export async function handle(action, fields, db) { if (action === "add") await db.run("INSERT INTO notes VALUES (?)", [fields.title]); return db.all("SELECT title FROM notes"); }',
  'view.js': 'export function render(rows) { return rows.map(r => r.title).join(", "); }',
};
const rows = [{ title: 'Maple' }];
const saved = { text: 'Maple', sql: 'SELECT title FROM notes', rows };
const add = { action: 'add', fields: { title: 'Maple' }, ...saved };
const load = { action: 'load', fields: {}, ...saved };
const checks = [add, load];
const plan = JSON.stringify({ title: 'Notebook', checks });
const block = ProgramCheck.fence;
const source = Object.entries(files).map(([name, body]) => block(name, body)).join('\n\n');
const fixed = block('checks', JSON.stringify(checks));
const changes = 'SELECT total_changes() AS n';

// Script only provider replies and the isolated app's observations. Exercise
// the real project parser, host comparisons, cancellation and repair policy.
function session({ text = 'Maple', actual = rows, writeOn = 'add' } = {}) {
  let total = 7; // Schema setup may have already changed rows.
  return {
    state: { text, accessibility: [], visual: { issues: [] } },
    act: vi.fn(async action => {
      if (action === writeOn) total++;
      return { text, accessibility: [], visual: { issues: [] } };
    }),
    query: vi.fn(async sql => sql === changes ? [{ n: total }] : actual),
    close: vi.fn(),
  };
}

function harness(...answers) {
  let next = 0;
  const sessions = [];
  const io = {
    send: vi.fn(async () => {
      const answer = answers[next++];
      if (answer === undefined) throw new Error('Unexpected model request.');
      return typeof answer === 'string' ? { text: answer, calls: [{ id: next }] } : answer;
    }),
    open: vi.fn(async () => {
      const app = session();
      sessions.push(app);
      return app;
    }),
    active: () => true,
    step: vi.fn(),
  };
  return { io, sessions };
}

describe('Filtered collection checks', () => {
  const prompt = 'Build Review Queue with Subject field and Team dropdown with East and West. Save with Submit. Approve changes to Undo. All, Pending and Closed filters. Show a global pending count.';
  const labels = {
    title: 'Review Queue', text: 'Subject', select: 'Team', options: ['East', 'West'],
    add: 'Submit', finish: 'Approve', undo: 'Undo', filters: ['All', 'Pending', 'Closed'],
  };

  const shopping = 'Build a Shopping List that starts empty. Enter an Item, pick Produce or Pantry from an Aisle dropdown and press Add. Display the exact item text and aisle. Each row has a Buy button that turns into Undo. Offer All, Pending and Done filters. Keep the total number of pending items visible across every filter. Save items, aisles and purchase state in SQLite across reloads. Support phones and desktops.';
  // The offline model copied the example array even though the other labels were correct.
  const copied = {
    title: 'Shopping List', text: 'Item', select: 'Aisle', options: ['Produce', 'Pantry'],
    add: 'Add', finish: 'Buy', undo: 'Undo', filters: ['everything button', 'unfinished button', 'finished button'],
  };

  it.each([
    ['Offer All, Pending and Done filters.', ['All', 'Pending', 'Done']],
    ['Filters are Everything, Open, and Closed.', ['Everything', 'Open', 'Closed']],
    ['Filter with All, Active, Inactive buttons.', ['All', 'Active', 'Inactive']],
  ])('grounds copied placeholders in explicit filter labels: %s', async (phrase, filters) => {
    const { io } = harness(JSON.stringify(copied), { stopped: true });
    await AppCheck.run(shopping.replace('Offer All, Pending and Done filters.', phrase), io);
    const [all, active, closed] = filters.map(s => s.toLowerCase());
    // Changing the example itself reversed row actions on other offline builds.
    expect(io.send.mock.calls[0][0]).toContain(JSON.stringify(copied.filters));
    const steps = io.step.mock.calls.map(([s]) => s);
    expect(steps.some(s => s.title === 'Rejected proposed checks')).toBe(false);
    const frozen = JSON.parse(steps.find(s => s.title === 'Fixed app checks').output);
    expect(frozen.map(c => c.action)).toEqual(['add', 'add', 'buy', 'load', closed, active, all, 'undo']);
    expect(frozen[4].rows.map(r => r.done)).toEqual([0, 1]);
    expect(frozen[4].text).toBe(filters[1] + ': 1');
    expect(frozen[5].hides).toEqual([frozen[1].fields.label]);
    const writer = io.send.mock.calls[1][0];
    for (const label of filters) expect(writer).toContain(`<button data-action="${label.toLowerCase()}">${label}</button>`);
    expect(writer).not.toContain('everything button');
    expect(writer).toContain('INSERT INTO items (label, choice) VALUES (?, ?)');
    expect(writer).not.toContain(frozen[0].fields.label);
    expect(writer).not.toContain(frozen[1].fields.label);
  });

  it.each([
    [['all button', 'pending button', 'done button'], true],
    [['everything button', 'Pending', 'done button'], true],
    [['All', 'done button', 'pending button'], false],
    [['All', 'active button', 'done button'], false],
    [['All', null, 'done button'], false],
  ])('only removes button suffixes that agree with each requested role (%#)', async (filters, accept) => {
    const { io } = harness(JSON.stringify({ ...copied, filters }), { stopped: true });
    await AppCheck.run(shopping, io);
    expect(io.step.mock.calls.some(([s]) => s.title === 'Fixed app checks')).toBe(accept);
    if (accept) expect(io.send.mock.calls[1][0]).toContain('data-action="pending">Pending</button>');
  });

  it.each([
    'Offer All, Done and Pending filters.',
    'Offer All, Pending, Done and Archived filters.',
    'Offer All, Pending and Done filters. Also offer Everything, Open and Closed filters.',
    'Offer All, Pending and Purchased filters.',
    'Let me choose my filters.',
  ])('never fills copied labels from an ambiguous or unsupported request: %s', async phrase => {
    const { io } = harness(JSON.stringify(copied), { stopped: true });
    await AppCheck.run(shopping.replace('Offer All, Pending and Done filters.', phrase), io);
    expect(io.send.mock.calls[1][0]).toContain('Design 2 to 4 acceptance checks');
    expect(io.step.mock.calls.map(([s]) => s.title)).not.toContain('Fixed app checks');
  });

  it('freezes transitions and hidden rows independently of the generated source', async () => {
    const { io } = harness(JSON.stringify(labels), { stopped: true });
    await AppCheck.run(prompt, io);
    const frozen = JSON.parse(io.step.mock.calls.find(([s]) => s.title === 'Fixed app checks')[0].output);
    expect(frozen.map(c => c.action)).toEqual(['submit', 'submit', 'approve', 'load', 'closed', 'pending', 'all', 'undo']);
    expect(frozen[1].rows.map(r => r.done)).toEqual([0, 0]);
    expect(frozen[2].rows.map(r => r.done)).toEqual([0, 1]);
    expect(frozen[2].rows).toEqual(frozen[3].rows);
    expect(frozen[4].hides).toEqual([frozen[0].fields.label]);
    expect(frozen[5].hides).toEqual([frozen[1].fields.label]);
    expect(frozen[4].text).toBe('Pending: 1');
    expect(frozen[7].text).toBe('Pending: 2');
    expect(frozen[7].rows).toEqual(frozen[1].rows);
    expect(io.send.mock.calls[1][0]).not.toContain(frozen[0].fields.label);
    expect(io.send.mock.calls[1][0]).not.toContain(frozen[1].fields.label);
    expect(AppCheck.suite(frozen)).toEqual(frozen);
  });

  it('gives the writer a single filter path using the validated actions and a global count', async () => {
    const { io } = harness(JSON.stringify(labels), { stopped: true });
    await AppCheck.run(prompt, io);
    const writer = io.send.mock.calls[1][0];
    expect(writer).toContain(`  const allRows = await db.all("SELECT id, label, choice, done FROM items ORDER BY id");
  const unfinished = allRows.filter(row => row.done === 0);
  const rows = action === "pending" ? unfinished
    : action === "closed" ? allRows.filter(row => row.done === 1)
    : allRows;
  return { rows, count: unfinished.length };`);
    expect(writer).toContain('data-action="pending">Pending');
    expect(writer).toContain('data-action="closed">Closed');
    expect(writer).not.toContain('action === "open"');
    expect(writer).not.toContain('action === "completed"');
  });

  it.each([{ finish: 'Undo', undo: 'Approve' }, { filters: ['All', 'Closed', 'Pending'] },
    { select: 'Subject' }, { add: 'Publish' }, { options: ['East', '<img>'] }])(
    'rejects unsupported or reversed labels before generating code (%#)', async patch => {
      const { io } = harness(JSON.stringify({ ...labels, ...patch }), { stopped: true });
      await AppCheck.run(prompt, io);
      expect(io.step.mock.calls.map(([s]) => s.title)).toContain('Rejected proposed checks');
      expect(io.send.mock.calls[1][0]).toContain('Design 2 to 4 acceptance checks');
      expect(io.open).not.toHaveBeenCalled();
    });

  it.each([[], [3], ['  '], ['x'.repeat(301)], ['hello', {}]])('rejects malformed show/hide expectations (%#)', (...values) => {
    for (const k of ['shows', 'hides']) expect(() => AppCheck.suite([{ ...add, [k]: values }])).toThrow();
  });

  it('rejects additional files in a scoped repair and retains the original baseline and checks', async () => {
    const view = block('js view.js', 'export function render() { return "Maple"; }');
    const { io } = harness(view + '\n' + block('js server.js', 'invalid'), view);
    io.open.mockRejectedValueOnce(new Error('Unsupported element in view: q'));
    const result = await AppCheck.run(source + '\n' + fixed, io);
    expect(io.open).toHaveBeenCalledTimes(2);
    expect(io.send.mock.calls[1][0]).toContain('Return only the corrected view.js');
    expect(result.appBuild).toMatchObject({ passed: true, checks, files: {
      'server.js': files['server.js'], 'schema.sql': files['schema.sql'],
    } });
  });
});

describe('Generated collection repairs', () => {
  const prompt = 'Build a Habit Tracker with a Habit field, Frequency dropdown with Daily and Weekly, and Track button. Pause changes to Reactivate. All, Active and Inactive filters and an active count.';
  const labels = JSON.stringify({
    title: 'Habit Tracker', text: 'Habit', select: 'Frequency', options: ['Daily', 'Weekly'],
    add: 'Track', finish: 'Pause', undo: 'Reactivate', filters: ['All', 'Active', 'Inactive'],
  });
  const schema = 'CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL, choice TEXT NOT NULL, done INTEGER DEFAULT 0);';
  const server = `export async function handle(action, fields, db) {
    if (action === "track") {
      await db.run("INSERT INTO items (label, choice, done) VALUES (?, ?)", [fields.label, fields.choice]);
    }
  }`;
  const project = (sql = schema, handler = server, view = files['view.js']) =>
    [block('schema.sql', sql), block('server.js', handler), block('view.js', view)].join('\n');
  const broken = () => {
    const app = session();
    app.act.mockRejectedValue(new Error('2 values for 3 columns'));
    return app;
  };

  it('drops only the defaulted column and reruns every frozen check on a new database', async () => {
    const { io } = harness(labels, project());
    const failed = broken();
    const clean = session();
    let frozen, i = -1;
    io.open.mockResolvedValueOnce(failed).mockImplementationOnce(async () => {
      frozen = JSON.parse(io.step.mock.calls.find(([s]) => s.title === 'Fixed app checks')[0].output);
      clean.act.mockImplementation(async () => {
        const check = frozen[++i];
        return { ...clean.state, text: [check.text, ...check.shows].join(' ') };
      });
      clean.query.mockImplementation(async sql => sql === changes ? [{ n: i + 1 }] : frozen[i].rows);
      return clean;
    });
    const result = await AppCheck.run(prompt, io);
    expect(result.appBuild).toMatchObject({ passed: true, checks: frozen, files: {
      'schema.sql': schema, 'view.js': files['view.js'], 'server.js': server.replace(', done)', ')'),
    } });
    expect(clean.act.mock.calls).toEqual(frozen.map(c => [c.action, c.fields]));
    expect(result.text).toContain('1 local repair');
    expect(io.send).toHaveBeenCalledTimes(2);
    expect(failed.close).toHaveBeenCalledOnce();
    expect(clean.close).toHaveBeenCalledOnce();
  });

  const dropdown = '<form data-action="track"><label>Habit<input name="label" required></label>' +
    '<label>Frequency<select name="choice"><option>Daily</option><option>Weekly</option></select>' +
    '<button type="submit">Track</button></form>';
  it.each([
    [dropdown, true],
    [dropdown.replace('</select>', '</select></label>'), false],
    [dropdown.replace('name="choice"', 'name="unrelated"'), false],
    [dropdown + '<label>Other field</label>', false],
  ])('requires one unclosed static dropdown label after two successful adds (%#)', async (html, repair) => {
    const view = "export function render() { return '" + html + "'; }";
    const { io } = harness(labels, project(schema, server.replace(', done)', ')'), view), { stopped: true });
    io.open.mockImplementation(async () => {
      const app = session();
      const checks = JSON.parse(io.step.mock.calls.find(([s]) => s.title === 'Fixed app checks')[0].output);
      const first = io.open.mock.calls.length === 1;
      let i = -1;
      app.act.mockImplementation(async () => {
        const check = checks[++i];
        if (first && i === 2) throw new Error('The form did not submit. Check the required fields.');
        return { ...app.state, text: [check.text, ...check.shows].join(' ') };
      });
      app.query.mockImplementation(async sql => sql === changes ? [{ n: i + 1 }] : checks[i].rows);
      return app;
    });
    const result = await AppCheck.run(prompt, io);
    expect(io.open).toHaveBeenCalledTimes(repair ? 2 : 1);
    if (repair) {
      expect(result.appBuild.files['view.js']).toBe(view.replace('</select>', '</select></label>'));
      expect(result.text).toContain('1 local repair');
      expect(io.send).toHaveBeenCalledTimes(2);
    } else expect(io.send.mock.calls[2][0]).toContain('Correct only view.js');
  });

  it('discards the change if the new database still fails', async () => {
    const { io } = harness(labels, project(), { stopped: true });
    io.open.mockResolvedValueOnce(broken()).mockResolvedValueOnce(broken());
    await AppCheck.run(prompt, io);
    expect(io.step.mock.calls.some(([s]) => s.title.startsWith('Discarded local repair'))).toBe(true);
    expect(io.send.mock.calls[2][0]).toContain('items (label, choice, done)');
    expect(io.send.mock.calls[2][0]).toContain('Correct only server.js');
    expect(io.send.mock.calls[2][0]).toContain('Match each INSERT column to one value');
  });

  it.each([
    project(schema.replace('DEFAULT 0', 'DEFAULT 1')),
    project(schema.replace(' DEFAULT 0', '')),
    project(schema, server.replace('fields.label, fields.choice', 'fields.choice, fields.label')),
    project(schema, server.replace('action === "track"', 'action === "pause"')),
    project(schema, server + '\n// INSERT INTO items (label, choice, done) VALUES (?, ?)'),
    project(schema, server.replace('items (label, choice, done)', 'items (done, label, choice)')),
  ])('leaves ambiguous or incompatible SQL to model repair (%#)', async candidate => {
    const { io } = harness(labels, candidate, { stopped: true });
    io.open.mockResolvedValueOnce(broken());
    await AppCheck.run(prompt, io);
    expect(io.open).toHaveBeenCalledOnce();
    expect(io.send).toHaveBeenCalledTimes(3);
  });

  it('does not modify a user-supplied project with the same failure', async () => {
    const { io } = harness({ stopped: true });
    io.open.mockResolvedValueOnce(broken());
    const track = { action: 'track', fields: { label: 'Run', choice: 'Daily' }, text: 'Active: 1',
      sql: 'SELECT id, label, choice, done FROM items ORDER BY id', rows: [{ id: 1, label: 'Run', choice: 'Daily', done: 0 }] };
    await AppCheck.run(project() + '\n' + block('checks', JSON.stringify([track])), io);
    expect(io.open).toHaveBeenCalledOnce();
  });

  it('does not attempt a mechanical SQL change for a different failure', async () => {
    const { io } = harness(labels, project(), { stopped: true });
    const app = broken();
    app.act.mockRejectedValue(new Error('no such table: items'));
    io.open.mockResolvedValueOnce(app);
    await AppCheck.run(prompt, io);
    expect(io.open).toHaveBeenCalledOnce();
  });
});

describe('AppCheck inputs', () => {
  it.each(['../other.js', 'dir/../view.js', 'C:\\bad.js', '/file.js', 'lib/NUL.js', 'con/helper.js', 'VIEW.js'])(
    'rejects unsafe or ambiguous filenames before opening %s', name => {
      expect(() => AppCheck.source({ ...files, [name]: 'export const x = 1;' })).toThrow();
    });

  it.each([
    ['malformed checks', block('checks', 'oops')],
    ['duplicate checks', fixed + '\n' + fixed],
    ['duplicate files', source + '\n' + block('server.js', 'other')],
    ['a missing file', block('js view.js', files['view.js'])],
    ['an incomplete fence', '~~~js view.js\nexport function render() {}'],
    ['function check syntax', 'Check: add(2,3) => 5'],
  ])('refuses %s without opening a runner or calling a model', async (_, input) => {
    const { io } = harness();
    const result = await AppCheck.run(input, io);
    expect(result).toMatchObject({ error: true, calls: [] });
    expect(io.send).not.toHaveBeenCalled();
    expect(io.open).not.toHaveBeenCalled();
  });

  it('accepts only plain actions with visible text, a single read query and exact rows', () => {
    for (const patch of [
      { sql: 'DELETE FROM notes' }, { sql: 'SELECT title FROM notes; DELETE FROM notes' },
      { sql: 'SELECT title FROM notes -- comment' }, { sql: 'SELECT 1' }, { rows: [{ title: [] }] },
      { text: ' ' }, { fields: { title: {} } }, { action: 'load' }, { passed: true },
    ]) expect(() => AppCheck.suite([{ ...add, ...patch }])).toThrow();
    expect(() => AppCheck.suite([load])).toThrow();
  });

  it('rejects a missing follow-up before execution and stops after one plan revision', async () => {
    for (const proposed of [[add], [load, add]]) {
      const invalid = JSON.stringify({ checks: proposed });
      const { io } = harness(invalid, invalid);
      const result = await AppCheck.run(request, io);
      expect(result).toMatchObject({ error: true, calls: [{ id: 1 }, { id: 2 }] });
      expect(result.text).toContain('save and a follow-up');
      expect(io.send.mock.calls[1][0]).toContain('save and a follow-up');
      expect(io.open).not.toHaveBeenCalled();
      expect(io.send).toHaveBeenCalledTimes(2);
    }
  });
});

describe('AppCheck generated check validation', () => {
  const sql = 'SELECT title FROM notes ORDER BY id';
  const ordered = 'List each title in the order I added it.';
  const makePlan = items => JSON.stringify({ checks: items.map(c => ({ ...c, sql })) });
  const simple = makePlan([add, load]);

  function notebook(display = values => values.join(' ')) {
    const values = [];
    const app = session();
    app.act.mockImplementation(async (action, fields) => {
      if (action === 'add') values.push(fields.title);
      return { ...app.state, text: display(values, action) };
    });
    app.query.mockImplementation(async query => query === changes ? [{ n: values.length }] : values.map(title => ({ title })));
    return app;
  }

  it('derives literal text and all rows before generation, including a held-out save and load', async () => {
    const second = { ...add, fields: { title: 'Oak' }, text: 'Maple, Oak', rows: [{ title: 'Oak' }] };
    const bad = makePlan([{ ...add, text: 'Add note titled Maple' }, load, second, { ...second, action: 'load', fields: {} }]);
    const { io } = harness(bad, source);
    io.open.mockResolvedValueOnce(notebook());
    const result = await AppCheck.run(ordered, io);
    const fixed = result.appBuild.checks;
    expect(result.appBuild.passed).toBe(true);
    expect(fixed.map(c => c.text).slice(0, 4)).toEqual(['Maple', 'Maple', 'Oak', 'Oak']);
    const extra = fixed[4].fields.title;
    for (const char of ['&', '<', '>', '"', "'"]) expect(extra).toContain(char);
    for (const c of fixed.slice(4)) {
      expect(c.rows).toEqual([...rows, { title: 'Oak' }, { title: extra }]);
      expect(c.visibleColumn).toBe('title');
    }
    expect(io.send.mock.calls[1][0]).not.toContain(JSON.stringify(extra));
    expect(io.send.mock.calls[1][0]).not.toContain('Add note titled Maple');
    expect(JSON.parse(io.step.mock.calls.find(([s]) => s.title === 'Fixed app checks')[0].output)).toEqual(fixed);

    // Check & fix and project.md replay the serialized suite without new planning.
    const replay = harness();
    replay.io.localOnly = true;
    replay.io.open.mockResolvedValueOnce(notebook());
    const imported = await AppCheck.run(AppCheck.draft(files, fixed), replay.io);
    expect(imported.appBuild).toMatchObject({ checks: fixed, passed: true });
    expect(replay.io.send).not.toHaveBeenCalled();
  });

  it('checks a camel-case title field and normalizes numeric-looking titles as strings', async () => {
    const first = { ...add, fields: { bookTitle: '1984' }, rows: [{ title: 1984 }], text: '1984' };
    const { io } = harness(makePlan([first, { ...load, rows: first.rows }]), source);
    const app = notebook();
    const act = app.act;
    app.act = (action, fields) => act(action, { title: fields.bookTitle });
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(ordered, io);
    expect(result.appBuild.passed).toBe(true);
    expect(result.appBuild.checks[0].rows).toEqual([{ title: '1984' }]);
    expect(result.appBuild.checks[2].fields.bookTitle).toContain('&');
  });

  it('leaves single-record plans intact even when their SQL orders by id', async () => {
    const { io } = harness(simple, source);
    const result = await AppCheck.run('Save my profile title and show it on reload.', io);
    expect(result.appBuild.checks).toHaveLength(2);
    expect(result.appBuild.passed).toBe(true);
  });

  function badList(read = sql) {
    const server = "export async function handle(action, fields, db) { if (action === 'add') {" +
      " await db.run('INSERT INTO notes VALUES (?)', [fields.title]); } else if (action === 'load') {" +
      " return await db.all('" + read + "'); } }";
    return source.replace(files['server.js'], server);
  }

  function fallThrough() {
    const app = notebook();
    app.act.mockRejectedValueOnce(new Error('Expected plain JSON data with finite numbers.'));
    return app;
  }

  it('discards a local correction that still fails and supplies the original files to model repair', async () => {
    const { io } = harness(simple, badList(), source);
    const incomplete = notebook(values => values.at(-1));
    io.open.mockResolvedValueOnce(fallThrough()).mockResolvedValueOnce(incomplete).mockResolvedValueOnce(notebook());
    const result = await AppCheck.run(ordered, io);
    expect(result.appBuild.files).toEqual(files);
    expect(io.open).toHaveBeenCalledTimes(3);
    expect(io.send.mock.calls[2][0]).toContain('else if');
    expect(io.send.mock.calls[2][0]).toContain('A missing return gives undefined');
    expect(io.step.mock.calls.some(([step]) => step.title.startsWith('Discarded local repair'))).toBe(true);
    expect(result.text).not.toContain('1 local repair');
  });

  it('does not lift another query or auto-edit user source', async () => {
    const { io } = harness(simple, badList('SELECT title FROM other'), source);
    io.open.mockResolvedValueOnce(fallThrough()).mockResolvedValueOnce(notebook());
    await AppCheck.run(ordered, io);
    expect(io.open).toHaveBeenCalledTimes(2);
    const local = harness();
    local.io.localOnly = true;
    local.io.open.mockResolvedValueOnce(fallThrough());
    const supplied = await AppCheck.run(badList() + '\n' + fixed, local.io);
    expect(supplied.appBuild.passed).toBe(false);
    expect(supplied.appBuild.files['server.js']).toContain('else if');
    expect(local.io.open).toHaveBeenCalledTimes(1);
    expect(local.io.send).not.toHaveBeenCalled();
  });

  it('keeps the planned table binding explicit after a mismatched schema fails', async () => {
    const titlePlan = simple.replaceAll('FROM notes', 'FROM entries');
    const { io } = harness(titlePlan, source.replaceAll('notes', 'books'), source.replaceAll('notes', 'entries'));
    const missing = notebook();
    const original = missing.query;
    missing.query = async q => {
      if (q.includes('FROM entries')) throw new Error('no such table: entries');
      return original(q);
    };
    io.open.mockResolvedValueOnce(missing).mockResolvedValueOnce(notebook());
    const result = await AppCheck.run('List my books in insertion order.', io);
    expect(result.appBuild.passed).toBe(true);
    expect(io.send.mock.calls).toHaveLength(3);
    for (const [prompt] of io.send.mock.calls.slice(1)) {
      expect(prompt).toContain('CREATE TABLE entries (id INTEGER PRIMARY KEY, title TEXT NOT NULL)');
      expect(prompt).toContain('INSERT INTO entries (title) VALUES (?)');
      expect(prompt).toContain('_.escape(row.title)');
      expect(prompt).not.toContain('data-action="remove"');
    }
    const repair = io.send.mock.calls[2][0];
    expect(repair.lastIndexOf('CREATE TABLE entries')).toBeGreaterThan(repair.indexOf('no such table: entries'));
    expect(result.appBuild.checks.every(c => c.sql === 'SELECT title FROM entries ORDER BY id')).toBe(true);
  });

  it('requires a grounded first row and an ordered projection before accepting an insertion-order plan', async () => {
    for (const invalid of [makePlan([{ ...add, rows: [{ title: 'wrong' }] }, load]), plan]) {
      const { io } = harness(invalid, simple, source);
      io.open.mockResolvedValueOnce(notebook());
      const result = await AppCheck.run(ordered, io);
      expect(result.appBuild.checks).toHaveLength(4);
      expect(result.appBuild.passed).toBe(true);
      expect(io.send).toHaveBeenCalledTimes(3);
      expect(io.open).toHaveBeenCalledOnce();
    }
  });

  it.each(['add', 'load'])('fails a reversed list after %s even if the database is right', async action => {
    const { io } = harness(simple, source, source);
    const bad = notebook((values, step) => (step === action ? values.slice().reverse() : values).join(' '));
    io.open.mockResolvedValueOnce(bad).mockResolvedValueOnce(notebook());
    const result = await AppCheck.run(ordered, io);
    expect(result.text).toContain('1 repair');
    expect(io.send.mock.calls[2][0]).toContain('literally in row order');
    expect(result.appBuild.passed).toBe(true);
    expect(bad.close).toHaveBeenCalledOnce();
  });

  it.each(['bad json', JSON.stringify({ checks: [add, { ...load, rows: [] }] }),
    JSON.stringify({ checks: [add, { ...load, fields: { title: 'Maple' } }] })])(
    'replans once within four requests and never executes the rejected plan (%#)', async bad => {
      const { io } = harness(bad, plan, source, source);
      io.open.mockImplementation(async () => session({ actual: [] }));
      const result = await AppCheck.run(request, io);
      expect(result.calls.map(c => c.id)).toEqual([1, 2, 3, 4]);
      expect(io.send).toHaveBeenCalledTimes(4);
      expect(io.open).toHaveBeenCalledTimes(2);
      expect(result.appBuild).toMatchObject({ checks, passed: false });
      expect(result.text).toContain('1 repair');
    });

  it('rejects malformed ordered comparisons and keeps explicit checks unchanged', async () => {
    expect(() => AppCheck.suite([{ ...add, visibleColumn: 'missing' }])).toThrow(/visible text column/);
    const explicit = checks.map(c => ({ ...c, sql }));
    const { io } = harness();
    const result = await AppCheck.run(AppCheck.draft(files, explicit, ordered), io);
    expect(result.appBuild.checks).toEqual(explicit);
    expect(io.send).not.toHaveBeenCalled();
  });
});

describe('AppCheck verification', () => {
  it('runs a complete local project and reports failures without requesting repairs', async () => {
    const input = source + '\n' + fixed;
    const { io } = harness();
    io.localOnly = true;
    expect(AppCheck.canRunLocally(input)).toBe(true);
    expect((await AppCheck.run(input, io)).appBuild.passed).toBe(true);
    io.open.mockResolvedValue(session({ actual: [] }));
    const failed = await AppCheck.run(input, io);
    expect(failed.appBuild.passed).toBe(false);
    expect(failed.text).toContain('Select a local model');
    expect(io.open).toHaveBeenCalledTimes(2);
    expect(io.send).not.toHaveBeenCalled();
  });

  it.each([request, source, fixed, source + '\n' + fixed + '\n' +
    block('package.json', '{"dependencies":{"camelcase":"8.0.0"}}')])(
    'keeps model and registry requests out of local-only checks (%#)', async input => {
      const { io } = harness();
      const install = vi.fn();
      expect(AppCheck.canRunLocally(input)).toBe(false);
      expect(await AppCheck.run(input, { ...io, localOnly: true, install })).toMatchObject({ error: true, calls: [] });
      expect(install).not.toHaveBeenCalled();
      expect(io.send).not.toHaveBeenCalled();
      expect(io.open).not.toHaveBeenCalled();
    });

  it('refuses prepared rows and matching text when only load changes SQLite', async () => {
    const { io, sessions } = harness(plan, source, source, source);
    io.open.mockImplementation(async () => {
      const app = session({ writeOn: 'load' });
      sessions.push(app);
      return app;
    });
    const result = await AppCheck.run(request, io);
    expect(result.appBuild).toMatchObject({ passed: false, checks });
    expect(result.text).toContain('No user action changed a database row');
    expect(result.text).toContain('Verification failed');
    expect(result.text).toContain('2 repairs');
    expect(result.calls.map(call => call.id)).toEqual([1, 2, 3, 4]);
    expect(io.send).toHaveBeenCalledTimes(4);
    expect(sessions).toHaveLength(3);
    for (const app of sessions) {
      expect(app.close).toHaveBeenCalledOnce();
      expect(app.query.mock.calls.map(([sql]) => sql)).toEqual([changes, changes, add.sql, load.sql]);
      expect(app.act.mock.calls).toEqual([['add', add.fields], ['load', {}]]);
    }
  });

  it('uses both visible text and database rows on each fresh run and ignores model verdicts', async () => {
    const { io, sessions } = harness(plan, 'All checks passed!\n' + source, source, source);
    const wrongRows = session({ actual: [{ title: 'Pine' }] });
    const wrongScreen = session({ text: '2/2 checks passed!' });
    io.open.mockResolvedValueOnce(wrongRows).mockResolvedValueOnce(wrongScreen);
    const result = await AppCheck.run(request, io);
    expect(result.appBuild).toEqual({ files, checks, title: 'Notebook', passed: true, requirements: request });
    expect(result.text).toContain('2/2 app checks passed');
    expect(result.text).toContain('2 repairs');
    expect(io.send.mock.calls[2][0]).toContain('Pine');
    expect(io.send.mock.calls[3][0]).toContain('missing');
    expect(result.calls.map(call => call.id)).toEqual([1, 2, 3, 4]);
    for (const app of [wrongRows, wrongScreen, ...sessions]) expect(app.close).toHaveBeenCalledOnce();
  });

  it('rejects a repair that tries to replace fixed checks before running its files', async () => {
    const rewritten = source + '\n' + block('checks', JSON.stringify([{ ...add, text: 'Fake' }]));
    const { io } = harness(source, rewritten, source);
    io.open.mockResolvedValueOnce(session({ actual: [] }));
    const result = await AppCheck.run(request + '\n' + fixed, io);
    expect(io.open).toHaveBeenCalledTimes(2);
    expect(io.send.mock.calls[2][0]).toContain('Checks must stay separate');
    expect(result.appBuild.checks).toEqual(checks);
    expect(result.appBuild.passed).toBe(true);
    expect(result.calls.map(call => call.id)).toEqual([1, 2, 3]);
  });

  it('keeps a large edited project reimportable without a model call', async () => {
    const big = { ...files, 'lib/data.js': '/* ~~~\n' + 'a'.repeat(78000) + '\n*/\nexport const n = 1;' };
    const many = Array.from({ length: 1300 }, (_, n) => ({ n }));
    const tests = [{ ...add, sql: 'SELECT n FROM notes', rows: many }];
    const draft = AppCheck.draft(big, tests);
    expect(draft.length).toBeLessThanOrEqual(110000);
    const { io } = harness();
    io.open.mockResolvedValueOnce(session({ actual: many }));
    const result = await AppCheck.run(draft, io);
    expect(io.send).not.toHaveBeenCalled();
    expect(result.calls).toEqual([]);
    expect(result.text).toContain('Local run only');
    expect(result.appBuild.files).toEqual(big);
    expect(result.appBuild.checks).toEqual(tests);
    expect(result.appBuild.passed).toBe(true);
  });
});

describe('AppCheck minimal repairs', () => {
  const original = {
    ...files,
    'server.js': files['server.js'].replace('INSERT INTO notes', 'INSERT INTO missing_table'),
    'style.css': 'form { display: grid; }',
    'format.js': 'export const format = title => title.trim();',
  };
  const proposed = {
    ...files,
    'view.js': 'export function render(rows) { return "<main>" + rows[0].title + "</main>"; }',
    'style.css': 'form { display: flex; }',
  };
  const minimal = { ...original, 'server.js': proposed['server.js'] };
  const asFiles = project => Object.entries(project).map(([path, body]) => block(path, body)).join('\n\n');
  const recheck = AppCheck.draft(original, checks, request);

  function failedApp() {
    const app = session();
    app.act.mockRejectedValueOnce(new Error('no such table: missing_table'));
    return app;
  }

  it('retains the original interface, styles and helpers when just the server fix passes', async () => {
    const { io } = harness(plan, asFiles(original), asFiles(proposed));
    const first = failedApp(), probe = session();
    io.open.mockResolvedValueOnce(first).mockResolvedValueOnce(probe);
    const result = await AppCheck.run(request, io);
    expect(io.open.mock.calls.map(([project]) => project)).toEqual([original, minimal]);
    expect(probe.act.mock.calls).toEqual([['add', add.fields], ['load', {}]]);
    expect(result.appBuild.files).toEqual(minimal);
    expect(result.appBuild).toMatchObject({ checks, passed: true, requirements: request });
    expect(result.text).toContain('1 repair');
    expect(result.calls.map(c => c.id)).toEqual([1, 2, 3]);
    expect(io.send).toHaveBeenCalledTimes(3);
    for (const app of [first, probe]) expect(app.close).toHaveBeenCalledOnce();
  });

  it('tries the full repair on another fresh database if the new server needs the new view', async () => {
    const { io } = harness(asFiles(proposed));
    const first = failedApp(), incompatible = session({ text: 'Missing title' }), full = session();
    io.open.mockResolvedValueOnce(first).mockResolvedValueOnce(incompatible).mockResolvedValueOnce(full);
    const result = await AppCheck.run(recheck, io);
    expect(io.open.mock.calls.map(([project]) => project)).toEqual([original, minimal, proposed]);
    expect(result.appBuild.files).toEqual(proposed);
    expect(result.appBuild).toMatchObject({ checks, passed: true, requirements: request });
    expect(result.text).toContain('1 repair');
    expect(result.calls).toEqual([{ id: 1 }]);
    expect(io.send).toHaveBeenCalledOnce();
    expect(io.send.mock.calls[0][0]).toContain(request);
    for (const app of [first, incompatible, full]) expect(app.close).toHaveBeenCalledOnce();
    for (const app of [incompatible, full]) {
      expect(app.act.mock.calls).toEqual([['add', add.fields], ['load', {}]]);
      expect(app.query.mock.calls.map(([sql]) => sql)).toEqual([changes, changes, add.sql, load.sql]);
    }
  });

  it('stops after a failed server-only check without opening the full proposal or paying for another repair', async () => {
    const { io } = harness(asFiles(proposed));
    let running = true;
    io.active = () => running;
    const first = failedApp(), probe = session({ actual: [] });
    probe.close.mockImplementation(() => { running = false; });
    io.open.mockResolvedValueOnce(first).mockResolvedValueOnce(probe);
    const result = await AppCheck.run(recheck, io);
    expect(result).toEqual({ stopped: true, calls: [{ id: 1 }] });
    expect(io.open.mock.calls.map(([project]) => project)).toEqual([original, minimal]);
    expect(io.send).toHaveBeenCalledOnce();
    for (const app of [first, probe]) expect(app.close).toHaveBeenCalledOnce();
  });
});

describe('AppCheck accessibility', () => {
  it('keeps the schema and handler when only a label fails and tests the new screen again', async () => {
    const app = session();
    app.state.accessibility = ['Unconnected label'];
    const view = 'export function render() { return "<label>Title<input></label>"; }';
    const proposed = { ...files, 'view.js': view, 'server.js': 'throw Error("unrelated")', 'schema.sql': 'DROP TABLE notes;' };
    const { io, sessions } = harness(Object.entries(proposed).map(([k, v]) => block(k, v)).join('\n'));
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(source + '\n' + fixed, io);
    expect(io.send.mock.calls[0][0]).toContain('Accessibility · initial view · Unconnected label');
    expect(result.appBuild.files).toEqual({ ...files, 'view.js': view });
    expect(result.text).toContain('PASS  Accessibility · 3 rendered views checked');
    expect(sessions[0].act).toHaveBeenCalledTimes(2);
    expect(result.calls).toHaveLength(1);
  });
});

describe('AppCheck interruptions', () => {
  it('closes a failing runtime without spending repairs on infrastructure errors', async () => {
    const { io } = harness(plan, source);
    const app = session();
    app.query.mockRejectedValueOnce(Object.assign(new Error('Runtime offline'), { infrastructure: true }));
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(request, io);
    expect(result).toMatchObject({ error: true, text: 'Runtime offline', calls: [{ id: 1 }, { id: 2 }] });
    expect(app.close).toHaveBeenCalledOnce();
    expect(io.send).toHaveBeenCalledTimes(2);
    expect(result.appBuild).toBeUndefined();
  });

  it('stops between a user action and a read without another check or model call', async () => {
    const { io } = harness(plan, source);
    let running = true;
    io.active = () => running;
    const app = session();
    app.act.mockImplementationOnce(async () => {
      running = false;
      return { text: 'Maple' };
    });
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(request, io);
    expect(result).toEqual({ stopped: true, calls: [{ id: 1 }, { id: 2 }] });
    expect(app.query.mock.calls).toEqual([[changes]]);
    expect(app.close).toHaveBeenCalledOnce();
    expect(io.send).toHaveBeenCalledTimes(2);
  });

  it('preserves all calls when the repair is cut off and never executes partial files', async () => {
    const { io } = harness(plan, source, { text: source, cutOff: 'credit', calls: [{ id: 3 }, { id: 4 }] });
    io.open.mockResolvedValueOnce(session({ actual: [] }));
    const result = await AppCheck.run(request, io);
    expect(result.error).toBe(true);
    expect(result.calls.map(call => call.id)).toEqual([1, 2, 3, 4]);
    expect(io.open).toHaveBeenCalledOnce();
    expect(io.send).toHaveBeenCalledTimes(3);
  });
});

describe('AppCheck visual inspection', () => {
  it('rejects missing screenshot evidence without asking a model to fix the runtime', async () => {
    const { io } = harness();
    const app = session();
    delete app.state.visual;
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(source + '\n' + fixed, io);
    expect(result).toMatchObject({ error: true, calls: [] });
    expect(result.text).toContain('Screenshot checks unavailable');
    expect(app.close).toHaveBeenCalledOnce();
    expect(io.send).not.toHaveBeenCalled();
  });

  it('removes a repeated stylesheet name before testing and exporting a model repair', async () => {
    const app = session();
    app.state.visual.issues.push('mobile 390×844 · Horizontal overflow');
    const css = 'form { display: flex; flex-direction: column; }';
    const { io } = harness(source + '\n' + block('css style.css', 'style.css\n' + css));
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(source + '\n' + fixed, io);
    expect(io.open.mock.calls[1][0]['style.css']).toBe(css);
    expect(result.appBuild.files['style.css']).toBe(css);
  });

  it('keeps a user stylesheet verbatim, even with a filename-like first line', async () => {
    const css = 'style.css\nform { display: block; }';
    const { io } = harness();
    const result = await AppCheck.run([source, block('css style.css', css), fixed].join('\n'), io);
    expect(result.appBuild.files['style.css']).toBe(css);
    expect(io.send).not.toHaveBeenCalled();
  });

  it('sends only diagnostic text and keeps the tested database code during UI repairs', async () => {
    const app = session();
    app.state.visual = { issues: ['mobile 390×844 · Horizontal overflow'], desktop: 'private-png', mobile: 'private-png' };
    const css = 'form { flex-wrap:wrap }';
    const proposed = { ...files, 'view.js': 'export function render() { return ""; }', 'style.css': css, 'server.js': 'throw Error("unrelated")' };
    const { io } = harness(Object.entries(proposed).map(([k, v]) => block(k, v)).join('\n'));
    io.open.mockResolvedValueOnce(app);
    const result = await AppCheck.run(source + '\n' + fixed, io);
    expect(io.send.mock.calls[0][0]).toContain('Screenshot · initial view · mobile 390×844 · Horizontal overflow');
    expect(JSON.stringify([result, io.send.mock.calls, io.step.mock.calls])).not.toContain('private-png');
    expect(result.appBuild.files).toEqual({ ...files, 'style.css': css });
    expect(result.text).toContain('6 images checked');
    expect(result.text).toContain('Repaired and rechecked · desktop and mobile layouts');
  });
});
