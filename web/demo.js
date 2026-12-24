// A simulated server with the same data shape as /api/events.
const Demo = (() => {
  const kinds = [["NVIDIA GeForce RTX 3090", 24576, 350, 16], ["NVIDIA GeForce RTX 3090", 24576, 350, 16],
    ["NVIDIA GeForce RTX 3060", 12288, 170, 8], ["NVIDIA GeForce RTX 4070 Ti SUPER", 16384, 285, 16]];
  let n = 3, scene = "ok", sim = [], t = 0;
  const wob = (i, s) => Math.sin(t / s + i * 2.1) * .6 + Math.sin(t / (s * .37) + i) * .4;
  const target = i => i === Math.min(1, n - 1); // the card that gets the trouble
  function step() {
    t++;
    const lost = scene === "lost", idle = scene === "idle";
    const gpus = [];
    for (let i = 0; i < n; i++) {
      const [name, mem, tdp, lanes] = kinds[i % 4], bad = target(i);
      const s = sim[i] ||= { temp: 38, fan: 0, util: 0 };
      const hot = scene === "hot" && bad, narrow = scene === "narrow" && bad;
      const load = idle ? 0 : lost ? 0 : hot ? 46 : scene === "hot" ? 55 : scene === "narrow" ? 62 : 90;
      s.util += (Math.max(0, load + (load ? wob(i, 7) * 7 : 0)) - s.util) * .5;
      const want = hot ? 91 : 34 + s.util * .32 + i % 4 * 2;
      s.temp += (want - s.temp) * .22;
      const fan = hot ? 0 : s.temp < 45 ? 0 : Math.min(100, (s.temp - 30) * 1.75);
      s.fan += (fan - s.fan) * .4;
      const base = { id: "sim" + i, index: i, name, memTotal: mem, genMax: 4, widthMax: lanes };
      if (lost && bad) { gpus.push({ ...base, lost: true }); continue; }
      const full = idle || lost ? .02 : .86 + i % 3 * .02;
      gpus.push({ ...base, temp: Math.round(s.temp), fan: s.fan < 4 ? 0 : Math.round(s.fan), util: Math.min(100, Math.round(s.util)),
        memUsed: mem * full, power: 18 + tdp * s.util / 100 * .9, powerLimit: tdp, clock: hot ? 780 : idle ? 210 : 1860 + Math.round(wob(i, 5) * 30), clockMax: 2100,
        gen: idle ? 1 : 4, width: narrow ? 1 : lanes, throttle: hot && s.temp > 82, lost: false });
    }
    let from = 0;
    const total = gpus.reduce((a, g) => a + g.memTotal, 0);
    const devices = gpus.map((g, i) => {
      const to = i === n - 1 ? 79 : from + Math.max(1, Math.round(80 * g.memTotal / total)) - 1;
      const d = { device: "CUDA" + i, gpu: i, layers: from + "-" + to, weights: g.memTotal * .72, kv: g.memTotal * .1 };
      from = to + 1; return d;
    });
    return { time: Date.now(), version: "demo", error: "", gpus,
      host: { cpu: "AMD EPYC 7302P", cpuUtil: idle ? 2 : 14 + wob(1, 6) * 5, cpuTemp: idle ? 39 : 52 + wob(3, 9) * 2, ramUsed: 18400, ramTotal: 65536 },
      model: idle || lost ? null : { name: "Llama 3.3 70B Instruct", layersOnGpu: 80, layersTotal: 80, devices } };
  }
  return { step, get n() { return n; }, set n(v) { n = Math.max(1, Math.min(8, v)); }, get scene() { return scene; }, set scene(v) { scene = v; },
    warm() { for (let i = 0; i < 25; i++) step(); } };
})();
