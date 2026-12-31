import { NotConnected, disconnect, loadConnection, saveConnection } from './auth.js';
import { ConnectionLost, FINISHED, Refused, readTask, startTask, wait } from './automatio.js';
import { ClockifyProblem, askForToken, readToken, timeEntries } from './clockify.js';
import { AUTOMATIO, MAX_TASK_CHARS } from './config.js';
import { endOf, hours, period, projectsOf, startOf, summarize, taskWords } from './report.js';
import { makeStore } from './store.js';
import { el, link, markdown, show } from './ui.js';

const root = document.getElementById('app');
const PAUSE_MS = 3000;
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
/** Counts screens, so the loop of an older one ends by itself. */
let screen = 0;

/** The person's entries; a token that ran out is renewed once. */
async function entriesOf(from, to) {
  const ask = () => timeEntries({ ...clockify, from: startOf(from), to: endOf(to) });
  let found = clockify.claims.exp * 1000 > Date.now() + 5000 ? await ask() : null;
  if (!found) {
    const token = await askForToken();
    clockify = { token, claims: await readToken(token) };
    found = await ask();
  }
  if (!found) throw new ClockifyProblem('Clockify did not accept this page any more. Reload the page.');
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
const openTask = (task) => link(`${AUTOMATIO}/chat/${encodeURIComponent(task.jobId)}`, 'Open in Automatio');

function showConnect(reason) {
  screen++;
  const problem = el('p', { className: 'problem', role: 'alert' });
  window.authorize = async (connection) => {
    try {
      await saveConnection(store, connection);
      await start();
    } catch (error) {
      problem.textContent = error.message;
    }
  };
  show(
    root,
    reason && el('p', {}, reason),
    el('p', {}, 'Automatio is an AI agent. In Clockify it turns your tracked time into a written report, or looks something up on the web for you.'),
    el('p', { className: 'quiet' }, 'You need your own Automatio account. Free to start: 1,000 credits, no card. ', link(`${AUTOMATIO}/pricing`, 'Pricing')),
    el(
      'button',
      {
        type: 'button',
        className: 'main',
        onclick: () => {
          problem.textContent = window.open('./connect.html', 'automatio-connect', 'width=560,height=640')
            ? ''
            : 'The browser blocked the window. Allow pop-ups for Clockify and press the button again.';
        },
      },
      'Connect Automatio'
    ),
    problem
  );
}

function showForm({ asked = '', withTime = false, reason, followUp } = {}) {
  screen++;
  const words = el('textarea', { id: 'words', rows: 5, required: true, value: asked, maxLength: 8000 });
  const include = el('input', { type: 'checkbox', id: 'include', checked: withTime });
  const range = period('week');
  const from = el('input', { type: 'date', id: 'from', value: range.from });
  const to = el('input', { type: 'date', id: 'to', value: range.to });
  const project = el('select', { id: 'project' }, el('option', { value: '' }, 'All projects'));
  const found = el('p', { className: 'quiet', role: 'status' });
  const sent = el('pre', { className: 'sent' });
  const details = el('details', { hidden: true }, el('summary', {}, 'See what is sent'), sent);
  const problem = el('p', { className: 'problem', role: 'alert' }, reason ?? '');
  const button = el('button', { type: 'submit', className: 'main' }, 'Ask Automatio');
  const box = el('fieldset', { hidden: !withTime });
  let entries = [];
  let summary = null;
  let loading = 0;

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
      const got = await entriesOf(from.value, to.value);
      if (mine !== loading) return;
      entries = got;
      const before = project.value;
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
      const { tool } = (await loadConnection(store)) ?? {};
      const started = await startTask(store, tool ?? 'browse_web', task, followUp);
      const now = { jobId: started.jobId, tool, asked: text, status: 'running', startedAt: Date.now() };
      store.setTask(now);
      follow(now);
    } catch (error) {
      if (error instanceof NotConnected) {
        showConnect(error.message);
        return;
      }
      button.disabled = false;
      button.textContent = 'Ask Automatio';
      problem.append(
        error instanceof ConnectionLost
          ? 'Automatio did not answer. The task may have started: press the button again with the same words within ten minutes and it will not run twice.'
          : error.message
      );
      if (error.url) problem.append(' ', link(error.url, 'Open Automatio'));
    }
  }

  show(
    root,
    el(
      'form',
      { onsubmit: send },
      el('label', { htmlFor: 'words' }, followUp ? 'What should Automatio do next?' : 'What should Automatio do?'),
      !followUp &&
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
      el('button', { type: 'button', className: 'plain', onclick: async () => { await disconnect(store).catch(() => {}); store.setTask(null); showConnect(); } }, 'Disconnect Automatio')
    )
  );
  if (withTime) load();
}

function showResult(task, answer) {
  const said = answer.result || answer.note || '';
  const note = el('span', { className: 'quiet', role: 'status' });
  const copy = el(
    'button',
    {
      type: 'button',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(said);
          note.textContent = 'Copied.';
        } catch {
          // Clockify's frame may not hand on the clipboard: select the text, so Ctrl+C takes it.
          getSelection().selectAllChildren(root.querySelector('.answer'));
          note.textContent = 'The text is selected. Press Ctrl+C or Cmd+C to copy it.';
        }
      },
    },
    'Copy'
  );
  show(
    root,
    heading(task, answer.status),
    said ? markdown(said) : el('p', { className: 'quiet' }, 'There is no text to show. Open the task in Automatio to see what happened.'),
    answer.stoppedAtLimit && el('p', { className: 'quiet' }, 'It stopped at the credit limit of one task.'),
    el(
      'div',
      { className: 'actions' },
      answer.result && copy,
      answer.status !== 'awaiting_input' &&
        el('button', { type: 'button', onclick: () => showForm({ followUp: task.jobId }) }, 'Ask for more'),
      el('button', { type: 'button', onclick: () => { store.setTask(null); showForm(); } }, 'New task'),
      openTask(task),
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
    el('div', { className: 'actions' }, el('button', { type: 'button', onclick: () => { store.setTask(null); showForm(); } }, 'New task'), openTask(task))
  );
  while (mine === screen) {
    try {
      const answer = await readTask(store, task);
      if (mine !== screen) return;
      if (FINISHED.includes(answer.status)) {
        showResult(task, answer);
        return;
      }
      note.textContent = '';
    } catch (error) {
      if (mine !== screen) return;
      if (error instanceof NotConnected) {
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

async function start() {
  if (!(await loadConnection(store))) return showConnect();
  const task = store.task();
  return task ? follow(task) : showForm();
}

try {
  const query = new URLSearchParams(location.search);
  const token = query.get('auth_token');
  // The token stays out of the address, so it cannot reach a history or a picture.
  if (token) history.replaceState(null, '', location.pathname);
  clockify = { token, claims: await readToken(token) };
  document.documentElement.dataset.theme = clockify.claims.theme === 'DARK' ? 'dark' : 'light';
  store = makeStore(clockify.claims);
  await start();
} catch (error) {
  show(root, el('p', { className: 'problem' }, error.message));
}
