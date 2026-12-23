import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { doc, updateDoc } from "firebase/firestore";
import { toast } from "sonner";
import { callFn, db, errorMessage } from "@/lib/firebase";
import { fmtNum } from "@/lib/format";
import { useSession } from "@/auth/session";
import { Button, Field, Input, Msg, PageHeader, Panel, Select, StatusLine, Textarea } from "@/ui";

export default function Settings() {
  return (
    <>
      <PageHeader title="Settings" sub="Workspace and AI settings." />
      <div className="grid max-w-[860px] gap-6">
        <WorkspaceName />
        <Integrations />
        <ClaudeKey />
      </div>
    </>
  );
}

function WorkspaceName() {
  const { workspace, wid, isOwner } = useSession();
  const [name, setName] = useState(workspace?.name ?? "");
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setMsg({ text: "Enter a name." });
    try { await updateDoc(doc(db, "workspaces", wid!), { name: name.trim() }); setMsg({ text: "Saved.", ok: true }); }
    catch { setMsg({ text: "Couldn't save. Try again." }); }
  };
  return (
    <Panel title="Workspace" sub="The name your team sees for this workspace.">
      <form onSubmit={save} noValidate>
        <Field label="Workspace name" htmlFor="ws_name" hint={isOwner ? undefined : "Only the workspace owner can rename it."}>
          <Input id="ws_name" value={name} readOnly={!isOwner} onChange={(e) => { setName(e.target.value); setMsg({ text: "" }); }} />
        </Field>
        {isOwner && <div className="mt-4 flex flex-wrap items-center gap-3"><Button type="submit" variant="primary">Save name</Button><Msg text={msg.text} ok={msg.ok} /></div>}
      </form>
    </Panel>
  );
}

/* ---------------- Integrations (Chalanas team only) ---------------- */
type Section = "google" | "microsoft" | "brevo" | "maps";
interface IntData {
  allowed: boolean; updatedBy?: string; updatedAt?: string;
  google: { clientId: string; hasSecret: boolean; secretEnding: string };
  microsoft: { clientId: string; hasSecret: boolean; secretEnding: string };
  brevo: { hasKey: boolean; keyEnding: string };
  maps: { hasKey: boolean; keyEnding: string };
}
const NAMES: Record<Section, string> = { google: "Google Calendar", microsoft: "Microsoft 365", brevo: "Brevo", maps: "Google Maps" };

