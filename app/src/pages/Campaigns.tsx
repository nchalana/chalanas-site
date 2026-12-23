// Campaigns: personal email sequences to prospects. Claude writes each one; the first email waits for one-click
// approval; sending, follow-ups and opt-outs are handled by the server (functions/outreach.js).
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { collection, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { toast } from "sonner";
import { callFn, db, errorMessage } from "@/lib/firebase";
import { useSession } from "@/auth/session";
import { fmtNum } from "@/lib/format";
import type { Outreach, OutreachSettings } from "@/lib/types";
import { Badge, Banner, Button, Checkbox, Drawer, Empty, Field, Input, Msg, PageHeader, Seg, Textarea } from "@/ui";

type Tab = "draft" | "running" | "replied" | "finished";
const TAB_OF: Record<Outreach["status"], Tab> = { draft: "draft", approved: "running", active: "running", replied: "replied", done: "finished", stopped: "finished", optedOut: "finished", failed: "finished" };
const LABEL: Record<Outreach["status"], string> = { draft: "Waiting for approval", approved: "Approved, sending soon", active: "Following up", replied: "Replied", done: "Sequence finished", stopped: "Stopped", optedOut: "Opted out", failed: "Couldn't send" };
const DEFAULTS: OutreachSettings = { enabled: false, senderEmail: "", senderName: "", signature: "", address: "", bookingUrl: "", dailyLimit: 30 };
const when = (t?: number) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");

export default function Campaigns() {
  const { wid, workspace, isAdmin, isOwner } = useSession();
  const [items, setItems] = useState<Outreach[] | null>(null);
  const [tab, setTab] = useState<Tab>("draft");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settings = { ...DEFAULTS, ...(workspace?.outreach ?? {}) };

  useEffect(() => {
    if (!wid) return;
    return onSnapshot(collection(db, "workspaces", wid, "outreach"),
      (s) => setItems(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Outreach, "id">) }))), () => setItems([]));
  }, [wid]);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { draft: 0, running: 0, replied: 0, finished: 0 };
    (items ?? []).forEach((o) => c[TAB_OF[o.status]]++);
    return c;
  }, [items]);
  const rows = (items ?? []).filter((o) => TAB_OF[o.status] === tab)
    .sort((a, b) => (b.lastSentAt ?? 0) - (a.lastSentAt ?? 0) || a.name.localeCompare(b.name));
  const sel = picked.filter((id) => rows.some((r) => r.id === id));

  const draft = async () => {
    setBusy("draft");
    try {
      const d = await callFn<{ drafted: number; note?: string }>("outreachDraft", {});
      toast(d.drafted ? `${d.drafted} ${d.drafted === 1 ? "email" : "emails"} written for your approval` : d.note || "No new prospects with an email to write to.");
      setTab("draft");
    } catch (e) { toast(errorMessage(e, "Couldn't write the emails.")); }
    setBusy("");
  };
  const act = async (action: string, ids: string[], ok: string) => {
    setBusy(action);
    try { await callFn("outreachUpdate", { action, ids }); toast(ok); setPicked([]); } catch (e) { toast(errorMessage(e, "That didn't work. Try again.")); }
    setBusy("");
  };

  return (
    <>
      <PageHeader title="Campaigns" sub="Personal emails to your prospects. You approve each first email; follow-ups go out on their own and stop when someone replies."
        actions={isAdmin && <><Button onClick={() => setSettingsOpen(true)}>Sending settings</Button><Button variant="primary" busy={busy === "draft"} onClick={draft}>Write emails for new prospects</Button></>} />

      {!settings.enabled
        ? <Banner>Sending is off, so approved emails wait in the queue. {isOwner ? <button type="button" className="font-semibold underline" onClick={() => setSettingsOpen(true)}>Set the sending address and switch it on</button> : "The workspace owner can switch it on."}</Banner>
        : <Banner tone="ok">Sending from {settings.senderEmail}, up to {settings.dailyLimit} emails a day, 9:30 to 5:30 on weekdays in each prospect's country.</Banner>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Seg label="Show" value={tab} onChange={(v) => { setTab(v); setPicked([]); }}
          options={[["draft", `To approve (${counts.draft})`], ["running", `Sending (${counts.running})`], ["replied", `Replied (${counts.replied})`], ["finished", `Finished (${counts.finished})`]]} />
        {tab === "draft" && isAdmin && rows.length > 0 && <>
          <Checkbox label={`Select all (${rows.length})`} checked={sel.length > 0 && sel.length === rows.length} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.id) : [])} />
          <Button size="sm" variant="primary" disabled={!sel.length} busy={busy === "approve"} onClick={() => act("approve", sel, `${sel.length} approved`)}>Approve selected{sel.length ? ` (${sel.length})` : ""}</Button>
        </>}
      </div>

      {items === null ? <div className="clay"><Empty title="Loading…" /></div>
        : !rows.length ? (
          <div className="clay"><Empty title={tab === "draft" ? "Nothing waiting for approval" : "Nothing here yet"}
            action={tab === "draft" && isAdmin ? <Button variant="primary" busy={busy === "draft"} onClick={draft}>Write emails for new prospects</Button> : undefined}>
            {tab === "draft" ? <>Emails are written for prospects that have an email address. Find more in <Link to="/app/radar" className="underline">Radar</Link>.</> : "Sequences show here once they start."}
          </Empty></div>
        ) : (
          <ul className="grid gap-3.5">
            {rows.map((o) => <Card key={o.id} o={o} admin={isAdmin} picked={picked.includes(o.id)} onPick={(on) => setPicked((p) => (on ? [...p, o.id] : p.filter((x) => x !== o.id)))} act={act} busy={busy} />)}
          </ul>
        )}
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} wid={wid} owner={isOwner} />
    </>
  );
}

