// The drawings on the cards. Colors come from --c, which the card sets.
import { memo, type CSSProperties, type ReactNode, type Ref } from "react";
import { colorOf, has } from "./gpu";
import type { GPU, State } from "./types";

export type Kind = "cpu" | "ram" | "model" | "gpu";

const fansOf = (name: string) => /\b(3080|3090|4080|4090|5080|5090|7900|9070)\b/.test(name) ? 3 : /\b(3050|1650|1630|A2000)\b/.test(name) ? 1 : 2;

const ICONS = {
  gpu: "M1.5 1V19M1.5 3.500H32.500V15.500H1.500M7 15.500V18.500H19V15.5",
  cpu: "M10 3H24V17H10ZM14 7H20V13H14ZM13 3V.5M17 3V.5M21 3V.5M13 17V19.500M17 17V19.500M21 17V19.500M10 6H7.500M10 10H7.500M10 14H7.500M24 6H26.500M24 10H26.500M24 14H26.5",
  ram: "M2 5H32V14H2ZM6 8H11V11H6ZM14.5 8H19.500V11H14.500ZM23 8H28V11H23ZM5 14V17M9 14V17M13 14V17M21 14V17M25 14V17M29 14V17",
  model: "M17 2L31 7L17 12L3 7ZM3 10.500L17 15.500L31 10.500M3 14L17 19L31 14",
};

export const Icon = memo(function Icon({ kind, name = "" }: { kind: Kind; name?: string }) {
  const count = kind === "gpu" ? fansOf(name) : 0;
  return (
    <svg viewBox={kind === "cpu" ? "6 -.5 22 21" : "0 0 34 20"} className={"ico " + kind} aria-hidden="true">
      <path d={ICONS[kind]} />
      {Array.from({ length: count }, (_, i) => {
        const x = 4 + 27 / count * (i + .5);
        return <g key={i}><circle cx={x} cy={9.5} r={3.7} /><circle cx={x} cy={9.5} r={.8} /></g>;
      })}
    </svg>
  );
});

const R = 53, BLADES = Array.from({ length: 11 }, (_, i) => i);

// The turning group has no transform here: board.ts owns it.
const Fan = memo(function Fan({ x, turn }: { x: number; turn: Ref<SVGGElement> }) {
  return (
    <g transform={`translate(${x} 70)`}>
      <circle r={R + 2.5} fill="#0c0d0e" />
      <g ref={turn}>
        {BLADES.map(i => (
          <g key={i} transform={`rotate(${i * 360 / 11}) scale(${R / 50})`}>
            <path d="M13-6C20-21 34-28 45-21Q49-13 50-4C41-13 27-12 15 4Z" fill={i ? "#3a3c40" : "#474a4f"} />
            <path d="M13-6C20-21 34-28 45-21" className="edge" />
          </g>
        ))}
        <circle r={R * .27} fill="#1c1d1f" />
        <path d={`M${-R * .1} 0H${R * .1}`} className="mark" />
      </g>
      <circle r={R + 2.5} fill="none" stroke="#4b4e53" />
    </g>
  );
});

// The plate around the fans, with a strip in the color of the card. Its halves slide apart when the card opens.
const PLATE = ["M132 24L110 8H20L8 22V118L20 132H110L132 116", "M132 24L154 8H244L256 22V118L244 132H154L132 116"];
const Half = ({ i, children }: { i: number; children: ReactNode }) => <g className={"half h" + i}>{children}</g>;

// The inside. A drawing, not the plan of a real card: only how full the memory and the chip are comes from the readings.
const CHIPS = [[62, 14], [100, 14], [138, 14], [176, 14], [214, 40], [214, 78], [176, 104], [138, 104], [100, 104], [62, 104], [24, 78], [24, 40]];
const Inside = memo(function Inside({ used, own, util }: { used: number; own: number; util: number }) {
  const n = CHIPS.length;
  return (
    <g className="inside">
      <rect x={10} y={6} width={244} height={128} fill="#191b1d" stroke="#36393d" />
      <path d="M96 54H50M96 86H50M168 54H214M168 86H214M112 40V36M126 40V36M140 40V36M154 40V36M112 100V104M126 100V104M140 100V104M154 100V104" stroke="#3f4247" />
      <rect x={96} y={40} width={72} height={60} fill="#26282b" stroke="#4b4e53" />
      <rect x={104} y={48} width={56} height={44} fill="#111213" />
      <rect className="level core" x={104} y={48} width={56} height={44} style={{ transform: `scaleY(${util / 100})` }} />
      <path d="M118 48V92M132 48V92M146 48V92M104 59H160M104 70H160M104 81H160" stroke="#191b1d" strokeWidth={1.5} />
      {CHIPS.map(([x, y], k) => (
        <g key={k} className="chip" style={{ "--k": k } as CSSProperties}>
          <rect x={x} y={y} width={26} height={22} fill="#0f1011" stroke="#4b4e53" />
          <rect className="all" x={x + 2} y={y + 2} width={22} height={18} style={{ transform: `scaleX(${Math.max(0, Math.min(1, used * n - k))})` }} />
          <rect className="ours" x={x + 2} y={y + 2} width={22} height={18} style={{ transform: `scaleX(${Math.max(0, Math.min(1, own * n - k))})` }} />
        </g>
      ))}
    </g>
  );
});

