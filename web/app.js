const T = {
  en: { log: "Open llama.cpp log", other: "Русский", fit: "Fit", cards: n => n + (n === 1 ? " card" : " cards"),
    ok: "Working", hot: "Fan failed", lost: "Card lost", narrow: "Bad riser", idle: "Idle", server: "Processor", ram: "Memory", model: "Model",
    load: "load", W: "W", GB: "GB", layers: "layers", noConn: "no connection", close: "Close",
    waiting: "Reading the hardware", noSmi: "nvidia-smi was not found. Install the NVIDIA driver.", smiBad: "nvidia-smi does not answer. Check the driver.", offline: "gpuboard has stopped, the numbers are old", allOk: "Everything works", sim: "Simulation. ",
    pHot: g => `GPU ${g.index} is at ${g.temp} °C and has slowed down`, pWarm: g => `GPU ${g.index} is hot, ${g.temp} °C`, pLost: g => `GPU ${g.index} does not answer, check its power and riser`, pNarrow: g => `GPU ${g.index} uses ${g.width} of ${g.widthMax} PCIe lanes, check the riser`, pMem: g => `GPU ${g.index} is almost out of memory`,
    of: "of", temp: "Temperature", util: "Load", fan: "Fan", stopped: "stopped", noSensor: "no sensor", power: "Power", clock: "Clock", mem: "Memory", pcie: "PCIe", gen: "gen", weights: "Weights", kv: "Cache", lay: "Layers", onGpu: "On cards",
    fanNote: "This card has no fan sensor, so the fan on the board follows its load.", lineNote: "The light on the line follows the card load. It is not measured traffic.", tempLast: "Temperature, last two minutes",
    noLog: "open its log", logHelp: "Start llama-server with -v, save its output and open that file here.", logOk: "Log loaded", logBad: "This log does not say where the model went, start llama-server with -v", logDemo: "The simulation does not read logs" },
  ru: { log: "Открыть лог llama.cpp", other: "English", fit: "Вписать", cards: n => n + " " + (n === 1 ? "карта" : n < 5 ? "карты" : "карт"),
    ok: "Работает", hot: "Встал вентилятор", lost: "Карта отвалилась", narrow: "Плохой райзер", idle: "Простой", server: "Процессор", ram: "Память", model: "Модель",
    load: "загрузка", W: "Вт", GB: "ГБ", layers: "слои", noConn: "нет связи", close: "Закрыть",
    waiting: "Опрашиваю железо", noSmi: "nvidia-smi не найден, поставь драйвер NVIDIA", smiBad: "nvidia-smi не отвечает, проверь драйвер", offline: "gpuboard остановлен, цифры старые", allOk: "Всё работает", sim: "Симуляция. ",
    pHot: g => `GPU ${g.index} нагрелась до ${g.temp} °C и сбросила частоту`, pWarm: g => `GPU ${g.index} горячая, ${g.temp} °C`, pLost: g => `GPU ${g.index} не отвечает, проверь питание и райзер`, pNarrow: g => `GPU ${g.index} работает на ${g.width} из ${g.widthMax} линий PCIe, проверь райзер`, pMem: g => `У GPU ${g.index} почти кончилась память`,
    of: "из", temp: "Температура", util: "Загрузка", fan: "Вентилятор", stopped: "стоит", noSensor: "нет датчика", power: "Питание", clock: "Частота", mem: "Память", pcie: "PCIe", gen: "поколение", weights: "Веса", kv: "Кэш", lay: "Слои", onGpu: "На картах",
    fanNote: "У карты нет датчика вентилятора, поэтому на борде он крутится по загрузке.", lineNote: "Свет на линии идёт по загрузке карты, это не измеренный трафик.", tempLast: "Температура за две минуты",
    noLog: "открой её лог", logHelp: "Запусти llama-server с ключом -v, сохрани вывод и открой этот файл здесь.", logOk: "Лог загружен", logBad: "В логе не видно, куда легла модель, запусти llama-server с ключом -v", logDemo: "Симуляция логи не читает" }
};
const $ = id => document.getElementById(id), NS = "http://www.w3.org/2000/svg", W = 264, H = 208;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { } } };
let lang = store.get("lang") || ((navigator.language || "").startsWith("ru") ? "ru" : "en"), L = T[lang];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const demo = window.GPUBOARD_DEMO || new URLSearchParams(location.search).has("demo");
let state = null, online = true, shape = "", selected = null, note = "", touched = false;
const nodes = new Map(), hist = new Map(), cam = { x: 0, y: 0, z: 1 };
let moved = {}; if (!demo) try { moved = JSON.parse(store.get("places")) || {}; } catch { }

