import { ConnectionLost, FINISHED, Refused, checkKey, readTask, startTask, wait } from './automatio.js';
import { ClockifyProblem, askForToken, readToken, timeEntries } from './clockify.js';
import { KEYS_PAGE, MAX_TASK_CHARS } from './config.js';
import { endOf, hours, period, projectsOf, startOf, summarize, taskWords } from './report.js';
import { makeStore } from './store.js';
import { el, markdown, show } from './ui.js';

const root = document.getElementById('app');
const PAUSE_MS = 4000;
const EXAMPLES = [
  ['Report for a client', 'Write a report for the client about this work: what was done, grouped by topic, with the hours of each topic and the total. Plain words, no more than one page.', true],
  ['Summary of my work', 'Sum up this work in five short sentences for my manager, and name what took the most time.', true],
  ['Look something up', 'Find the public holidays in Estonia in the next three months, with a link to the page you used.', false],
];
const STATUS = {
  running: 'Working on it',
  completed: 'Done',
  failed: 'The task failed',
  cancelled: 'The task was stopped',
  awaiting_input: 'Automatio needs an answer from you',
};

let clockify;
let store;
/** The key in use: kept here too, for a browser that refuses storage. */
let key;
/** Counts screens, so the loop of an older one ends by itself. */
let screen = 0;

/** Whether Clockify has just renewed this page: it is not asked again before an answer came. */
let renewed = false;

/**
 * The person's entries; a token that ran out is renewed once. Clockify renews it
 * by loading this frame again, before or after it hands over the token, so the
 * form is kept for a few seconds and start() restores it.
 */
async function entriesOf(from, to, form) {
  const ask = () => timeEntries({ ...clockify, from: startOf(from), to: endOf(to) });
  let found = await ask();
  if (!found && !renewed) {
    store.setForm(form);
    setTimeout(() => store.setForm(null), 10_000);
    const token = await askForToken();
    clockify = { token, claims: await readToken(token) };
    found = await ask();
  }
  if (!found) throw new ClockifyProblem('Clockify did not accept this page any more. Reload the page.');
  renewed = false;
  return found;
}

const heading = (task, status) =>
  el(
    'div',
    { className: 'head' },
    el('span', { className: `dot ${status}` }),
    el('strong', {}, STATUS[status] ?? status),
    el('span', { className: 'quiet asked', title: task.asked }, task.asked)
  );

/**
 * Copy text. Clockify's frame gives the page no clipboard permission, so the
 * older way comes first: it needs only the press on the button.
 */
async function copyText(text, note, from) {
  const box = el('textarea', { value: text, readOnly: true, className: 'copied' });
  document.body.append(box);
  box.select();
  let done = false;
  try {
    done = document.execCommand('copy') || (await navigator.clipboard.writeText(text).then(() => true));
  } catch {
    // Said below.
  }
  box.remove();
  if (!done && from) getSelection().selectAllChildren(from);
  note.textContent = done ? 'Copied.' : 'Select the text and press Ctrl+C or Cmd+C to copy it.';
}

/**
 * Clockify shows add-ons in a frame whose windows cannot open automatio.ai, so
 * its address is shown to be copied, and the person brings a key back.
 */
function showConnect(reason) {
  screen++;
  const problem = el('p', { className: 'problem', role: 'alert' });
  const note = el('span', { className: 'quiet', role: 'status' });
  const address = el('code', {}, KEYS_PAGE);
  const field = el('input', { type: 'text', id: 'key', className: 'secret', required: true, autocomplete: 'off', spellcheck: false, placeholder: 'aut_' });
  const button = el('button', { type: 'submit', className: 'main' }, 'Connect Automatio');
  show(
    root,
    reason && el('p', { className: 'problem' }, reason),
    el('p', {}, 'Automatio is an AI agent. In Clockify it turns your tracked time into a written report, or looks something up on the web for you.'),
    el('p', {}, 'Connect your own Automatio account once. It is free to start: 1,000 credits, no card.'),
    el(
      'ol',
      {},
      el('li', {}, 'Open this address in a new browser tab and sign in, or make an account: ', address, ' ', el('button', { type: 'button', className: 'chip', onclick: () => copyText(KEYS_PAGE, note, address) }, 'Copy address'), ' ', note),
      el('li', {}, 'Make a new key. Tick "Agent runs", limit the agent to "Web & SEO", and set a spend budget.'),
      el('li', {}, 'Copy the key and paste it here.')
    ),
    el(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          problem.textContent = '';
          button.disabled = true;
          try {
            const typed = field.value.trim();
            await checkKey(typed);
            key = typed;
            store.setKey(key);
            start();
          } catch (error) {
            button.disabled = false;
            problem.textContent = error.message;
          }
        },
      },
      el('label', { htmlFor: 'key' }, 'Automatio API key'),
      field,
      el('p', { className: 'quiet' }, 'The key is kept in this browser, for your Clockify user only. Clockify does not get it.'),
      button,
      problem
    )
  );
}

