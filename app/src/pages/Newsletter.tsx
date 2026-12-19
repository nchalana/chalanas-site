import { useState } from "react";
import { Link } from "react-router";
import Papa from "papaparse";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { callFn, errorMessage } from "@/lib/firebase";
import { fmtNum } from "@/lib/format";
import { Button, Checkbox, Field, Input, Msg, PageHeader, Panel, Textarea } from "@/ui";

interface Stats { subscribed: number; unsubscribed: number; campaigns: { id: string; subject: string; status: string; sent: number; failed: number; createdAt?: string }[] }
interface Sub { email: string; firstName: string; lastName: string }

function toRows(text: string): Sub[] {
  const table = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t"] }).data;
  if (!table.length) return [];
  const head = table[0].map((h) => String(h).trim().toLowerCase());
  const find = (...keys: string[]) => head.findIndex((h) => keys.some((k) => h === k || h.replace(/[\s_-]/g, "") === k));
  let e = find("email", "emailaddress", "e-mail", "mail");
  const f = find("firstname", "first", "givenname", "fname"), l = find("lastname", "last", "surname", "familyname", "lname"), n = find("name", "fullname");
  let body = table.slice(1);
  if (e === -1) { e = table[0].findIndex((v) => String(v).includes("@")); body = table; if (e === -1) return []; }  // no header row
  return body.map((r) => {
    let firstName = f > -1 ? r[f] ?? "" : "", lastName = l > -1 ? r[l] ?? "" : "";
    if (!firstName && n > -1 && r[n]) { const parts = r[n].trim().split(/\s+/); firstName = parts.shift() ?? ""; lastName = lastName || parts.join(" "); }
    return { email: (r[e] ?? "").trim(), firstName: firstName.trim(), lastName: lastName.trim() };
  }).filter((r) => r.email);
}