const svg = (tag, a = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); parent?.append(e); return e; };
const div = (cls, parent, tag = "div") => { const e = document.createElement(tag); e.className = cls; parent?.append(e); return e; };
const set = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const has = v => v !== null && v !== undefined;
const fmt = (v, d = 0) => new Intl.NumberFormat(lang, { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const gb = m => fmt(m / 1024, 1), short = s => s.replace(/^NVIDIA\s+/, "").replace(/^GeForce\s+/, "");
const cpuName = s => s.replace(/\((R|TM)\)/gi, "").replace(/\s+(CPU\s*)?@.*$/, "").replace(/\s+\d+-Core Processor.*$/, "").replace(/\s+/g, " ").trim();
const isHot = g => !g.lost && (g.throttle || g.temp >= 88), isWarm = g => !g.lost && !isHot(g) && g.temp >= 80;
const isNarrow = g => !g.lost && has(g.width) && has(g.widthMax) && g.width * 4 <= g.widthMax;
const place = d => state.model?.devices.find(x => x.gpu === d.index);

// Every card has its own color, used on its line, fans, memory bar and layers. Red and amber stay free for trouble.
const COLORS = ["#4f9fe6", "#3dbb9a", "#d97fae", "#a9bd4b", "#82cbe8", "#cbb086", "#5f9f5c", "#b58fd0"];
const colorOf = g => COLORS[state.gpus.findIndex(x => x.id === g.id) % COLORS.length];
const fansOf = g => /\b(3080|3090|4080|4090|5080|5090|7900|9070)\b/.test(g.name) ? 3 : /\b(3050|1650|1630|A2000)\b/.test(g.name) ? 1 : 2;
function icon(kind, count = 2) {
  const s = svg("svg", { viewBox: "0 0 34 20", class: "ico", "aria-hidden": "true" });
  if (kind === "gpu") {
    svg("path", { d: "M1.5 1V19M1.5 3.500H32.500V15.500H1.500M7 15.500V18.500H19V15.5" }, s);
    const step = 27 / count; for (let i = 0; i < count; i++) { const x = 4 + step * (i + .5); svg("circle", { cx: x, cy: 9.5, r: 3.7 }, s); svg("circle", { cx: x, cy: 9.5, r: .8 }, s); }
  } else if (kind === "cpu") svg("path", { d: "M10 3H24V17H10ZM14 7H20V13H14ZM13 3V.5M17 3V.5M21 3V.5M13 17V19.500M17 17V19.500M21 17V19.500M10 6H7.500M10 10H7.500M10 14H7.500M24 6H26.500M24 10H26.500M24 14H26.5" }, s);
  else if (kind === "ram") svg("path", { d: "M2 5H32V14H2ZM6 8H11V11H6ZM14.5 8H19.500V11H14.500ZM23 8H28V11H23ZM5 14V17M9 14V17M13 14V17M21 14V17M25 14V17M29 14V17" }, s);
  else svg("path", { d: "M17 2L31 7L17 12L3 7ZM3 10.500L17 15.500L31 10.500M3 14L17 19L31 14" }, s);
  return s;
}

function fan(parent, x, r) {
  const g = svg("g", { transform: `translate(${x} 70)` }, parent);
  svg("circle", { r: r + 2.5, fill: "#0c0d0e" }, g);
  const rot = svg("g", {}, g), k = r / 50;
  for (let i = 0; i < 11; i++) {
    const b = svg("g", { transform: `rotate(${i * 360 / 11}) scale(${k})` }, rot);
    svg("path", { d: "M13-6C20-21 34-28 45-21Q49-13 50-4C41-13 27-12 15 4Z", fill: i % 11 ? "#3a3c40" : "#474a4f" }, b);
    svg("path", { d: "M13-6C20-21 34-28 45-21", class: "edge" }, b);
  }
  svg("circle", { r: r * .27, fill: "#1c1d1f" }, rot);
  svg("path", { d: `M${-r * .1} 0H${r * .1}`, class: "mark" }, rot);
  svg("circle", { r: r + 2.5, fill: "none", stroke: "#4b4e53" }, g);
  return rot;
}
const pictures = {
  gpu(n, p, g) {
    if (!has(g.fan) && !g.lost && !/GeForce|TITAN/i.test(g.name)) for (let i = 0; i < 29; i++) svg("rect", { x: 21 + i * 7.8, y: 24, width: 3.4, height: 92, fill: "#3a3c40" }, p);
    else n.fans = [fan(p, 70, 53), fan(p, 194, 53)];
  },
  cpu(n, p) {
    for (let i = 0; i < 9; i++) { const o = 38 + i * 8; svg("path", { d: `M84 ${o}H180M${o + 62} 22V118`, stroke: "#4b4e53" }, p); }
    svg("rect", { x: 92, y: 30, width: 80, height: 80, fill: "#2b2d30" }, p);
    n.fill = svg("rect", { x: 92, y: 110, width: 80, height: 0, fill: "#777a80" }, p);
  },
  ram(n, p) {
    n.sticks = [0, 1, 2, 3].map(i => { svg("rect", { x: 78 + i * 30, y: 22, width: 18, height: 96, fill: "#2b2d30" }, p); return svg("rect", { x: 78 + i * 30, width: 18, fill: "#777a80" }, p); });
  },
  model(n, p) { n.strip = svg("g", {}, p); }
};

function makeNode(id, kind, g) {
  const n = { id, kind, angle: 0, speed: 0, flow: Math.random() }, c = n.el = div("card", $("cards"));
  c.tabIndex = 0; c.setAttribute("role", "button");
  pictures[kind](n, svg("svg", { viewBox: "0 0 264 140", "aria-hidden": "true" }, c), g);
  const b = div("body", c), head = div("head", b); head.append(icon(kind, g && fansOf(g))); n.name = div("name", head); n.big = div("big", b); n.sub = div("sub", b); n.mem = div("mem", c);
  c.addEventListener("keydown", e => {
    const d = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(id); }
    else if (d) { e.preventDefault(); n.x += d[0]; n.y += d[1]; keep(n); paint(); }
  });
  let from = null;
  c.addEventListener("pointerdown", e => { if (e.button) return; e.stopPropagation(); from = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y, go: false }; c.setPointerCapture(e.pointerId); });
  c.addEventListener("pointermove", e => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (!from.go && Math.hypot(dx, dy) < 5) return;
    from.go = true; n.x = from.nx + dx / cam.z; n.y = from.ny + dy / cam.z; paint();
  });
  c.addEventListener("pointerup", () => { if (!from) return; if (from.go) keep(n); else select(id); from = null; });
  c.addEventListener("pointercancel", () => { from = null; });
  if (kind !== "cpu") {
    const l = n.line = svg("g", {}, $("lines"));
    n.path = svg("path", {}, l); n.run = svg("path", { class: "run", pathLength: 100, "stroke-dasharray": "5 95" }, l); n.label = svg("text", {}, l);
  }
  nodes.set(id, n); return n;
}
function keep(n) { touched = true; moved[n.id] = [Math.round(n.x), Math.round(n.y)]; if (!demo) store.set("places", JSON.stringify(moved)); }

