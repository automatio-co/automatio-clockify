/**
 * The window between the Clockify panel and Automatio. Automatio's own pages cut every
 * window that opened them (Cross-Origin-Opener-Policy), so the sign-in opens in
 * a second window: this one keeps its line to the panel, hears the answer from
 * callback.html over a channel, and passes the connection on.
 */
import { startSignIn } from './auth.js';
import { findTaskTool } from './automatio.js';

const button = document.getElementById('go');
const status = document.getElementById('status');
const channel = new BroadcastChannel('automatio-sign-in');
let signIn;

async function prepare() {
  signIn = await startSignIn();
  button.disabled = false;
}

button.addEventListener('click', () => {
  status.textContent = 'Go on in the window that opened.';
  if (!window.open(signIn.url, 'automatio-sign-in', 'width=620,height=760')) {
    status.textContent = 'The browser blocked the window. Allow pop-ups for this page and press the button again.';
  }
});

channel.addEventListener('message', async ({ data }) => {
  if (data.type !== 'answer' || data.state !== signIn?.state) return;
  channel.postMessage({ type: 'heard' });
  button.disabled = true;
  status.textContent = 'Connecting.';
  try {
    const tokens = await signIn.finish(data);
    const tool = await findTaskTool(tokens.access);
    if (!tool) {
      throw new Error('This connection cannot run tasks yet. Sign in again and tick "Use a cloud browser" before you press Allow.');
    }
    window.opener.authorize({ ...tokens, tool });
    status.textContent = 'Connected. You can close this window.';
    window.close();
  } catch (error) {
    status.textContent = error.message;
    // A sign-in works once: the next press needs a new one.
    await prepare();
  }
});

let fromPanel = false;
try {
  fromPanel = typeof window.opener?.authorize === 'function';
} catch {
  // Opened by a page of another site.
}
if (fromPanel) await prepare();
else status.textContent = 'Open Automatio in Clockify and press "Connect Automatio" there.';
