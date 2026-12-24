import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent } from "react";
import { Backdrop } from "./Backdrop";
import { board, type Place } from "./board";
import { Card, Grip, Line } from "./Card";
import { ExtraCard } from "./Extra";
import { extras } from "./extras";
import { isDemo } from "./feed";
import { colorOf, cpuName, fmt, gb, has, isFanDead, isHot, isNarrow, isWarm, placeOf, ramText, short, when, type Shown, type Whole } from "./gpu";
import type { Target } from "./menus";
import { CpuPicture, GpuPicture, ModelPicture, RamPicture } from "./Pictures";
import { setup } from "./setup";
import type { Lang, Text } from "./text";

/** The parts of the model with the card each one lies on. A part without a card is in the memory of the computer. */
function places(s: Whole): Place[] {
  return (s.model?.devices ?? []).flatMap(d => {
    const g = s.gpus.find(g => !g.at && g.index === d.gpu);
    return g ? [{ id: g.id, weights: d.weights, color: colorOf(s, g) }] : d.gpu < 0 ? [{ id: "ram", weights: d.weights, color: "#777a80" }] : [];
  });
}
/** How much of the memory in use belongs to the model, 0 to 1. */
const own = (s: Whole, g: Shown) => { const d = placeOf(s, g); return d && g.memTotal ? (d.weights + d.kv) / g.memTotal : 0; };
/** The card under the pointer, or the card of the layer under it. */
const under = (e: { target: EventTarget }) => { const at = e.target as Element; return at.closest<SVGElement>(".layer")?.dataset.at ?? at.closest<HTMLElement>(".card")?.dataset.id ?? null; };

interface Props {
  state: Whole | null;
  lang: Lang;
  L: Text;
  selected: string | null;
  onSelect: (id: string) => void;
  onMenu: (x: number, y: number, target: Target) => void;
}

export function BoardView(props: Props) {
  const { state } = props;
  const space = useRef<HTMLDivElement>(null), fingers = useRef(new Map<number, [number, number]>()), pinch = useRef(0);

  const machine = state?.machine ?? "", all = useSyncExternalStore(extras.subscribe, extras.snapshot), more = useMemo(() => all.filter(e => (e.at ?? "") === machine), [all, machine]);
  const old = state?.mains[0].old;
  // Before the browser paints, so new cards never flash in the corner.
  useLayoutEffect(() => { if (state) { board.sync(state.gpus, state.mains, machine); board.setExtras(more.map(e => e.id)); board.model(state.model?.name ?? "", places(state)); } }, [state, more, machine]);
  useEffect(() => board.start(), []);
  useEffect(() => {
    // React adds wheel listeners as passive, and a passive one cannot stop the page from zooming.
    const el = space.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); board.zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * .0016), e.clientX, e.clientY); };
    el.addEventListener("wheel", wheel, { passive: false });
    addEventListener("resize", board.resized);
    return () => { el.removeEventListener("wheel", wheel); removeEventListener("resize", board.resized); };
  }, []);

  const down = (e: PointerEvent) => {
    if (e.button === 2) return; // opens the menu
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]); pinch.current = 0;
    space.current!.setPointerCapture(e.pointerId); space.current!.classList.add("pan");
  };
  const move = (e: PointerEvent) => {
    const all = fingers.current, p = all.get(e.pointerId);
    if (!p) return;
    if (all.size === 1) board.pan(e.clientX - p[0], e.clientY - p[1]);
    all.set(e.pointerId, [e.clientX, e.clientY]);
    if (all.size === 2) {
      const [a, b] = [...all.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch.current) board.zoom(d / pinch.current, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      pinch.current = d;
    }
  };
  const up = (e: PointerEvent) => {
    fingers.current.delete(e.pointerId); pinch.current = 0;
    if (!fingers.current.size) space.current!.classList.remove("pan");
  };

  return (
    <div id="space" ref={space} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <Backdrop />
      <div id="world" className={old ? "old" : ""} ref={board.worldRef}>
        <svg id="lines" className={state && state.gpus.length > 4 ? "many" : ""} aria-hidden="true">{state && <Lines {...props} state={state} />}<g id="sky" ref={board.skyRef} /></svg>
        <div id="cards" className={state && state.gpus.length > 4 ? "many" : ""} onPointerOver={e => board.look(under(e))} onPointerLeave={() => board.look(null)} onFocus={e => board.look(under(e))} onBlur={() => board.look(null)}>{state && <Cards {...props} state={state} />}{state && more.map(e => <ExtraCard key={e.id} extra={e} lang={props.lang} L={props.L} onMenu={props.onMenu} />)}</div>
      </div>
    </div>
  );
}

type Ready = Props & { state: Whole };