function build() {
  const old = new Map(nodes); nodes.clear(); $("cards").replaceChildren(); $("lines").replaceChildren();
  const gs = state.gpus, two = gs.length > 4, right = two ? Math.ceil(gs.length / 2) : gs.length, step = 244, col = 470;
  const put = (id, kind, x, y, g) => { const n = makeNode(id, kind, g), o = old.get(id); [n.x, n.y] = moved[id] || [x, y]; if (o) { n.angle = o.angle; n.speed = o.speed; } };
  put("cpu", "cpu", 0, 0);
  put("ram", "ram", two ? 0 : -col, two ? -step * 1.25 : -step * .6);
  put("model", "model", two ? 0 : -col, two ? step * 1.25 : step * .6);
  gs.forEach((g, i) => { const r = i < right, k = r ? i : i - right, m = r ? right : gs.length - right; put(g.id, "gpu", r ? col : -col, (k - (m - 1) / 2) * step, g); });
  if (!touched) fit();
  paint();
}
function paint() {
  $("world").style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`;
  const c = nodes.get("cpu"); if (!c) return;
  for (const n of nodes.values()) {
    n.el.style.left = n.x + "px"; n.el.style.top = n.y + "px";
    if (!n.line) continue;
    const dx = n.x - c.x, dy = n.y - c.y, side = Math.abs(dx) > W; let d, a, b;
    if (side) { const s = Math.sign(dx); a = [c.x + (s > 0 ? W : 0), c.y + H / 2]; b = [n.x + (s > 0 ? 0 : W), n.y + H / 2]; const k = Math.max(50, Math.abs(b[0] - a[0]) / 2) * s; d = `M${a}C${a[0] + k} ${a[1]} ${b[0] - k} ${b[1]} ${b}`; }
    else { const s = Math.sign(dy) || 1; a = [c.x + W / 2, c.y + (s > 0 ? H : 0)]; b = [n.x + W / 2, n.y + (s > 0 ? 0 : H)]; const k = Math.max(30, Math.abs(b[1] - a[1]) / 2) * s; d = `M${a}C${a[0]} ${a[1] + k} ${b[0]} ${b[1] - k} ${b}`; }
    n.path.setAttribute("d", d); n.run.setAttribute("d", d);
    n.label.setAttribute("x", (a[0] + b[0]) / 2); n.label.setAttribute("y", (a[1] + b[1]) / 2);
  }
}
function fit() {
  if (!nodes.size) return;
  const v = [...nodes.values()], x0 = Math.min(...v.map(n => n.x)), y0 = Math.min(...v.map(n => n.y)), x1 = Math.max(...v.map(n => n.x)) + W, y1 = Math.max(...v.map(n => n.y)) + H;
  const slim = innerWidth <= 700, top = slim ? 110 : 84, bottom = slim ? 110 : 76, side = slim ? 14 : 36, w = innerWidth - side * 2, h = innerHeight - top - bottom;
  cam.z = Math.max(.15, Math.min(1.15, w / (x1 - x0), h / (y1 - y0)));
  cam.x = side + (w - (x1 - x0) * cam.z) / 2 - x0 * cam.z; cam.y = top + (h - (y1 - y0) * cam.z) / 2 - y0 * cam.z; paint();
}
function zoom(f, x = innerWidth / 2, y = innerHeight / 2) {
  const z = Math.max(.15, Math.min(2.5, cam.z * f)); f = z / cam.z; cam.x = x - (x - cam.x) * f; cam.y = y - (y - cam.y) * f; cam.z = z; touched = true; paint();
}

function problems() {
  const a = [], gs = state.gpus;
  for (const g of gs) if (g.lost) a.push(L.pLost(g));
  for (const g of gs) if (isHot(g)) a.push((g.throttle ? L.pHot : L.pWarm)(g));
  for (const g of gs) { if (isWarm(g)) a.push(L.pWarm(g)); if (isNarrow(g)) a.push(L.pNarrow(g)); if (!g.lost && g.memUsed / g.memTotal > .97) a.push(L.pMem(g)); }
  return a;
}
function update() {
  document.documentElement.lang = lang;
  set($("logBtn"), L.log); set($("lang"), L.other); set($("fit"), L.fit);
  const say = (t, bad) => { set($("status"), (demo ? L.sim : "") + t); $("status").className = bad ? "bad" : ""; };
  if (demo) { set($("count"), L.cards(Demo.n)); for (const b of $("scenes").children) { set(b, L[b.dataset.s]); b.setAttribute("aria-pressed", b.dataset.s === Demo.scene); } }
  if (!state) return say(online ? L.waiting : L.offline, !online);
  const sh = JSON.stringify(state.gpus.map(g => [g.id, g.lost ? 0 : has(g.fan)]));
  if (sh !== shape) { shape = sh; build(); }
  const h = state.host, m = state.model, cpu = nodes.get("cpu"), ram = nodes.get("ram"), mo = nodes.get("model");
  set(cpu.name, cpuName(h.cpu)); set(cpu.sub, has(h.cpuUtil) ? `${L.load} ${Math.round(h.cpuUtil)}%` : L.server);
  set(cpu.big, has(h.cpuTemp) ? Math.round(h.cpuTemp) + "°" : "");
  const f = 80 * (h.cpuUtil || 0) / 100; cpu.fill.setAttribute("height", f); cpu.fill.setAttribute("y", 110 - f);
  const share = has(h.ramTotal) ? h.ramUsed / h.ramTotal : 0;
  set(ram.name, L.ram); set(ram.sub, has(h.ramTotal) ? `${gb(h.ramUsed)} ${L.of} ${fmt(h.ramTotal / 1024)} ${L.GB}` : L.noSensor); set(ram.big, has(h.ramTotal) ? Math.round(share * 100) + "%" : "");
  ram.sticks.forEach(s => { s.setAttribute("height", 96 * share); s.setAttribute("y", 118 - 96 * share); });
  set(mo.name, m?.name || L.model); set(mo.sub, m ? m.layersTotal ? `${L.layers} ${m.layersOnGpu} ${L.of} ${m.layersTotal}` : "" : demo ? L.idle : L.noLog); set(mo.big, "");
  drawModel(mo, m);
  for (const g of state.gpus) {
    const n = nodes.get(g.id), hot = isHot(g), narrow = isNarrow(g), d = place(g); n.g = g;
    n.el.style.setProperty("--c", colorOf(g)); n.line.style.setProperty("--c", colorOf(g));
    n.el.className = "card" + (g.lost ? " lost" : hot ? " hot" : isWarm(g) ? " warm" : "");
    n.line.setAttribute("class", g.lost ? "lost" : hot ? "hot" : narrow ? "narrow" : "");
    set(n.name, short(g.name)); set(n.big, g.lost || !has(g.temp) ? "" : g.temp + "°");
    set(n.sub, g.lost ? L.noConn : `GPU ${g.index}` + (has(g.util) ? `, ${L.load} ${g.util}%` : ""));
    n.mem.style.width = g.lost || !has(g.memUsed) ? 0 : g.memUsed / g.memTotal * 100 + "%";
    set(n.label, g.lost ? L.noConn : narrow ? `x${g.width} ${L.of} x${g.widthMax}` : d?.layers ? `${L.layers} ${d.layers.split(",")[0].replace("-", "–")}` : d ? `${gb(d.weights + d.kv)} ${L.GB}` : has(g.width) ? "x" + g.width : "");
    n.el.setAttribute("aria-label", `GPU ${g.index} ${g.name}, ${g.lost ? L.noConn : g.temp + " °C"}`);
  }
  for (const [id, t] of [["cpu", L.server], ["ram", L.ram], ["model", L.model]]) { nodes.get(id).el.className = "card"; nodes.get(id).el.setAttribute("aria-label", t); }
  nodes.get(selected)?.el.classList.add("sel");
  const bad = problems();
  if (!online) say(L.offline, true); else if (note) say(note); else if (!state.gpus.length) say(state.error === "nvidia-smi-failed" ? L.smiBad : L.noSmi, true); else say(bad[0] || L.allOk, bad.length > 0);
  panel();
}
// One bar is one layer when the log lists them, otherwise a share of the weights. Each card has its own shade.
function drawModel(n, m) {
  const key = JSON.stringify([m, state.gpus.map(g => g.id)]); if (n.key === key) return; n.key = key; n.strip.replaceChildren();
  const count = 48;
  const sum = m ? m.devices.reduce((a, d) => a + d.weights, 0) : 0; let acc = 0, k = 0;
  for (let i = 0; i < count; i++) {
    let fill = "#2b2d30";
    if (sum) { while (k < m.devices.length - 1 && (i + .5) / count > (acc + m.devices[k].weights) / sum) acc += m.devices[k++].weights; const g = state.gpus.find(g => g.index === m.devices[k].gpu); fill = g ? colorOf(g) : "#55585d"; }
    svg("rect", { x: 24 + i * 4.5, y: 36, width: 2.6, height: 68, fill }, n.strip);
  }
}

function select(id) { selected = selected === id ? null : id; update(); }
let panelKey = "";
function panel() {
  const box = $("panel"), n = nodes.get(selected); box.hidden = !n; if (!n) { panelKey = ""; return; }
  if (selected + lang !== panelKey) box.classList.toggle("west", cam.x + (n.x + W / 2) * cam.z > innerWidth / 2);
  const rows = [], notes = [], h = state.host, m = state.model; let title = n.name.textContent, chart = null;
  const add = (k, v) => v && rows.push([k, v]);
  if (n.kind === "gpu") {
    const g = n.g, d = place(g); title = `GPU ${g.index}, ${short(g.name)}`;
    if (g.lost) add(L.pcie, L.noConn); else {
      add(L.temp, has(g.temp) ? g.temp + " °C" : L.noSensor); add(L.util, has(g.util) ? g.util + "%" : L.noSensor);
      add(L.fan, !has(g.fan) ? L.noSensor : g.fan === 0 ? L.stopped : g.fan + "%");
      add(L.power, has(g.power) && `${Math.round(g.power)}${has(g.powerLimit) ? ` ${L.of} ${Math.round(g.powerLimit)}` : ""} ${L.W}`);
      add(L.clock, has(g.clock) && fmt(g.clock) + " MHz"); add(L.mem, has(g.memUsed) && `${gb(g.memUsed)} ${L.of} ${fmt(g.memTotal / 1024)} ${L.GB}`);
      add(L.pcie, has(g.width) && `x${g.width}${g.width < g.widthMax ? ` ${L.of} x${g.widthMax}` : ""}, ${L.gen} ${g.gen}`);
      if (d) { add(L.lay, d.layers.replaceAll("-", "–")); add(L.weights, gb(d.weights) + " " + L.GB); add(L.kv, d.kv > 0 && gb(d.kv) + " " + L.GB); }
      chart = (hist.get(g.id) || []); notes.push(L.lineNote); if (!has(g.fan)) notes.push(L.fanNote);
    }
  } else if (n.kind === "cpu") { add(L.temp, has(h.cpuTemp) ? Math.round(h.cpuTemp) + " °C" : L.noSensor); add(L.util, has(h.cpuUtil) && Math.round(h.cpuUtil) + "%"); }
  else if (n.kind === "ram") add(L.ram, n.sub.textContent);
  else if (m) { if (m.layersTotal) add(L.onGpu, `${m.layersOnGpu} ${L.of} ${m.layersTotal}`); for (const d of m.devices) add(d.gpu < 0 ? d.device : "GPU " + d.gpu, `${gb(d.weights)} ${L.GB}`); }
  else notes.push(L.logHelp);
  const key = selected + lang;
  if (key !== panelKey) {
    panelKey = key; box.replaceChildren();
    const c = div("", box, "button"); c.id = "close"; c.textContent = "×"; c.setAttribute("aria-label", L.close); c.onclick = () => { const e = n.el; select(selected); e.focus(); };
    div("", box, "h2"); div("", box, "dl"); div("notes", box);
  }
  box.querySelector("h2").textContent = title; box.style.setProperty("--c", n.kind === "gpu" ? colorOf(n.g) : "");
  box.querySelector("dl").replaceChildren(...rows.flatMap(([k, v]) => { const a = document.createElement("dt"), b = document.createElement("dd"); a.textContent = k; b.textContent = v; return [a, b]; }));
  const nt = box.querySelector(".notes"); nt.replaceChildren();
  if (chart?.length > 1) { const s = svg("svg", { viewBox: "0 0 119 100", preserveAspectRatio: "none", role: "img", "aria-label": L.tempLast }, nt); svg("polyline", { points: chart.map((v, i) => has(v) ? `${120 - chart.length + i},${98 - Math.min(100, v) * .96}` : "").join(" ") }, s); }
  for (const t of notes) div("", nt, "p").textContent = t;
}

function log(s) { for (const g of s.gpus) { const r = hist.get(g.id) || []; r.push(g.temp); if (r.length > 120) r.shift(); hist.set(g.id, r); } }
function accept(s) { s.gpus ||= []; state = s; online = true; log(s); update(); }

let last = 0;
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  for (const n of nodes.values()) if (n.kind === "gpu" && n.g) {
    const g = n.g, off = !online || g.lost || still.matches, util = off ? 0 : g.util || 0;
    // Slower than a real fan on purpose: above this speed the blades would seem to turn backwards on a 60 Hz screen.
    const pct = off ? 0 : has(g.fan) ? g.fan : util;
    n.speed += ((pct > 0 ? 80 + pct * 4.6 : 0) - n.speed) * Math.min(1, dt * 1.4);
    if (n.speed > .5 && n.fans) { n.angle = (n.angle + n.speed * dt) % 360; n.fans[0].setAttribute("transform", `rotate(${n.angle.toFixed(1)})`); n.fans[1].setAttribute("transform", `rotate(${(n.angle + 17).toFixed(1)})`); }
    n.flow = (n.flow + dt * (.12 + util * .0045)) % 1;
    n.run.style.display = util > 1 ? "" : "none"; n.run.style.strokeDashoffset = (100 - n.flow * 100).toFixed(2);
  } else if (n.run) n.run.style.display = "none";
  requestAnimationFrame(frame);
}

const space = $("space"), fingers = new Map(); let pinch = 0;
space.addEventListener("pointerdown", e => { fingers.set(e.pointerId, [e.clientX, e.clientY]); space.setPointerCapture(e.pointerId); space.classList.add("pan"); pinch = 0; });
space.addEventListener("pointermove", e => {
  const p = fingers.get(e.pointerId); if (!p) return;
  if (fingers.size === 1) { cam.x += e.clientX - p[0]; cam.y += e.clientY - p[1]; touched = true; paint(); }
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; }
});
for (const t of ["pointerup", "pointercancel"]) space.addEventListener(t, e => { fingers.delete(e.pointerId); pinch = 0; if (!fingers.size) space.classList.remove("pan"); });
space.addEventListener("wheel", e => { e.preventDefault(); zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * .0016), e.clientX, e.clientY); }, { passive: false });
addEventListener("resize", () => { if (!touched) fit(); });
addEventListener("keydown", e => { if (e.key === "Escape" && selected) select(selected); });
$("in").onclick = () => zoom(1.25); $("out").onclick = () => zoom(.8);
$("fit").onclick = () => { moved = {}; if (!demo) store.set("places", "{}"); touched = false; if (state) { build(); update(); } };
$("lang").onclick = () => { lang = lang === "ru" ? "en" : "ru"; L = T[lang]; store.set("lang", lang); update(); };

function say(t) { note = t; update(); clearTimeout(say.t); say.t = setTimeout(() => { note = ""; update(); }, 6000); }
async function send(file) {
  if (!file) return; if (demo) return say(L.logDemo);
  try { const r = await fetch("api/log", { method: "POST", headers: { "X-Gpuboard": "1" }, body: file }); say(r.ok ? L.logOk : L.logBad); } catch { online = false; update(); }
}
$("logBtn").onclick = () => $("logFile").click();
$("logFile").onchange = e => { send(e.target.files[0]); e.target.value = ""; };
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); send(e.dataTransfer.files[0]); });

if (demo) {
  $("demo").hidden = false; $("logBtn").hidden = true;
  for (const s of ["ok", "hot", "lost", "narrow", "idle"]) { const b = div("", $("scenes"), "button"); b.dataset.s = s; b.onclick = () => { Demo.scene = s; accept(Demo.step()); }; }
  const count = d => { Demo.n += d; accept(Demo.step()); };
  $("less").onclick = () => count(-1); $("more").onclick = () => count(1);
  for (let i = 0; i < 60; i++) log(Demo.step());
  accept(Demo.step()); setInterval(() => accept(Demo.step()), 1000);
} else {
  update(); const es = new EventSource("api/events");
  es.onmessage = e => accept(JSON.parse(e.data)); es.onerror = () => { online = false; update(); };
}
requestAnimationFrame(frame);