export default function Newsletter() {
  const stats = useQuery({ queryKey: ["subscriberStats"], queryFn: () => callFn<Stats>("subscriberStats"), retry: false });

  if (stats.isError) {
    return (
      <>
        <PageHeader title="Newsletter" />
        <Panel title="No access" sub={errorMessage(stats.error, "The newsletter page couldn't load. Refresh to try again.")}><Link to="/app"><Button>Go to Home</Button></Link></Panel>
      </>
    );
  }
  const s = stats.data;
  return (
    <>
      <PageHeader title="Newsletter" sub="Chalanas's own subscriber list. Subscribers are stored in Chalanas; Brevo only delivers the emails." />
      <ul className="mb-6 grid max-w-[520px] grid-cols-2 gap-4">
        <li className="rounded-[22px] px-5 py-4 clay"><strong className="wdth-80 block text-3xl font-bold">{s ? fmtNum(s.subscribed) : "–"}</strong><span className="text-sm text-slate">subscribed</span></li>
        <li className="rounded-[22px] px-5 py-4 clay"><strong className="wdth-80 block text-3xl font-bold">{s ? fmtNum(s.unsubscribed) : "–"}</strong><span className="text-sm text-slate">unsubscribed</span></li>
      </ul>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ImportSubscribers />
        <NewCampaign subscribed={s?.subscribed ?? 0} />
      </div>
      <Panel title="Sent campaigns" className="mt-6">
        {!s?.campaigns.length ? <p className="text-slate">No campaigns sent yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr>{["Subject", "Sent", "Failed", "When"].map((h) => <th key={h} className="border-b border-line px-2.5 py-2 text-left font-semibold text-slate">{h}</th>)}</tr></thead>
              <tbody>{s.campaigns.map((c) => (
                <tr key={c.id ?? c.createdAt} className="border-b border-line last:border-0">
                  <td className="px-2.5 py-2.5">{c.subject}{c.status === "sending" && " (sending…)"}</td><td className="px-2.5 tabular-nums">{fmtNum(c.sent)}</td><td className="px-2.5 tabular-nums">{fmtNum(c.failed)}</td>
                  <td className="px-2.5 whitespace-nowrap">{c.createdAt ? new Date(c.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function ImportSubscribers() {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Sub[] | null>(null), [file, setFile] = useState("");
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false), [over, setOver] = useState(false);

  const load = (f?: File) => { if (!f) return; f.text().then((t) => { setRows(toRows(t)); setFile(f.name); setMsg({ text: "" }); }); };
  const go = async () => {
    if (!rows) return;
    setBusy(true);
    const total = { added: 0, updated: 0, skippedUnsubscribed: 0, invalid: 0 };
    try {
      for (let i = 0; i < rows.length; i += 500) {
        setMsg({ text: `Importing ${fmtNum(Math.min(i + 500, rows.length))} of ${fmtNum(rows.length)}…`, ok: true });
        const d = await callFn<Partial<typeof total>>("importSubscribers", { rows: rows.slice(i, i + 500), consent: true });
        (Object.keys(total) as (keyof typeof total)[]).forEach((k) => (total[k] += d[k] ?? 0));
      }
      const parts = [`${fmtNum(total.added)} added`, `${fmtNum(total.updated)} already on the list`];
      if (total.skippedUnsubscribed) parts.push(`${fmtNum(total.skippedUnsubscribed)} skipped because they unsubscribed`);
      if (total.invalid) parts.push(`${fmtNum(total.invalid)} invalid emails skipped`);
      setMsg({ text: `Import finished: ${parts.join(", ")}.`, ok: true });
      setRows(null); setFile(""); setConsent(false);
      qc.invalidateQueries({ queryKey: ["subscriberStats"] });
    } catch (err) { setMsg({ text: errorMessage(err, "The import stopped. Try again.") }); }
    setBusy(false);
  };

  return (
    <Panel title="Add subscribers" sub="Upload a CSV with an email column. First and last name columns are optional. People who unsubscribed earlier are never added back.">
      <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); load(e.dataTransfer.files[0]); }}
        className={`block cursor-pointer rounded-[22px] px-5 py-7 text-center pressed ${over ? "ring-3 ring-ink-soft/30" : ""}`}>
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => load(e.target.files?.[0])} />
        <strong className="block">{file || "Choose a CSV file"}</strong><span className="text-sm text-slate">{file ? "Choose another file" : "or drag it here"}</span>
      </label>
      {rows && (
        <div className="mt-4 text-sm">
          {!rows.length ? <p className="text-danger">No email addresses found. Check the file has a column called <code>email</code>.</p> : (
            <>
              <p><strong>{fmtNum(rows.length)} rows</strong> <span className="text-slate">found in {file}</span></p>
              <table className="mt-2 w-full text-[13px]"><thead><tr>{["Email", "First name", "Last name"].map((h) => <th key={h} className="border-b border-line py-1.5 text-left font-semibold text-slate">{h}</th>)}</tr></thead>
                <tbody>{rows.slice(0, 4).map((r, i) => <tr key={i}><td className="py-1.5 pr-2">{r.email}</td><td className="pr-2">{r.firstName}</td><td>{r.lastName}</td></tr>)}</tbody></table>
            </>
          )}
        </div>
      )}
      <Checkbox className="mt-4" label="Everyone on this list agreed to receive emails from Chalanas." checked={consent} onChange={(e) => setConsent(e.target.checked)} />
      <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="primary" busy={busy} disabled={!rows?.length || !consent} onClick={go}>Import subscribers</Button></div>
      <div className="mt-2"><Msg text={msg.text} ok={msg.ok} /></div>
    </Panel>
  );
}

function NewCampaign({ subscribed }: { subscribed: number }) {
  const qc = useQueryClient();
  const [c, setC] = useState({ subject: "", preheader: "", body: "Hi {{first_name}},\n\n" });
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const upd = (k: keyof typeof c, v: string) => { setC((x) => ({ ...x, [k]: v })); setMsg({ text: "" }); };
  const content = () => ({ subject: c.subject.trim(), preheader: c.preheader.trim(), body: c.body.trim() });
  const check = () => {
    if (!c.subject.trim()) { setMsg({ text: "Add a subject." }); return false; }
    if (c.body.replace(/^Hi \{\{first_name\}\},?/i, "").trim().length < 10) { setMsg({ text: "Write the message before sending." }); return false; }
    return true;
  };
  const test = async () => {
    if (!check()) return;
    setBusy("test"); setMsg({ text: "Sending test…", ok: true });
    try { const d = await callFn<{ sentTo: string }>("sendCampaign", { ...content(), test: true }); setMsg({ text: `Test sent to ${d.sentTo}. Check the inbox before sending to everyone.`, ok: true }); }
    catch (e) { setMsg({ text: errorMessage(e) }); }
    setBusy("");
  };
  const send = async () => {
    if (!check()) return;
    if (!confirm(`Send "${c.subject.trim()}" to ${fmtNum(subscribed)} subscribers now? This can't be undone.`)) return;
    setBusy("send"); setMsg({ text: `Sending to ${fmtNum(subscribed)} subscribers. Keep this tab open until it finishes.`, ok: true });
    try {
      const d = await callFn<{ sent: number; failed: number }>("sendCampaign", content());
      setMsg({ text: `Campaign sent: ${fmtNum(d.sent)} delivered to Brevo${d.failed ? `, ${fmtNum(d.failed)} failed` : ""}.`, ok: !d.failed });
      qc.invalidateQueries({ queryKey: ["subscriberStats"] });
    } catch (e) { setMsg({ text: errorMessage(e, "Sending stopped. Check Sent campaigns before trying again.") }); }
    setBusy("");
  };
  return (
    <Panel title="New campaign" sub={<>Write in plain text. Leave a blank line between paragraphs. Links become clickable, and <code>{"{{first_name}}"}</code> is replaced with each person's first name.</>}>
      <div className="grid gap-3.5">
        <Field label="Subject" htmlFor="n_subject"><Input id="n_subject" maxLength={200} value={c.subject} onChange={(e) => upd("subject", e.target.value)} /></Field>
        <Field label={<>Preview text <span className="font-normal text-slate">(optional)</span></>} htmlFor="n_pre" hint="The short line inboxes show next to the subject."><Input id="n_pre" maxLength={200} value={c.preheader} onChange={(e) => upd("preheader", e.target.value)} /></Field>
        <Field label="Message" htmlFor="n_body"><Textarea id="n_body" className="min-h-[220px]" value={c.body} onChange={(e) => upd("body", e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button busy={busy === "test"} disabled={!!busy} onClick={test}>Send test to me</Button>
        <Button variant="primary" busy={busy === "send"} disabled={!!busy || !subscribed} onClick={send}>{subscribed ? `Send to ${fmtNum(subscribed)} subscribers` : "Send to subscribers"}</Button>
      </div>
      <div className="mt-2"><Msg text={msg.text} ok={msg.ok} /></div>
    </Panel>
  );
}