function Integrations() {
  const { data } = useQuery({ queryKey: ["integrations"], queryFn: () => callFn<IntData>("integrationsGet"), retry: false });
  if (!data?.allowed) return null;
  const redirect = `${location.origin.includes("chalanas") ? location.origin : "https://chalanas.in"}/oauth/callback`;
  const copy = async () => { try { await navigator.clipboard.writeText(redirect); toast("Redirect URI copied"); } catch { /* clipboard blocked */ } };
  const d = data;
  return (
    <Panel title="Integrations" sub="App-wide connections that power calendars, email and Radar for every workspace. Only the Chalanas team sees this section. Secrets are encrypted and never shown again after saving.">
      <div className="grid gap-7">
        <IntForm section="google" title="Google Calendar" ok={!!d.google.clientId && d.google.hasSecret} canClear={!!d.google.clientId}
          okText="Set up. Users can connect Google Calendar from My profile." offText="Not set up. Users can't connect Google Calendar yet."
          fields={[
            { name: "clientId", label: "Client ID", initial: d.google.clientId, placeholder: "1234567890-abc.apps.googleusercontent.com" },
            { name: "clientSecret", label: "Client secret", secret: true, placeholder: d.google.hasSecret ? `Saved (ends in ${d.google.secretEnding}). Paste a new one to replace it.` : "GOCSPX-…" },
          ]} />
        <IntForm section="microsoft" title="Microsoft 365 Calendar" ok={!!d.microsoft.clientId && d.microsoft.hasSecret} canClear={!!d.microsoft.clientId}
          okText="Set up. Users can connect Microsoft 365 from My profile." offText="Not set up. Users can't connect Microsoft 365 yet."
          fields={[
            { name: "clientId", label: "Application (client) ID", initial: d.microsoft.clientId, placeholder: "1a2b3c4d-0000-0000-0000-000000000000" },
            { name: "clientSecret", label: "Client secret value", secret: true, placeholder: d.microsoft.hasSecret ? `Saved (ends in ${d.microsoft.secretEnding}). Paste a new one to replace it.` : "Paste the secret's Value, not its ID" },
          ]} />
        <IntForm section="brevo" title="Brevo (newsletter sending)" ok={d.brevo.hasKey} canClear={d.brevo.hasKey}
          okText={`Connected with key ending ${d.brevo.keyEnding}.`} offText="Not connected. Newsletters can't be sent yet."
          fields={[{ name: "apiKey", label: "API key", secret: true, placeholder: d.brevo.hasKey ? "Paste a new key to replace it" : "xkeysib-…", hint: "In Brevo: profile menu → SMTP & API → API Keys → Generate. The key is checked with Brevo before it's saved." }]} />
        <IntForm section="maps" title="Google Maps (Radar)" ok={d.maps.hasKey} canClear={d.maps.hasKey}
          okText={`Connected with key ending ${d.maps.keyEnding}. Radar is on for every workspace.`} offText="Not connected. Radar is switched off."
          fields={[{ name: "apiKey", label: "API key", secret: true, placeholder: d.maps.hasKey ? "Paste a new key to replace it" : "AIza…", hint: 'In Google Cloud: enable "Places API (New)", then create an API key restricted to that API only. Searches are billed to the Chalanas Google Cloud account.' }]} />
        <Field label="Redirect URI for Google and Microsoft" htmlFor="redir" hint="Paste this exactly into the Google OAuth client and the Microsoft app registration.">
          <div className="flex gap-2.5"><Input id="redir" value={redirect} readOnly /><Button type="button" onClick={copy}>Copy</Button></div>
        </Field>
        {d.updatedBy && <p className="text-[13px] text-slate">Last changed by {d.updatedBy}{d.updatedAt ? ` on ${new Date(d.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}.</p>}
      </div>
    </Panel>
  );
}

interface FieldDef { name: string; label: string; initial?: string; placeholder?: string; secret?: boolean; hint?: string }
function IntForm({ section, title, ok, okText, offText, fields, canClear }: { section: Section; title: string; ok: boolean; okText: string; offText: string; fields: FieldDef[]; canClear: boolean }) {
  const qc = useQueryClient();
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ""])));
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ["integrations"] });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg({ text: section === "brevo" ? "Checking the key with Brevo…" : section === "maps" ? "Checking the key with Google…" : "Saving…", ok: true });
    try {
      await callFn("integrationsSave", { section, ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim()])) });
      toast(`${NAMES[section]} settings saved`);
      setMsg({ text: "" });
      setVals((v) => Object.fromEntries(fields.map((f) => [f.name, f.secret ? "" : v[f.name]])));
      done();
    } catch (err) { setMsg({ text: errorMessage(err, "Couldn't save.") }); }
    setBusy(false);
  };
  const clear = async () => {
    const warn = section === "brevo" ? "Newsletters can't be sent until a key is added again." : section === "maps" ? "Radar switches off for every workspace." : "Users won't be able to connect new calendars, and existing connections stop working.";
    if (!confirm(`Remove the ${NAMES[section]} settings? ${warn}`)) return;
    try { await callFn("integrationsSave", { section, clear: true }); toast(`${NAMES[section]} settings removed`); setVals(Object.fromEntries(fields.map((f) => [f.name, ""]))); done(); }
    catch (err) { setMsg({ text: errorMessage(err, "Couldn't remove.") }); }
  };

  return (
    <form onSubmit={save} noValidate className="border-t border-line pt-6 first:border-0 first:pt-0">
      <h3 className="mb-2 text-base font-semibold">{title}</h3>
      <StatusLine on={ok}>{ok ? okText : offText}</StatusLine>
      <div className="grid gap-3.5">
        {fields.map((f) => (
          <Field key={f.name} label={f.label} htmlFor={`${section}_${f.name}`} hint={f.hint}>
            <Input id={`${section}_${f.name}`} type={f.secret ? "password" : "text"} value={vals[f.name]} placeholder={f.placeholder} autoComplete="off" spellCheck={false}
              onChange={(e) => { setVals((v) => ({ ...v, [f.name]: e.target.value })); setMsg({ text: "" }); }} />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" busy={busy}>Save {NAMES[section]} {section === "brevo" || section === "maps" ? "key" : "settings"}</Button>
        {canClear && <Button type="button" variant="danger" onClick={clear}>Remove</Button>}
        <Msg text={msg.text} ok={msg.ok} />
      </div>
    </form>
  );
}

/* ---------------- Claude API key ---------------- */
interface AiStatus { connected: boolean; managed?: boolean; last4?: string; model: string; models: Record<string, string>; usage: { requests: number; inputTokens: number; outputTokens: number } }

function ClaudeKey() {
  const { isOwner } = useSession();
  const qc = useQueryClient();
  const { data: s, error, isLoading } = useQuery({ queryKey: ["aiKeyStatus"], queryFn: () => callFn<AiStatus>("aiKeyStatus") });
  const [key, setKey] = useState(""), [replacing, setReplacing] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const refresh = () => qc.invalidateQueries({ queryKey: ["aiKeyStatus"] });

  const saveKey = useMutation({
    mutationFn: () => callFn("saveAiKey", { apiKey: key.trim(), model: model ?? s?.model }),
    onMutate: () => setMsg({ text: "Checking the key with Anthropic…", ok: true }),
    onSuccess: () => { toast(replacing ? "Key replaced" : "Claude connected"); setKey(""); setReplacing(false); setMsg({ text: "" }); refresh(); },
    onError: (e) => setMsg({ text: errorMessage(e, "Couldn't connect the key.") }),
  });
  const changeModel = async (m: string) => {
    setModel(m);
    if (!s?.connected) return;
    try { await callFn("setAiModel", { model: m }); toast("Default model updated"); refresh(); } catch (e) { setMsg({ text: errorMessage(e) }); }
  };
  const remove = async () => {
    if (!confirm("Disconnect your Claude API key? AI features stop working until you connect a key again.")) return;
    try { await callFn("removeAiKey"); toast("Claude disconnected"); refresh(); } catch (e) { setMsg({ text: errorMessage(e) }); }
  };

  const intro = <>Connect your own Anthropic API key to use AI features in this app. Requests run on your Anthropic account, so you control and pay for your own usage. Get a key from <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener" className="text-ink-soft underline">platform.claude.com</a>.</>;
  if (isLoading) return <Panel title="Claude API key" sub={intro}><p className="text-slate">Checking connection…</p></Panel>;
  if (error || !s) return <Panel title="Claude API key" sub={intro}><p className="text-danger">AI settings couldn't load. {errorMessage(error, "")}</p></Panel>;

  const modelSelect = (
    <Field label="Default model" htmlFor="ai_model">
      <Select id="ai_model" value={model ?? s.model} disabled={!isOwner} onChange={(e) => changeModel(e.target.value)}>
        {Object.entries(s.models).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
    </Field>
  );
  const keyInput = (
    <Field label={replacing ? "New API key" : "API key"} htmlFor="ai_key" hint="Stored encrypted on our servers. It's never shown again or sent to your browser.">
      <Input id="ai_key" type="password" placeholder="sk-ant-…" autoComplete="off" spellCheck={false} value={key} autoFocus={replacing} onChange={(e) => { setKey(e.target.value); setMsg({ text: "" }); }} />
    </Field>
  );
  const submit = () => (key.trim() ? saveKey.mutate() : setMsg({ text: replacing ? "Paste your new API key first." : "Paste your API key first." }));

  if (!s.connected) {
    return (
      <Panel title="Claude API key" sub={intro}>
        <StatusLine>Not connected</StatusLine>
        {isOwner ? (
          <>
            <div className="grid gap-3.5">{keyInput}{modelSelect}</div>
            <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="primary" busy={saveKey.isPending} onClick={submit}>Connect key</Button><Msg text={msg.text} ok={msg.ok} /></div>
          </>
        ) : <p className="text-[13.5px] text-slate">Ask your workspace owner to connect a Claude API key.</p>}
      </Panel>
    );
  }

  const managedIntro = <>AI features in this app are included for Chalanas team members. Nothing to set up.</>;
  return (
    <Panel title={s.managed ? "Claude AI" : "Claude API key"} sub={s.managed ? managedIntro : intro}>
      <StatusLine on>{s.managed ? "Connected through the Chalanas team account" : <>Connected with key ending <strong>…{s.last4}</strong></>}</StatusLine>
      {replacing && <div className="mb-4">{keyInput}<div className="mt-3 flex gap-3"><Button variant="primary" busy={saveKey.isPending} onClick={submit}>Save new key</Button><Button variant="ghost" onClick={() => { setReplacing(false); setKey(""); }}>Cancel</Button></div></div>}
      <ul className="mb-5 grid grid-cols-3 gap-3">
        {[[s.usage.requests, "requests"], [s.usage.inputTokens, "input tokens"], [s.usage.outputTokens, "output tokens"]].map(([n, l]) => (
          <li key={l} className="rounded-[18px] px-4 py-3 pressed"><strong className="wdth-80 block text-xl font-bold">{fmtNum(n as number)}</strong><span className="text-[13px] text-slate">{l}</span></li>
        ))}
      </ul>
      {modelSelect}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {isOwner && !s.managed && !replacing && <><Button onClick={() => setReplacing(true)}>Replace key</Button><Button variant="danger" onClick={remove}>Disconnect</Button></>}
        <Msg text={msg.text} ok={msg.ok} />
      </div>
      <TryIt />
    </Panel>
  );
}

function TryIt() {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const [out, setOut] = useState<{ text: string; note: string } | null>(null);
  const [msg, setMsg] = useState("");
  const run = useMutation({
    mutationFn: () => callFn<{ text: string; usage: { inputTokens: number; outputTokens: number }; billedTo: string }>("aiComplete", { prompt: prompt.trim(), maxTokens: 1024 }),
    onMutate: () => { setOut(null); setMsg(""); },
    onSuccess: (d) => {
      setOut({ text: d.text, note: `${fmtNum(d.usage.inputTokens)} input + ${fmtNum(d.usage.outputTokens)} output tokens, billed to ${d.billedTo === "chalanas" ? "Chalanas's" : "your"} Anthropic account.` });
      qc.setQueryData<AiStatus>(["aiKeyStatus"], (s) => s && { ...s, usage: { requests: s.usage.requests + 1, inputTokens: s.usage.inputTokens + d.usage.inputTokens, outputTokens: s.usage.outputTokens + d.usage.outputTokens } });
    },
    onError: (e) => setMsg(errorMessage(e, "The request failed.")),
  });
  return (
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="mb-3 text-base font-semibold">Try it</h3>
      <Field label="Prompt" htmlFor="ai_prompt"><Textarea id="ai_prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Write a three-line LinkedIn intro for a digital marketing agency in Gurugram." /></Field>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="primary" busy={run.isPending} onClick={() => (prompt.trim() ? run.mutate() : setMsg("Write a prompt first."))}>Ask Claude</Button>
        <Msg text={run.isPending ? "Thinking…" : msg || out?.note} ok={run.isPending || (!msg && !!out)} />
      </div>
      {out && <div className="mt-4 rounded-[18px] px-4 py-3.5 whitespace-pre-wrap pressed">{out.text}</div>}
    </div>
  );
}
