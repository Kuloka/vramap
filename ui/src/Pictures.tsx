// The drawings on the cards. Colors come from --c, which the card sets.
import { memo, type CSSProperties } from "react";
import type { Place } from "./board";
import { fanCount } from "./gpu";
import { cutGlobe } from "./solid";

export type Kind = "cpu" | "ram" | "model" | "gpu";

const ICONS = {
  gpu: "M1.5 1V19M1.5 3.500H32.500V15.500H1.500M7 15.500V18.500H19V15.5",
  cpu: "M10 3H24V17H10ZM14 7H20V13H14ZM13 3V.5M17 3V.5M21 3V.5M13 17V19.500M17 17V19.500M21 17V19.500M10 6H7.500M10 10H7.500M10 14H7.500M24 6H26.500M24 10H26.500M24 14H26.5",
  ram: "M2 5H32V14H2ZM6 8H11V11H6ZM14.5 8H19.500V11H14.500ZM23 8H28V11H23ZM5 14V17M9 14V17M13 14V17M21 14V17M25 14V17M29 14V17",
  model: "M17 2L31 7L17 12L3 7ZM3 10.500L17 15.500L31 10.500M3 14L17 19L31 14",
};

export const Icon = memo(function Icon({ kind, name = "" }: { kind: Kind; name?: string }) {
  const count = kind === "gpu" ? fanCount(name) : 0;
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

// The card itself and the globe of the model are solid, solid.ts draws them. Here is only what lies over them.
const Heat = () => <g className="heat1">{[34, 68, 102, 162, 196, 230].map((x, i) => <path key={x} style={{ "--i": i } as CSSProperties} pathLength={100} d={`M${x} 132C${x - 12} 112 ${x + 12} 96 ${x} 74S${x + 12} 34 ${x} 6`} />)}</g>;

export const GpuPicture = ({ hot }: { hot: boolean }) => hot && <Heat />;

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

// The places of the slices on the globe, for the pointer. The globe is drawn by solid.ts.
export function ModelPicture({ places }: { places: readonly Place[] }) {
  const { cuts, R } = cutGlobe(places);
  return cuts.map(c => <rect key={c.id} className="layer" data-at={c.id} x={132 - R} width={2 * R} y={70 + (2 * c.from - 1 + c.shift) * R} height={2 * (c.to - c.from) * R} />);
}
