import { useEffect, useState, type FormEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { board } from "./board";
import { extras } from "./extras";
import { feed, isDemo, type Known } from "./feed";
import { Glyph } from "./Glyph";
import { short, when } from "./gpu";
import { storage } from "./storage";
import type { Lang, Text } from "./text";
import type { State } from "./types";

const windows = /Windows/.test(navigator.userAgent);

export function Connect({ state, lang, L, onApi, onClose }: { state: State | null; lang: Lang; L: Text; onApi: () => void; onClose: () => void }) {
  const [address, setAddress] = useState(storage.get("ssh") ?? ""), [error, setError] = useState("");
  const machine = state?.machine ?? "", cards = state && !isDemo ? state.gpus : [];
  const [known, setKnown] = useState<Known | null>(null), live = !!machine && !state?.error, beside = state?.beside?.map(b => b.machine) ?? [];
  useEffect(() => { if (!isDemo) void feed.machines().then(setKnown); }, [machine, live]);
  const forget = async (a: string) => { await feed.forget(a); board.forgetMachine(a); extras.forgetMachine(a); setKnown(await feed.machines()); };
  const go = async (to: string) => { setError(await feed.setMachine(to)); };
  const to = /^[\w.@-]+$/.test(address) ? address : L.address;
  const submit = (e: FormEvent) => { e.preventDefault(); const to = address.trim(); if (to) { storage.set("ssh", to); void go(to); } };
  const waiting = !!machine && state?.error === "connecting", failed = !!machine && state?.error === "ssh-failed", detail = state?.detail ?? "";
  // ssh answers in English. The usual reasons get an explanation, its own words stay below.
  const needsKey = failed && /denied|host key|authenticity/i.test(detail);
  const why = /denied/i.test(detail) ? L.sshKey : /host key|authenticity/i.test(detail) ? L.sshHost : /resolve|refused|timed out|no route|unreachable/i.test(detail) ? L.sshAway : "";
  const found = cards.length > 0 && <p className="plain">{L.seen}: {cards.map(g => `GPU ${g.index} ${g.name.replace(/^NVIDIA /, "")}`).join(", ")}</p>;
  return (
    <Dialog small title={L.connectTitle} L={L} onClose={onClose}>
      <div className="scroll">
        {isDemo && <section><p className="plain">{L.demoConnect}</p>{!window.VRAMAP_DEMO && <p><a href="./">{L.back}</a></p>}</section>}
        {!isDemo && <section><h3>{L.api}</h3><p>{L.apiWhat}</p><div className="row"><button className="main" id="toApi" onClick={onApi}><Glyph name="link" />{L.apiHow}</button></div></section>}
        <section>
          <h3>{L.thisPc}</h3>
          {!machine && !isDemo && (found || <p className="bad">{state?.error === "nvidia-smi-failed" ? L.smiBad : state?.error ? L.noSmi : L.none}</p>)}
          <details open={isDemo || (!machine && !cards.length)}>
            <summary>{L.noCard}</summary>
            <p>{L.steps}</p>
            <p>{L.check}</p>
            <Command text="nvidia-smi -L" L={L} />
            {!isDemo && <p><a id="toLab" href="?demo#lab">{L.labTry}</a></p>}
          </details>
        </section>
        <section>
          <h3>{L.otherPc}</h3>
          <p>{L.sshHow}</p>
          {!isDemo && (
            <form className="row" onSubmit={submit}>
              <input type="text" id="ssh" value={address} placeholder={L.address} aria-label={L.otherPc} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={e => { setAddress(e.target.value); setError(""); }} />
              <button className="main" type="submit" disabled={!address.trim() || waiting}>{L.go}</button>
              {machine && <button type="button" onClick={() => void go("")}>{L.back}</button>}
            </form>
          )}
          {!!known?.computers.length && <>
            <ul className="known">{known.computers.map(c => (
              <li key={c.address}>
                <button aria-pressed={c.address === machine} onClick={() => { setAddress(c.address); setError(""); if (c.address !== machine) void go(c.address); }}>{c.address}
                  <small>{[c.gpus.map(short).join(", "), c.address === machine && live ? L.nowOn : L.wasAt.replace("{t}", when(lang, c.seen))].filter(Boolean).join(", ")}</small></button>
                {c.address !== machine && <button aria-pressed={beside.includes(c.address)} title={L.besideHint} onClick={() => void feed.beside(c.address, !beside.includes(c.address))}><Glyph name={beside.includes(c.address) ? "ok" : "plus"} />{L.beside}</button>}
                <button aria-label={`${L.forget}: ${c.address}`} title={L.forget} onClick={() => void forget(c.address)}><Glyph name="close" /></button>
              </li>))}</ul>
            <p>{L.keeps} <span className="path">{known.file}</span></p>
          </>}
          <div aria-live="polite">
            {error && <p className="bad">{error === "400" ? L.badAddress : error}</p>}
            {waiting && <p className="plain">{L.connecting}: {machine}</p>}
            {failed && <><p className="bad">{L.sshFailed}: {machine}</p>{why && <p className="plain">{why}</p>}<p className="said">{detail}</p></>}
            {machine && !failed && found}
          </div>
          <details key={String(needsKey)} open={needsKey}>
            <summary>{L.noKey}</summary>
            <p>{L.sshFirst}</p>
            {["ssh-keygen -t ed25519", windows ? `type $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh ${to} "mkdir -p .ssh && cat >> .ssh/authorized_keys"` : `ssh-copy-id ${to}`].map(c => <Command key={c} text={c} L={L} />)}
          </details>
        </section>
      </div>
    </Dialog>
  );
}