const Heat = () => <g className="heat1">{[34, 68, 102, 162, 196, 230].map((x, i) => <path key={x} style={{ "--i": i } as CSSProperties} pathLength={100} d={`M${x} 132C${x - 12} 112 ${x + 12} 96 ${x} 74S${x + 12} 34 ${x} 6`} />)}</g>;

export function GpuPicture({ gpu, own, hot, fans }: { gpu: GPU; own: number; hot: boolean; fans: Ref<SVGGElement>[] }) {
  // Server cards without a fan sensor have no fans at all, they get a heatsink.
  const bare = !has(gpu.fan) && !gpu.lost && !/GeForce|TITAN/i.test(gpu.name);
  return (
    <>
      <Inside used={has(gpu.memUsed) && has(gpu.memTotal) ? gpu.memUsed / gpu.memTotal : 0} own={own} util={gpu.util ?? 0} />
      {[0, 1].map(i => (
        <Half key={i} i={i}>
          <path d={PLATE[i] + "Z"} fill="#202225" /><path d={PLATE[i]} fill="none" stroke="#36393d" />
          {bare ? Array.from({ length: 14 }, (_, k) => <rect key={k} x={i * 118 + 18 + k * 7.8} y={24} width={3.4} height={92} fill="#3a3c40" />)
            : <g className="deep"><Fan x={i ? 194 : 70} turn={fans[i]} /></g>}
          <path d={i ? "M246 120L238 128H212" : "M132 58V82M18 20L26 12H52"} className="mark" />
        </Half>
      ))}
      {hot && <Heat />}
    </>
  );
}

export function CpuPicture({ util }: { util: number }) {
  const h = 80 * util / 100;
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M84 ${38 + i * 8}H180M${100 + i * 8} 22V118`} stroke="#4b4e53" />)}
      <rect x={84} y={22} width={96} height={96} fill="#202225" stroke="#36393d" />
      <rect x={92} y={30} width={80} height={80} fill="#2b2d30" />
      <rect className="level" x={92} y={30} width={80} height={80} style={{ transform: `scaleY(${h / 80})` }} fill="#777a80" />
      <path d="M112 30V110M132 30V110M152 30V110M92 50H172M92 70H172M92 90H172" stroke="#202225" strokeWidth={2} />
    </>
  );
}

export function RamPicture({ share }: { share: number }) {
  return [78, 108, 138, 168].map(x => (
    <g key={x}>
      <rect x={x} y={22} width={18} height={96} fill="#2b2d30" />
      <rect className="level" x={x} y={22} width={18} height={96} style={{ transform: `scaleY(${share})` }} fill="#777a80" />
      <path d={`M${x} 34h18m-18 12h18m-18 12h18m-18 12h18m-18 12h18m-18 12h18m-18 12h18`} stroke="#161718" strokeWidth={2} />
    </g>
  ));
}

// The strip is split between the cards by weight, each part in the color of its card.
export function ModelPicture({ state }: { state: State }) {
  const count = 48, devices = state.model?.devices ?? [], sum = devices.reduce((a, d) => a + d.weights, 0);
  let acc = 0, k = 0;
  return Array.from({ length: count }, (_, i) => {
    let fill = "#2b2d30", at: string | undefined;
    if (sum) {
      while (k < devices.length - 1 && (i + .5) / count > (acc + devices[k].weights) / sum) acc += devices[k++].weights;
      const g = state.gpus.find(g => g.index === devices[k].gpu);
      fill = g ? colorOf(state, g) : "#55585d"; at = g?.id ?? "ram";
    }
    return <rect key={i} className="layer" data-at={at} style={{ animationDelay: i * 28 + "ms", transitionDelay: `${i * 12}ms, 0s, 0s` }} x={24 + i * 4.5} y={36} width={2.6} height={68} fill={fill} />;
  });
}