function Lines({ state, lang, L, onSelect, onMenu }: Ready) {
  useSyncExternalStore(board.subscribe, board.allLinks);
  const cards = useSyncExternalStore(setup.subscribe, setup.snapshot).options.cards ?? {};
  const rule = (g: Shown) => g.at || state.machine || g.lost || !cards[g.id] ? "" : cards[g.id] < 0 ? L.ruleOff : L.ruleKeep.replace("{n}", fmt(lang, cards[g.id] / 1024));
  const loose = (id: string, x: number, y: number) => onMenu(x, y, { on: "line", id });
  const text = (g: Shown) => {
    const d = placeOf(state, g);
    if (g.lost) return L.noConn;
    if (isNarrow(g)) return `x${g.width} ${L.of} x${g.widthMax}`;
    if (d) return d.layers ? `${L.layers} ${d.layers.split(",")[0].replace("-", "–")}` : `${gb(lang, d.weights + d.kv)} ${L.GB}`;
    return has(g.width) ? "x" + g.width : "";
  };
  return (
    <>
      <Line id="ram" tone={state.mains[0].old ? "old" : ""} />
      <Line id="model" tone={state.mains[0].old ? "old" : ""} />
      {state.gpus.map(g => <Line key={g.id} id={g.id} color={colorOf(state, g)} text={[text(g), rule(g), board.hostOf(g) !== g.home && L.byHand].filter(Boolean).join(", ")}
        tone={g.old ? "old" : g.lost ? "lost" : isHot(g) ? "hot" : isNarrow(g) ? "narrow" : ""} />)}
      {state.gpus.map(g => <Grip key={g.id} id={g.id} title={L.lineHint} onSelect={onSelect} onLoose={loose} />)}
    </>
  );
}

function Cards({ state, lang, L, selected, onSelect }: Ready) {
  const { model: m, host: h, mains } = state;
  // Old numbers stay on the board, but every card says from when they are.
  const from = (old: number) => old ? L.wasAt.replace("{t}", when(lang, old)) : "", old = mains[0].old, was = from(old), dim = old ? "old" : "";
  const share = has(h.ramTotal) && has(h.ramUsed) ? h.ramUsed / h.ramTotal : null;
  const common = (id: string) => ({ id, selected: selected === id, onSelect });
  return (
    <>
      {mains.map(({ id, at, host, old, error }) => (
        <Card key={id} {...common(id)} kind="cpu" tone={old ? "old" : ""} label={`${L.server}${mains.length > 1 ? ", " + (at || L.thisPc) : ""}`} name={error && !host.cpuUtil && host.cpu === "CPU" ? at : cpuName(host.cpu)}
          sub={[mains.length > 1 && (at || L.thisPc), old ? from(old) : error === "connecting" ? L.connecting : error === "ssh-failed" ? L.noConn : has(host.cpuUtil) ? `${L.load} ${Math.round(host.cpuUtil)}%` : mains.length > 1 ? "" : L.server].filter(Boolean).join(", ")} big={has(host.cpuTemp) ? Math.round(host.cpuTemp) + "°" : ""}>
          <CpuPicture util={host.cpuUtil ?? 0} />
        </Card>
      ))}
      <Card {...common("ram")} kind="ram" tone={dim} label={L.ram} name={L.ram} sub={was || ramText(state, L, lang)} big={share === null ? "" : Math.round(share * 100) + "%"}>
        <RamPicture share={share ?? 0} />
      </Card>
      <Card {...common("model")} kind="model" tone={dim} label={L.model} name={m?.name || state.asleep?.name || L.model}
        sub={m ? m.layersTotal ? `${L.layers} ${m.layersOnGpu} ${L.of} ${m.layersTotal}` : `${gb(lang, m.devices.reduce((a, d) => a + d.weights + d.kv, 0))} ${L.GB}` : state.asleep ? state.asleep.why === "idle" ? L.asleep : L.asleepFor.replace("{p}", state.asleep.why) : isDemo ? L.idle : L.noModel}>
        <ModelPicture state={state} />
      </Card>
      {state.gpus.map(g => (
        <Card key={g.id} {...common(g.id)} kind="gpu" model={g.name} name={short(g.name)} title={g.name} color={colorOf(state, g)}
          tone={g.old ? "old" : g.lost ? "lost" : isHot(g) ? "hot" : isWarm(g) || isFanDead(g) ? "warm" : ""}
          label={`GPU ${g.index} ${g.name}, ${g.lost ? L.noConn : has(g.temp) ? g.temp + " °C" : L.noSensor}${g.old ? ", " + from(g.old) : ""}`}
          big={g.lost || !has(g.temp) ? "" : g.temp + "°"}
          sub={g.old ? from(g.old) : g.lost ? L.noConn : `GPU ${g.index}` + (has(g.util) ? `, ${L.load} ${g.util}%` : "")}
          mem={g.lost || !has(g.memUsed) || !has(g.memTotal) ? undefined : g.memUsed / g.memTotal * 100}>
          <GpuPicture gpu={g} own={own(state, g)} hot={isHot(g)} fans={board.node(g.id).fanRefs} />
        </Card>
      ))}
    </>
  );
}
