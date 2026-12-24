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
  const found = cards.length > 0 && <p className="plain">{L.seen}: {cards.map(g => `GPU ${g.index} ${g.name.replace(/^NVIDIA /, "")}`).join(", ")}</p>;
  return (
    <Dialog small title={L.connect} L={L} onClose={onClose}>
      <div className="scroll">
        {isDemo && <section><p className="plain">{L.demoConnect}</p></section>}
        <section>
          <h3>{L.thisPc}</h3>
          {!machine && !isDemo && (found || <p className="bad">{state?.error === "nvidia-smi-failed" ? L.smiBad : state?.error ? L.noSmi : L.none}</p>)}
          <p>{L.steps}</p>
          <p>{L.check}</p>
          <Command text="nvidia-smi -L" L={L} />
        </section>
        <section>
          <h3>{L.otherPc}</h3>
          <p>{L.sshHow}</p>
          {!isDemo && (
            <form className="row" onSubmit={submit}>
              <input type="text" id="ssh" value={address} placeholder={L.address} aria-label={L.otherPc} autoComplete="off" spellCheck={false} onChange={e => setAddress(e.target.value)} />
              <button className="main" type="submit" disabled={!address.trim()}>{L.go}</button>
              {machine && <button type="button" onClick={() => void go("")}>{L.back}</button>}
            </form>
          )}
          <div aria-live="polite">
            {error && <p className="bad">{error}</p>}
            {machine && state?.error === "connecting" && <p className="plain">{L.connecting}: {machine}</p>}
            {machine && state?.error === "ssh-failed" && <p className="bad">{L.sshFailed}: {state.detail}</p>}
            {machine && found}
          </div>
          <p>{L.sshFirst}</p>
          {(windows ? ["ssh-keygen -t ed25519", `type $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh ${to} "mkdir -p .ssh && cat >> .ssh/authorized_keys"`]
            : ["ssh-keygen -t ed25519", `ssh-copy-id ${to}`]).map(c => <Command key={c} text={c} L={L} />)}
          <p>{L.sshHas}</p>
        </section>
      </div>
    </Dialog>
  );
}
