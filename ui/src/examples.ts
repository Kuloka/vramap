// What the user copies into a site or a program. The tests run these texts as they are.
export const env = (url: string, key: string) => `OPENAI_BASE_URL=${url}\nOPENAI_API_KEY=${key}`;

/** Leads the door of vramap to the server of the site. Only programs on that server reach it. */
export function tunnel(url: string, address: string) {
  const { port } = new URL(url), [, to, at] = /^(.*?)(?::(\d+))?$/.exec(address)!;
  return `ssh -N -R 127.0.0.1:${port}:127.0.0.1:${port} -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 ${at ? `-p ${at} ` : ""}${to}`;
}

/** A whole site in one file. The key stays on its server, the visitor sees only /api/chat. */
export const SITE = `// Start: node --env-file=.env site.mjs
import { createServer } from "node:http";

const { OPENAI_BASE_URL, OPENAI_API_KEY, PORT = 3000 } = process.env;
const system = { role: "system", content: "You help the visitors of this site. Answer briefly." };

const page = \`<!doctype html><meta charset="utf-8"><title>Chat</title>
<div id="log"></div><form><input name="q" autofocus autocomplete="off"><button>Send</button></form>
<script>
const form = document.querySelector("form"), messages = [];
const line = text => document.querySelector("#log").appendChild(Object.assign(document.createElement("p"), { textContent: text }));
form.onsubmit = async e => {
  e.preventDefault();
  const content = form.q.value.trim();
  if (!content) return;
  form.q.value = ""; line(content); messages.push({ role: "user", content });
  const answer = line(""), r = await fetch("/api/chat", { method: "POST", body: JSON.stringify(messages) });
  for (const reader = r.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    answer.textContent += value;
  }
  if (r.ok) messages.push({ role: "assistant", content: answer.textContent }); else messages.pop();
};
</script>\`;

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end(page);
  if (req.method !== "POST" || req.url !== "/api/chat") return res.writeHead(404).end();
  const gone = new AbortController();
  res.on("close", () => gone.abort()); // the visitor has left, the model may stop
  try {
    let body = "";
    for await (const part of req.setEncoding("utf8")) if ((body += part).length > 20000) return res.writeHead(413).end("Too long");
    const said = JSON.parse(body).filter(m => m.role === "user" || m.role === "assistant").map(m => ({ role: m.role, content: String(m.content) }));
    const answer = await fetch(OPENAI_BASE_URL + "/chat/completions", {
      method: "POST", signal: gone.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + OPENAI_API_KEY },
      body: JSON.stringify({ model: "vramap", stream: true, max_tokens: 2000, messages: [system, ...said] }),
    });
    if (!answer.ok) throw new Error(await answer.text());
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    let rest = "";
    for await (const part of answer.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + part).split("\\n");
      rest = lines.pop();
      for (const l of lines) if (l.startsWith("data: {")) res.write(JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? "");
    }
    res.end();
  } catch (e) {
    if (!gone.signal.aborted) console.error(e);
    if (!res.headersSent) res.writeHead(503);
    res.end("The AI is not available now");
  }
}).listen(PORT, "127.0.0.1", () => console.log("http://127.0.0.1:" + PORT));
`;

export const PYTHON = `import json, os, urllib.request

def ask(messages):
    question = urllib.request.Request(
        os.environ["OPENAI_BASE_URL"] + "/chat/completions",
        json.dumps({"model": "vramap", "messages": messages}).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer " + os.environ["OPENAI_API_KEY"]})
    with urllib.request.urlopen(question, timeout=600) as answer:
        return json.load(answer)["choices"][0]["message"]["content"]

print(ask([{"role": "user", "content": "Hello!"}]))
`;
