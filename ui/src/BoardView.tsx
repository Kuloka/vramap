import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent } from "react";
import { Backdrop } from "./Backdrop";
import { board } from "./board";
import { Card, Line } from "./Card";
import { ExtraCard } from "./Extra";
import { extras } from "./extras";
import { isDemo } from "./feed";
import { colorOf, cpuName, gb, has, isFanDead, isHot, isNarrow, isWarm, oldSince, placeOf, ramText, short, when } from "./gpu";
import type { Target } from "./menus";
import { CpuPicture, GpuPicture, ModelPicture, RamPicture } from "./Pictures";
import type { Lang, Text } from "./text";
import type { GPU, State } from "./types";

interface Props {
  state: State | null;
  online: boolean;
  lang: Lang;
  L: Text;
  selected: string | null;
  onSelect: (id: string) => void;
  onMenu: (x: number, y: number, target: Target) => void;
}

export function BoardView(props: Props) {
  const { state, online } = props;
  const space = useRef<HTMLDivElement>(null), fingers = useRef(new Map<number, [number, number]>()), pinch = useRef(0);

  const machine = state?.machine ?? "", all = useSyncExternalStore(extras.subscribe, extras.snapshot), more = useMemo(() => all.filter(e => (e.at ?? "") === machine), [all, machine]);
  const old = oldSince(state, online);
  // Before the browser paints, so new cards never flash in the corner.
  useLayoutEffect(() => { if (state) { board.sync(state.gpus, !old, machine); board.setExtras(more.map(e => e.id)); } }, [state, old, more, machine]);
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
        <svg id="lines" className={state && state.gpus.length > 4 ? "many" : ""} aria-hidden="true">{state && <Lines {...props} state={state} />}</svg>
        <div id="cards" className={state && state.gpus.length > 4 ? "many" : ""}>{state && <Cards {...props} state={state} />}{state && more.map(e => <ExtraCard key={e.id} extra={e} lang={props.lang} L={props.L} onMenu={props.onMenu} />)}</div>
      </div>
    </div>
  );
}

type Ready = Props & { state: State };

function Lines({ state, online, lang, L }: Ready) {
  const old = oldSince(state, online);
  const text = (g: GPU) => {
    const d = placeOf(state, g);
    if (g.lost) return L.noConn;
    if (isNarrow(g)) return `x${g.width} ${L.of} x${g.widthMax}`;
    if (d) return d.layers ? `${L.layers} ${d.layers.split(",")[0].replace("-", "–")}` : `${gb(lang, d.weights + d.kv)} ${L.GB}`;
    return has(g.width) ? "x" + g.width : "";
  };
  return (
    <>
      <Line id="ram" />
      <Line id="model" />
      {state.gpus.map(g => <Line key={g.id} id={g.id} color={colorOf(state, g)} text={text(g)}
        tone={old ? "" : g.lost ? "lost" : isHot(g) ? "hot" : isNarrow(g) ? "narrow" : ""} />)}
    </>
  );
}

function Cards({ state, online, lang, L, selected, onSelect }: Ready) {
  // Old numbers stay on the board, but every card says from when they are.
  const old = oldSince(state, online), was = old ? L.wasAt.replace("{t}", when(lang, old)) : "";
  const { host: h, model: m } = state;
  const share = has(h.ramTotal) && has(h.ramUsed) ? h.ramUsed / h.ramTotal : null;
  const common = (id: string) => ({ id, selected: selected === id, onSelect });
  return (
    <>
      <Card {...common("cpu")} kind="cpu" label={L.server} name={cpuName(h.cpu)}
        sub={was ? was : has(h.cpuUtil) ? `${L.load} ${Math.round(h.cpuUtil)}%` : L.server} big={has(h.cpuTemp) ? Math.round(h.cpuTemp) + "°" : ""}>
        <CpuPicture util={h.cpuUtil ?? 0} />
      </Card>
      <Card {...common("ram")} kind="ram" label={L.ram} name={L.ram} sub={was || ramText(state, L, lang)} big={share === null ? "" : Math.round(share * 100) + "%"}>
        <RamPicture share={share ?? 0} />
      </Card>
      <Card {...common("model")} kind="model" label={L.model} name={m?.name || L.model}
        sub={m ? m.layersTotal ? `${L.layers} ${m.layersOnGpu} ${L.of} ${m.layersTotal}` : `${gb(lang, m.devices.reduce((a, d) => a + d.weights + d.kv, 0))} ${L.GB}` : isDemo ? L.idle : L.noModel}>
        <ModelPicture state={state} />
      </Card>
      {state.gpus.map(g => (
        <Card key={g.id} {...common(g.id)} kind="gpu" model={g.name} name={short(g.name)} title={g.name} color={colorOf(state, g)}
          tone={old ? "" : g.lost ? "lost" : isHot(g) ? "hot" : isWarm(g) || isFanDead(g) ? "warm" : ""}
          label={`GPU ${g.index} ${g.name}, ${g.lost ? L.noConn : has(g.temp) ? g.temp + " °C" : L.noSensor}${was && ", " + was}`}
          big={g.lost || !has(g.temp) ? "" : g.temp + "°"}
          sub={was ? was : g.lost ? L.noConn : `GPU ${g.index}` + (has(g.util) ? `, ${L.load} ${g.util}%` : "")}
          mem={g.lost || !has(g.memUsed) || !has(g.memTotal) ? undefined : g.memUsed / g.memTotal * 100}>
          <GpuPicture gpu={g} fans={board.node(g.id).fanRefs} />
        </Card>
      ))}
    </>
  );
}
