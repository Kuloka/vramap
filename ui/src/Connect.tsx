import { useState, type FormEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { feed, isDemo } from "./feed";
import { storage } from "./storage";
import type { Text } from "./text";
import type { State } from "./types";

const windows = /Windows/.test(navigator.userAgent);

export function Connect({ state, L, onClose }: { state: State | null; L: Text; onClose: () => void }) {
  const [address, setAddress] = useState(storage.get("ssh") ?? ""), [error, setError] = useState("");
  const machine = state?.machine ?? "", cards = state && !isDemo ? state.gpus : [];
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
        {isDemo && <section><p className="plain">{L.demoConnect}</p></section>}
        <section>
          <h3>{L.thisPc}</h3>
          {!machine && !isDemo && (found || <p className="bad">{state?.error === "nvidia-smi-failed" ? L.smiBad : state?.error ? L.noSmi : L.none}</p>)}
          <details open={isDemo || (!machine && !cards.length)}>
            <summary>{L.noCard}</summary>
            <p>{L.steps}</p>
            <p>{L.check}</p>
            <Command text="nvidia-smi -L" L={L} />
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