function Card({ o, admin, picked, onPick, act, busy }: { o: Outreach; admin: boolean; picked: boolean; onPick: (on: boolean) => void; act: (a: string, ids: string[], ok: string) => void; busy: string }) {
  const [edit, setEdit] = useState(false);
  const [steps, setSteps] = useState(o.steps);
  const [open, setOpen] = useState(o.status === "draft");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (!edit) setSteps(o.steps); }, [o.steps, edit]);
  const save = async () => {
    setSaving(true); setMsg("");
    try { await callFn("outreachUpdate", { action: "edit", id: o.id, steps: steps.map(({ subject, body }) => ({ subject, body })) }); setEdit(false); toast("Changes saved"); }
    catch (e) { setMsg(errorMessage(e, "Couldn't save the changes.")); }
    setSaving(false);
  };
  const tone = o.status === "replied" ? "mint" : o.status === "failed" || o.status === "optedOut" ? "rose" : o.status === "draft" ? "peach" : "sky";
  const names = ["First email", "Follow-up after 3 working days", "Last follow-up after 7 working days"];
  return (
    <li className="rounded-[24px] p-4 clay sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        {o.status === "draft" && admin && <input type="checkbox" className="mt-1.5 size-[18px] accent-ink-soft" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Select ${o.name}`} />}
        <div className="min-w-0 flex-1">
          <div className="text-[16.5px] font-semibold">{o.name}{o.title && <span className="font-normal text-slate">, {o.title}</span>}</div>
          <div className="text-[13.5px] text-slate">{[o.companyName, o.email, o.country].filter(Boolean).join(" · ")}</div>
        </div>
        <Badge tone={tone}>{LABEL[o.status]}</Badge>
        <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? "Hide emails" : "Show emails"}</Button>
      </div>
      {open && (
        <div className="mt-3.5 grid gap-3 border-t border-line pt-3.5 sm:pl-[30px]">
          {steps.map((s, i) => (
            <div key={i} className="rounded-[16px] px-3.5 py-3 pressed">
              <p className="mb-1.5 text-[12.5px] font-semibold text-slate">{names[i] ?? `Email ${i + 1}`}{o.steps[i]?.status === "sent" && ` · sent ${when(o.steps[i].sentAt)}`}{o.steps[i]?.status === "failed" && ` · couldn't send: ${o.steps[i].error}`}</p>
              {edit ? (
                <div className="grid gap-2">
                  <Input aria-label={`${names[i]} subject`} value={s.subject} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, subject: e.target.value } : y)))} />
                  <Textarea aria-label={`${names[i]} message`} rows={7} value={s.body} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? { ...y, body: e.target.value } : y)))} />
                </div>
              ) : (<><p className="font-semibold">{s.subject}</p><p className="mt-1 text-[14px] whitespace-pre-wrap">{s.body}</p></>)}
            </div>
          ))}
          {admin && (
            <div className="flex flex-wrap items-center gap-2.5">
              {o.status === "draft" && !edit && <>
                <Button size="sm" variant="primary" busy={busy === "approve"} onClick={() => act("approve", [o.id], "Approved")}>Approve</Button>
                <Button size="sm" onClick={() => setEdit(true)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => act("skip", [o.id], "Skipped")}>Skip</Button>
              </>}
              {edit && <><Button size="sm" variant="primary" busy={saving} onClick={save}>Save changes</Button><Button size="sm" variant="ghost" onClick={() => { setEdit(false); setSteps(o.steps); }}>Cancel</Button></>}
              {(o.status === "approved" || o.status === "active") && <>
                <Button size="sm" variant="primary" onClick={() => act("replied", [o.id], "Marked as replied. Follow-ups stopped.")}>They replied</Button>
                <Button size="sm" variant="ghost" onClick={() => act("stop", [o.id], "Stopped")}>Stop</Button>
              </>}
              <Msg text={msg} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function SettingsDrawer({ open, onClose, settings, wid, owner }: { open: boolean; onClose: () => void; settings: OutreachSettings; wid?: string | null; owner: boolean }) {
  const [s, setS] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (open) { setS(settings); setMsg(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const upd = <K extends keyof OutreachSettings>(k: K, v: OutreachSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const email = s.senderEmail.trim().toLowerCase();
    if (s.enabled && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setMsg("Add the email address to send from before switching sending on.");
    if (s.enabled && !s.address.trim()) return setMsg("Add your business address. It goes at the bottom of every email, as anti-spam laws require.");
    if (!wid) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "workspaces", wid), { outreach: { ...s, senderEmail: email, dailyLimit: Math.min(Math.max(Math.round(s.dailyLimit) || 30, 1), 300) } });
      toast(s.enabled ? "Sending is on" : "Settings saved"); onClose();
    } catch (e) { console.error(e); setMsg("Couldn't save the settings. Try again."); }
    setBusy(false);
  };
  return (
    <Drawer open={open} onClose={onClose} title="Sending settings" wide
      footer={<><span className="flex-1" /><Button onClick={onClose}>{owner ? "Cancel" : "Close"}</Button>{owner && <Button variant="primary" busy={busy} onClick={save}>Save</Button>}</>}>
      {!owner && <p className="mb-4 text-slate">Only the workspace owner can change these.</p>}
      <fieldset disabled={!owner} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Send from" htmlFor="o_from" hint="Its domain must be verified in Brevo. Replies come back to this address."><Input id="o_from" type="email" placeholder="sales@chalanas.in" value={s.senderEmail} onChange={(e) => upd("senderEmail", e.target.value)} /></Field>
          <Field label="Sender name" htmlFor="o_name"><Input id="o_name" placeholder="e.g. Navneet from Chalanas" value={s.senderName} onChange={(e) => upd("senderName", e.target.value)} /></Field>
        </div>
        <Field label="Signature" htmlFor="o_sig" hint="Goes under the sender name, e.g. your role, phone and website."><Textarea id="o_sig" rows={3} value={s.signature} onChange={(e) => upd("signature", e.target.value)} /></Field>
        <Field label="Business address" htmlFor="o_addr" hint="Shown in small print with the opt-out link. Anti-spam laws require it."><Input id="o_addr" value={s.address} onChange={(e) => upd("address", e.target.value)} /></Field>
        <Field label="Booking link" htmlFor="o_book" hint="Optional. A link where prospects pick a meeting time, such as a Google Calendar booking page."><Input id="o_book" type="url" placeholder="https://" value={s.bookingUrl} onChange={(e) => upd("bookingUrl", e.target.value)} /></Field>
        <Field label="Emails a day, at most" htmlFor="o_cap" hint={`A new address should start low, around 30 a day, and rise slowly. ${fmtNum(300)} at most.`}><Input id="o_cap" type="number" min={1} max={300} value={s.dailyLimit} onChange={(e) => upd("dailyLimit", +e.target.value)} /></Field>
        <Checkbox label="Sending on: approved emails and follow-ups go out automatically" checked={s.enabled} onChange={(e) => upd("enabled", e.target.checked)} />
      </fieldset>
      <div className="mt-3"><Msg text={msg} /></div>
    </Drawer>
  );
}
