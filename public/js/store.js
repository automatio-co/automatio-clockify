/**
 * What this browser keeps for one Clockify user in one workspace: the Automatio
 * sign-in and the last task. Two people who share a browser do not share it.
 */
export function makeStore({ workspaceId, user }, storage = window.localStorage) {
  const at = (key) => `automatio:${workspaceId}:${user}:${key}`;
  const read = (key) => {
    try {
      return JSON.parse(storage.getItem(at(key)));
    } catch {
      return null;
    }
  };
  return {
    loadSecret: async (key) => storage.getItem(at(key)),
    storeSecret: async (key, value) => storage.setItem(at(key), value),
    clearSecret: async (key) => {
      try {
        storage.removeItem(at(key));
      } catch {
        // Nothing was kept where storage is refused.
      }
    },
    task: () => read('task'),
    setTask: (task) => {
      try {
        if (task) storage.setItem(at('task'), JSON.stringify(task));
        else storage.removeItem(at('task'));
      } catch {
        // The task goes on without being remembered here.
      }
    },
  };
}
