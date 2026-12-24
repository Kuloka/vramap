import { useEffect, useState, useSyncExternalStore } from "react";
import { Command, Dialog } from "./Dialog";
import { env, PYTHON, SITE, tunnel } from "./examples";
import { Glyph } from "./Glyph";
import { fmt } from "./gpu";
import { setup } from "./setup";
import { talk } from "./talk";
import type { Lang, Text } from "./text";

function Code({ name, text, L }: { name: string; text: string; L: Text }) {
  const [done, setDone] = useState(false);
  useEffect(() => setDone(false), [text]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true); } catch { /* the text can still be selected */ } };
  return <div className="code"><div><span>{name}</span><button aria-label={`${L.copy}: ${name}`} onClick={copy}><Glyph name={done ? "ok" : "copy"} />{done ? L.copied : L.copy}</button></div><pre tabIndex={0}>{text}</pre></div>;
}

const PLACES = ["site", "server", "program"] as const;

/** Everything needed to connect the model to a site, a bot or another program. */
export function Api({ lang, L, onModels, onClose }: { lang: Lang; L: Text; onModels: () => void; onClose: () => void }) {
  const { access, problem } = useSyncExternalStore(setup.subscribe, setup.snapshot), own = useSyncExternalStore(talk.subscribe, talk.snapshot).models?.find(m => m.server === "vramap");
  const [place, setPlace] = useState<(typeof PLACES)[number]>("site"), [address, setAddress] = useState(""), [check, setCheck] = useState<{ text: string; bad?: boolean } | "busy" | null>(null);
  useEffect(() => { void setup.load(); void talk.find(); }, []);
  const key = access?.key ?? "", url = access?.door || access?.url || "", to = /^[\w.-]+(@[\w.-]+)?(:\d{1,5})?$/.test(address) && !address.startsWith("-") ? address : L.address;
  // The same way another program asks: with the key and without the header of our page.
  const ask = async () => {
    setCheck("busy"); const from = performance.now();
    try {
      const r = await fetch("v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify({ model: "vramap", max_tokens: 16, messages: [{ role: "user", content: "Say hello" }] }) });
      const a = await r.json() as { error?: { message: string } };
      setCheck(r.ok ? { text: L.apiWorks.replace("{n}", fmt(lang, (performance.now() - from) / 1000, 1)) } : { text: a.error?.message ?? String(r.status), bad: true });
    } catch { setCheck({ text: L.chatDown, bad: true }); }
  };
  return (
    <Dialog small title={L.api} L={L} onClose={onClose}>
      <div className="scroll" id="api">
        <section>
          <p className="plain">{L.apiWhat}</p>
          {own ? <p>{L.model}: {own.name}</p> : <><p className="bad">{L.apiNoModel}</p><div className="row"><button className="main" onClick={onModels}><Glyph name="layers" />{L.models}</button></div></>}
          <div className="row">
            {key ? <><button className="main" id="apiCheck" disabled={!own || check === "busy"} onClick={ask}><Glyph name="play" />{check === "busy" ? L.answering : L.apiCheck}</button><button onClick={() => { setCheck(null); void setup.open(false); }}><Glyph name="close" />{L.accessOff}</button></>
              : <button className="main" id="apiOn" onClick={() => void setup.open(true)}><Glyph name="link" />{L.accessOn}</button>}
          </div>
          <div aria-live="polite">{check && check !== "busy" && <p className={check.bad ? "bad" : "plain"}>{check.text}</p>}{problem && <p className="bad">{problem === "down" ? L.chatDown : problem}</p>}</div>
        </section>
        {key && <section>
          <div className="row" id="places" role="group" aria-label={L.apiWhere}>{PLACES.map(p => <button key={p} aria-pressed={p === place} onClick={() => setPlace(p)}>{L.apiPlaces[p]}</button>)}</div>
          {place === "server" && <>
            <h3>{L.apiTunnel}</h3>
            {access?.door ? <>
              <div className="row"><input type="text" id="apiSsh" value={address} placeholder={L.address} aria-label={L.apiTunnel} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={e => setAddress(e.target.value.trim())} /></div>
              <Command text={tunnel(access.door, to)} L={L} /><p>{L.apiTunnelNote}</p>
            </> : <p className="bad">{L.apiNoDoor}</p>}
          </>}
          {place === "program" ? <>
            <h3>{L.apiFields}</h3>
            <p>{L.accessUrl}</p><Command text={url} L={L} /><p>{L.accessKey}</p><Command text={key} L={L} /><p>{L.model}</p><Command text="vramap" L={L} />
            <h3>{L.apiOwn}</h3><p>{L.apiEnvNote}</p><Code name=".env" text={env(url, key)} L={L} /><Code name="Python" text={PYTHON} L={L} />
          </> : <>
            <h3>{L.apiEnv}</h3><p>{L.apiEnvNote}</p><Code name=".env" text={env(url, key)} L={L} />
            <h3>{L.apiSite}</h3><p>{L.apiSiteNote}</p><Command text="node --env-file=.env site.mjs" L={L} /><Code name="site.mjs" text={SITE} L={L} />
            <p>{L.apiOpen}</p>
          </>}
        </section>}
      </div>
    </Dialog>
  );
}
