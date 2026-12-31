/**
 * What this browser keeps for one Clockify user in one workspace: their
 * Automatio key, the last task and, while Clockify renews the page, the form. Two people who share a browser do not share it.
 */
export function makeStore({ workspaceId, user }, storage = window.localStorage) {
  const at = (name) => `automatio:${workspaceId}:${user}:${name}`;
  const read = (name) => {
    try {
      return JSON.parse(storage.getItem(at(name)));
    } catch {
      return null;
    }
  };
  /** False when the browser refuses storage to a page inside another one. */
  const write = (name, value) => {
    try {
      if (value) storage.setItem(at(name), JSON.stringify(value));
      else storage.removeItem(at(name));
      return true;
    } catch {
      return false;
    }
  };
  return {
    key: () => read('key'),
    setKey: (key) => write('key', key),
    task: () => read('task'),
    setTask: (task) => write('task', task),
    form: () => read('form'),
    setForm: (form) => write('form', form),
  };
}
