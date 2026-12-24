// What the page remembers. The program keeps it in its settings file, so the browser and the app window
// share it. localStorage is a copy for the simulation and for a board opened over the network.
const HEAD = { "X-Vramap": "1" };
let shared: Record<string, string> | null = null, changed: Record<string, string> = {}, timer = 0;

const local = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const push = () => {
  clearTimeout(timer); timer = 0;
  if (!Object.keys(changed).length) return;
  void fetch("api/settings", { method: "POST", headers: HEAD, body: JSON.stringify(changed), keepalive: true }).catch(() => { /* the copy stays */ });
  changed = {};
};

if (location.protocol.startsWith("http") && !window.VRAMAP_DEMO && !new URLSearchParams(location.search).has("demo")) {
  // Waits on purpose: the board needs the places of the cards before it draws the first one. The answer comes from this computer.
  try {
    const r = new XMLHttpRequest();
    r.open("GET", "api/settings", false); r.setRequestHeader("X-Vramap", "1"); r.send();
    if (r.status === 200) shared = JSON.parse(r.responseText);
  } catch { /* works without it */ }
  addEventListener("pagehide", push);
}

export const storage = {
  get(k: string) {
    const v = shared?.[k];
    if (v !== undefined) return v;
    const old = local(k);
    if (shared && old !== null) this.set(k, old); // saved by a version without the file
    return old;
  },
  set(k: string, v: string) {
    try { localStorage.setItem(k, v); } catch { /* blocked, the file is enough */ }
    if (shared) { shared[k] = changed[k] = v; timer ||= window.setTimeout(push, 300); }
  },
};
