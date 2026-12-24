// A simulated server with the same data shape as /api/events.
import type { GPU, Placement, State } from "./types";

export const SCENES = ["ok", "hot", "lost", "narrow", "idle"] as const;
export type Scene = (typeof SCENES)[number];

const kinds: [name: string, mem: number, tdp: number, lanes: number][] = [
  ["NVIDIA GeForce RTX 3090", 24576, 350, 16], ["NVIDIA GeForce RTX 3090", 24576, 350, 16],
  ["NVIDIA GeForce RTX 3060", 12288, 170, 8], ["NVIDIA GeForce RTX 4070 Ti SUPER", 16384, 285, 16],
];

export class Demo {
  scene: Scene = "ok";
  private count = 3;
  private t = 0;
  private sim: { temp: number; fan: number; util: number }[] = [];

  get n() { return this.count; }
  set n(v: number) { this.count = Math.max(1, Math.min(8, v)); }

  private wob(i: number, s: number) { return Math.sin(this.t / s + i * 2.1) * .6 + Math.sin(this.t / (s * .37) + i) * .4; }

  step(): State {
    this.t++;
    const { n, scene } = this, lost = scene === "lost", idle = scene === "idle";
    const target = Math.min(1, n - 1); // the card that gets the trouble
    const gpus: GPU[] = [];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const [name, mem, tdp, lanes] = kinds[i % 4], bad = i === target;
      const s = this.sim[i] ||= { temp: 38, fan: 0, util: 0 };
      const hot = scene === "hot" && bad, narrow = scene === "narrow" && bad;
      const load = idle ? 0 : lost ? 0 : hot ? 46 : scene === "hot" ? 55 : scene === "narrow" ? 62 : 90;
      s.util += (Math.max(0, load + (load ? this.wob(i, 7) * 7 : 0)) - s.util) * .5;
      const want = hot ? 91 : 34 + s.util * .32 + i % 4 * 2;
      s.temp += (want - s.temp) * .22;
      const fan = hot ? 0 : s.temp < 45 ? 0 : Math.min(100, (s.temp - 30) * 1.75);
      s.fan += (fan - s.fan) * .4;
      total += mem;
      const base = { id: "sim" + i, index: i, name, memTotal: mem, genMax: 4, widthMax: lanes };
      if (lost && bad) { // the same fields nvidia.go keeps for a card that stopped answering
        gpus.push({ ...base, temp: null, fan: null, util: null, memUsed: null, power: null, powerLimit: null,
          clock: null, clockMax: null, gen: null, width: null, throttle: false, lost: true });
        continue;
      }
      const full = idle || lost ? .02 : .86 + i % 3 * .02;
      gpus.push({ ...base, temp: Math.round(s.temp), fan: s.fan < 4 ? 0 : Math.round(s.fan), util: Math.min(100, Math.round(s.util)),
        memUsed: mem * full, power: 18 + tdp * s.util / 100 * .9, powerLimit: tdp,
        clock: hot ? 780 : idle ? 210 : 1860 + Math.round(this.wob(i, 5) * 30), clockMax: 2100,
        gen: idle ? 1 : 4, width: narrow ? 1 : lanes, throttle: hot && s.temp > 82, lost: false });
    }
    let from = 0;
    const devices = gpus.map((g, i): Placement => {
      const mem = kinds[i % 4][1], to = i === n - 1 ? 79 : from + Math.max(1, Math.round(80 * mem / total)) - 1;
      const d = { device: "CUDA" + i, gpuName: g.name, gpu: i, layers: from + "-" + to, weights: mem * .72, kv: mem * .1 };
      from = to + 1;
      return d;
    });
    return {
      time: Date.now(), version: "demo", machine: "", gpus,
      host: { cpu: "AMD EPYC 7302P", cpuUtil: idle ? 2 : 14 + this.wob(1, 6) * 5, cpuTemp: idle ? 39 : 52 + this.wob(3, 9) * 2, ramUsed: 18400, ramTotal: 65536 },
      model: idle || lost ? null : { source: "log", name: "Llama 3.3 70B Instruct", layersOnGpu: 80, layersTotal: 80, devices },
    };
  }
}
