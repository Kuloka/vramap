import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { isDemo } from "./feed";
import { Glyph } from "./Glyph";
import { IDLE, setup } from "./setup";
import { LIMITS, talk } from "./talk";
import type { Lang, Text } from "./text";

/** Access for other programs, and what vramap does by itself. */
export function Rules({ L, onApi, onClose }: { lang: Lang; L: Text; onApi: () => void; onClose: () => void }) {
  const { rules, access, problem } = useSyncExternalStore(setup.subscribe, setup.snapshot), t = useSyncExternalStore(talk.subscribe, talk.snapshot);
  const [program, setProgram] = useState(""), [profile, setProfile] = useState("");
  useEffect(() => { void setup.load(); }, []);
  const add = (e: FormEvent) => {
    e.preventDefault(); const name = program.trim();
    if (!name) return;
    void setup.save({ programs: [...rules.programs.filter(p => p.program.toLowerCase() !== name.toLowerCase()), { program: name, profile }] }); setProgram("");
  };
  return (
    <Dialog small title={L.rules} L={L} onClose={onClose}>
      <div className="scroll">
        {isDemo ? <section><p className="plain">{L.demoRules}</p></section> : <>
          <section id="access">
            <h3>{L.access}</h3>
            <p>{L.accessNote}</p>
            <div className="row"><button onClick={onApi}><Glyph name="more" />{L.apiHow}</button></div>
            {access?.key ? <>
              <p className="plain">{L.accessUrl}</p><Command text={access.url} L={L} />
              <p className="plain">{L.accessKey}</p><Command text={access.key} L={L} />
              <div className="row"><button className="main" onClick={() => void setup.open(false)}><Glyph name="close" />{L.accessOff}</button><button onClick={() => void setup.open(true)}><Glyph name="again" />{L.accessNew}</button></div>
            </> : <div className="row"><button className="main" onClick={() => void setup.open(true)}><Glyph name="link" />{L.accessOn}</button></div>}
          </section>
          <section id="auto">
            <h3>{L.byItself}</h3>
            <div className="ask knobs">
              <label>{L.idleRule}<select id="idle" value={rules.idle} onChange={e => void setup.save({ idle: +e.target.value })}>{[...new Set([...IDLE, rules.idle])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{m ? `${m} ${L.minutes}` : L.never}</option>)}</select></label>
              <label>{L.hotRule}<select id="hotRule" value={t.limit} onChange={e => talk.setLimit(+e.target.value)}>{[0, ...LIMITS].map(l => <option key={l} value={l}>{l ? l + " °C" : L.off}</option>)}</select></label>
            </div>
            <p>{L.autoNote}</p>
          </section>
          <section id="programs">
            <h3>{L.programs}</h3>
            <p>{L.programsNote}</p>
            {rules.programs.length > 0 && <ul className="known">{rules.programs.map(p => (
              <li key={p.program}><span className="what">{p.program}<small>{p.profile ? `${L.profile}: ${p.profile}` : L.takeOut}</small></span>
                <button aria-label={`${L.remove}: ${p.program}`} title={L.remove} onClick={() => void setup.save({ programs: rules.programs.filter(x => x !== p) })}><Glyph name="close" /></button></li>))}</ul>}
            <form className="row" onSubmit={add}>
              <input type="text" id="program" value={program} maxLength={80} placeholder={/Windows/.test(navigator.userAgent) ? "game.exe" : "game"} aria-label={L.program} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={e => setProgram(e.target.value)} />
              <select id="programDoes" aria-label={L.does} value={profile} onChange={e => setProfile(e.target.value)}><option value="">{L.takeOut}</option>{rules.profiles.map(p => <option key={p.name} value={p.name}>{L.profile}: {p.name}</option>)}</select>
              <button className="main" type="submit" disabled={!program.trim()}><Glyph name="plus" />{L.addRule}</button>
            </form>
            {problem && <p className="bad" role="status">{problem === "down" ? L.chatDown : problem === "bad settings" ? L.badRule : problem}</p>}
          </section>
        </>}
      </div>
    </Dialog>
  );
}