function showForm({ asked = '', withTime = false, from: first, to: last, project: chosen = '' } = {}) {
  screen++;
  const words = el('textarea', { id: 'words', rows: 5, required: true, value: asked, maxLength: 8000 });
  const include = el('input', { type: 'checkbox', id: 'include', checked: withTime });
  const range = first && last ? { from: first, to: last } : period('week');
  const from = el('input', { type: 'date', id: 'from', value: range.from });
  const to = el('input', { type: 'date', id: 'to', value: range.to });
  const project = el('select', { id: 'project' }, el('option', { value: '' }, 'All projects'));
  const found = el('p', { className: 'quiet', role: 'status' });
  const sent = el('pre', { className: 'sent' });
  const details = el('details', { hidden: true }, el('summary', {}, 'See what is sent'), sent);
  const problem = el('p', { className: 'problem', role: 'alert' });
  const button = el('button', { type: 'submit', className: 'main' }, 'Ask Automatio');
  const box = el('fieldset', { hidden: !withTime });
  let entries = [];
  let summary = null;
  let loading = 0;
  let attempt = null;

  function count() {
    summary = summarize(entries, project.value);
    found.textContent = summary.count
      ? `${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}, ${hours(summary.total)} hours`
      : 'No finished time entries of yours in this period.';
    sent.textContent = summary.text;
    details.hidden = !summary.count;
  }

  async function load() {
    const mine = ++loading;
    summary = null;
    details.hidden = true;
    if (!from.value || !to.value || from.value > to.value) {
      found.textContent = 'Choose a first day that is not after the last day.';
      return;
    }
    found.textContent = 'Reading your time entries.';
    try {
      const got = await entriesOf(from.value, to.value, {
        asked: words.value,
        withTime: include.checked,
        from: from.value,
        to: to.value,
        project: project.value || chosen,
      });
      if (mine !== loading) return;
      entries = got;
      const before = project.value || chosen;
      chosen = '';
      project.replaceChildren(
        el('option', { value: '' }, 'All projects'),
        ...projectsOf(entries).map((name) => el('option', { value: name }, name))
      );
      project.value = [...project.options].some((option) => option.value === before) ? before : '';
      count();
    } catch (error) {
      if (mine === loading) found.textContent = error.message;
    }
  }

  const preset = (name, text) =>
    el('button', { type: 'button', className: 'chip', onclick: () => { ({ from: from.value, to: to.value } = period(name)); load(); } }, text);
  box.append(
    el('div', { className: 'chips' }, preset('week', 'Last 7 days'), preset('month', 'This month'), preset('last-month', 'Last month')),
    el(
      'div',
      { className: 'row' },
      el('label', {}, 'From', from),
      el('label', {}, 'To', to),
      el('label', { className: 'wide' }, 'Project', project)
    ),
    found,
    details
  );
  const setInclude = (on) => {
    include.checked = on;
    box.hidden = !on;
    if (on) load();
  };
  include.addEventListener('change', () => setInclude(include.checked));
  from.addEventListener('change', load);
  to.addEventListener('change', load);
  project.addEventListener('change', count);

  async function send(event) {
    event.preventDefault();
    const text = words.value.trim();
    if (!text) return;
    problem.replaceChildren();
    if (include.checked && !summary?.count) {
      problem.textContent = 'There is no tracked time to send yet. Choose another period, or take the tick away.';
      return;
    }
    const task = taskWords({ asked: text, summary: include.checked ? summary : null, from: from.value, to: to.value });
    if (task.length > MAX_TASK_CHARS) {
      problem.textContent = 'This is more than Automatio takes at once. Choose a shorter period or one project.';
      return;
    }
    button.disabled = true;
    button.textContent = 'Starting';
    try {
      // The same words after a lost answer keep their id, so they are paid once.
      if (attempt?.task !== task) attempt = { task, id: crypto.randomUUID() };
      const now = { jobId: await startTask(key, task, attempt.id), asked: text };
      store.setTask(now);
      follow(now);
    } catch (error) {
      if (error.status === 401) {
        showConnect(error.message);
        return;
      }
      button.disabled = false;
      button.textContent = 'Ask Automatio';
      problem.textContent =
        error instanceof ConnectionLost
          ? 'Automatio did not answer. The task may have started: press the button again with the same words and it will not run twice.'
          : error.message;
    }
  }

  show(
    root,
    el(
      'form',
      { onsubmit: send },
      el('label', { htmlFor: 'words' }, 'What should Automatio do?'),
      el(
        'div',
        { className: 'chips' },
        EXAMPLES.map(([name, example, time]) =>
          el('button', { type: 'button', className: 'chip', onclick: () => { words.value = example; setInclude(time); } }, name)
        )
      ),
      words,
      el('label', { className: 'tick' }, include, 'Send my tracked time with it'),
      box,
      el('p', { className: 'quiet' }, 'Your words, and your time entries when the box is ticked, are sent to Automatio. An AI agent writes the answer, so read it before you use it. A task uses your credits and can take several minutes.'),
      button,
      problem
    ),
    el(
      'p',
      { className: 'quiet foot' },
      el('button', { type: 'button', className: 'plain', onclick: () => { key = null; store.setKey(null); store.setTask(null); showConnect(); } }, 'Remove the key from this browser')
    )
  );
  if (withTime) load();
}

function showResult(task, answer) {
  const said = typeof answer.result === 'string' ? answer.result.trim() : '';
  const note = el('span', { className: 'quiet', role: 'status' });
  const text = said && markdown(said);
  show(
    root,
    heading(task, answer.status),
    text || el('p', { className: 'quiet' }, 'There is no text to show. The task is in your Automatio account.'),
    said && answer.status === 'awaiting_input' && el('p', { className: 'quiet' }, 'Answer it in your Automatio account, or start a new task with the missing detail.'),
    text?.querySelector('a') &&
      el('p', { className: 'quiet' }, 'Some websites do not open from inside Clockify. Then right-click the link and open it in a new tab.'),
    el(
      'div',
      { className: 'actions' },
      said && el('button', { type: 'button', onclick: () => copyText(said, note, text) }, 'Copy'),
      el('button', { type: 'button', onclick: () => { store.setTask(null); showForm(); } }, 'New task'),
      typeof answer.creditsSpent === 'number' && el('span', { className: 'quiet' }, `${Math.round(answer.creditsSpent).toLocaleString('en-US')} credits`),
      note
    )
  );
}

async function follow(task) {
  const mine = ++screen;
  const note = el('p', { className: 'quiet', role: 'status' });
  show(
    root,
    heading(task, 'running'),
    el('p', { className: 'quiet' }, 'You can leave this page. The task goes on without it, and the answer is here when you come back.'),
    note,
    el('div', { className: 'actions' }, el('button', { type: 'button', onclick: () => { store.setTask(null); showForm(); } }, 'New task'))
  );
  while (mine === screen) {
    try {
      const answer = await readTask(key, task.jobId);
      if (mine !== screen) return;
      if (FINISHED.includes(answer.status)) {
        showResult(task, answer);
        return;
      }
      note.textContent = '';
    } catch (error) {
      if (mine !== screen) return;
      if (error.status === 401) {
        showConnect(`${error.message} The task is not lost.`);
        return;
      }
      if (error instanceof Refused && error.status !== 429 && error.status !== 503) {
        note.textContent = error.message;
        return;
      }
      note.textContent = error instanceof ConnectionLost ? 'No answer from Automatio. Trying again.' : error.message;
      await wait((error.retryAfter ?? 10) * 1000);
    }
    await wait(PAUSE_MS);
  }
}

function start() {
  const task = store.task();
  const form = store.form();
  store.setForm(null);
  renewed = Boolean(form);
  if (!key) showConnect();
  else if (task) follow(task);
  else showForm(form ?? {});
}

try {
  const query = new URLSearchParams(location.search);
  const token = query.get('auth_token');
  // The token stays out of the address, so it cannot reach a history or a picture.
  if (token) history.replaceState(null, '', location.pathname);
  clockify = { token, claims: await readToken(token) };
  document.documentElement.dataset.theme = clockify.claims.theme === 'DARK' ? 'dark' : 'light';
  store = makeStore(clockify.claims);
  key = store.key();
  start();
} catch (error) {
  show(root, el('p', { className: 'problem' }, error.message));
}
