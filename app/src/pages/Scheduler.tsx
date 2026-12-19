import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { callFn, errorMessage } from "@/lib/firebase";
import { useCrm } from "@/lib/crm";
import { cx, isEmail } from "@/lib/format";
import { useRecordDrawers } from "@/features/records";
import { anyConnected, CAL, useCalendarStatus, type Provider } from "@/features/scheduler/calendar";
import { Banner, Button, Checkbox, Drawer, Empty, Field, Input, Msg, PageHeader, Select, Textarea } from "@/ui";

interface CalEvent { id: string; provider: Provider; title: string; start: string; end: string; allDay: boolean; location?: string; link?: string; meeting?: string; attendees: string[] }

export default function Scheduler() {
  const { data: status } = useCalendarStatus();
  const connected = anyConnected(status);
  const events = useQuery({
    queryKey: ["calendarEvents"], enabled: connected,
    queryFn: () => callFn<{ events: CalEvent[]; errors: Record<string, string> }>("calendarEvents", { days: 14 }),
  });
  const contacts = useCrm((s) => s.contacts);
  const { drawers, openContact } = useRecordDrawers();
  const [params, setParams] = useSearchParams();
  const [meeting, setMeeting] = useState<{ contactId?: string } | null>(null);

  // "Schedule a meeting with …" from a contact
  useEffect(() => {
    const cid = params.get("contact");
    if (cid && connected) { setMeeting({ contactId: cid }); setParams({}, { replace: true }); }
  }, [params, connected, setParams]);

  const byEmail = useMemo(() => new Map(contacts.filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c])), [contacts]);
  const groups = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    (events.data?.events ?? []).forEach((e) => {
      const k = e.allDay ? e.start : new Date(e.start).toLocaleDateString("en-CA");
      m.set(k, [...(m.get(k) ?? []), e]);
    });
    return [...m.entries()];
  }, [events.data]);
  const todayK = new Date().toLocaleDateString("en-CA"), tomK = new Date(Date.now() + 864e5).toLocaleDateString("en-CA");
  const dayLabel = (k: string) => (k === todayK ? "Today" : k === tomK ? "Tomorrow" : new Date(k + "T12:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" }));
  const t = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const on = (["google", "microsoft"] as Provider[]).filter((p) => status?.[p].connected);

  return (
    <>
      <PageHeader title="Scheduler" sub="See what's coming up and book meetings with your contacts."
        actions={<Button variant="primary" disabled={!connected} onClick={() => setMeeting({})}>Schedule meeting</Button>} />
      {params.get("contact") && !connected && status && <Banner>Connect a calendar in <Link to="/app/profile" className="underline">My profile</Link> to schedule meetings.</Banner>}

      <div className="mb-6 flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        {!status ? <span className="text-slate">Checking your calendars…</span> : on.length ? (
          <>{on.map((p) => <span key={p} className="inline-flex items-center gap-1.5 rounded-[12px] bg-lav px-3 py-1 text-[13.5px] font-semibold"><i className={cx("size-[7px] rounded-full", CAL[p].dot)} />{CAL[p].name} · {status[p].email}</span>)}
            <Link to="/app/profile" className="text-sm text-ink-soft underline underline-offset-[3px]">Manage calendars in My profile</Link></>
        ) : <><span className="text-slate">No calendar connected yet.</span><Link to="/app/profile"><Button variant="primary" size="sm">Connect a calendar</Button></Link></>}
      </div>

      <h2 className="mb-3 text-lg font-semibold">Next 14 days</h2>
      {Object.values(events.data?.errors ?? {}).map((m) => <Banner key={m}>{m}</Banner>)}
      {!connected ? (
        <div className="clay"><Empty title="No calendar connected" action={<Link to="/app/profile"><Button variant="primary">Go to My profile</Button></Link>}>Connect Google Calendar or Microsoft 365 in My profile to see your upcoming meetings here.</Empty></div>
      ) : events.isLoading ? <p className="text-slate">Loading your calendar…</p>
        : events.isError ? <p className="text-danger">{errorMessage(events.error, "Your calendar couldn't load.")}</p>
        : !groups.length ? <div className="clay"><Empty title="Nothing scheduled">Your next 14 days are clear.</Empty></div>
        : (
          <div className="grid gap-5">
            {groups.map(([k, evs]) => (
              <section key={k}>
                <h3 className="mb-2.5 text-sm font-semibold text-slate">{dayLabel(k)}</h3>
                <ul className="rounded-[24px] p-1.5 clay">
                  {evs.map((e) => {
                    const people = e.attendees.map((a) => byEmail.get(a.toLowerCase())).filter((c) => !!c);
                    return (
                      <li key={e.id} className="grid items-center gap-1.5 rounded-[16px] px-3.5 py-3 not-first:border-t not-first:border-[#E6E9F3] md:grid-cols-[116px_1fr_auto] md:gap-3.5">
                        <div className="text-sm font-semibold tabular-nums">{e.allDay ? "All day" : <>{t(e.start)}<small className="block font-normal text-slate">{t(e.end)}</small></>}</div>
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{e.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-slate">
                            <span className="inline-flex items-center gap-1.5 rounded-[12px] bg-lav px-2 py-px text-[12.5px] font-semibold text-ink"><i className={cx("size-[7px] rounded-full", CAL[e.provider].dot)} />{CAL[e.provider].short}</span>
                            {people.map((c) => <button key={c.id} type="button" onClick={() => openContact(c.id)} className="rounded-[12px] bg-lav px-2 py-px text-[12.5px] font-semibold text-ink">{c.name}{c.companyName ? ` · ${c.companyName}` : ""}</button>)}
                            {e.location && <span>{e.location}</span>}
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {e.meeting && <a href={e.meeting} target="_blank" rel="noopener" className="rounded-[12px] bg-paper px-3 py-1.5 text-[13.5px] font-semibold text-ink-soft shadow-[var(--shadow-clay-sm)]">Join</a>}
                          {e.link && <a href={e.link} target="_blank" rel="noopener" className="rounded-[12px] bg-paper px-3 py-1.5 text-[13.5px] font-semibold text-ink-soft shadow-[var(--shadow-clay-sm)]">Open</a>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      {meeting && status && <MeetingDrawer contactId={meeting.contactId} connected={on} onClose={() => setMeeting(null)} />}
      {drawers}
    </>
  );
}

function MeetingDrawer({ contactId, connected, onClose }: { contactId?: string; connected: Provider[]; onClose: () => void }) {
  const qc = useQueryClient();
  const contacts = useCrm((s) => s.contacts).filter((c) => c.email);
  const initial = contacts.find((c) => c.id === contactId);
  const tomorrow = new Date(Date.now() + 864e5);
  const pad = (n: number) => String(n).padStart(2, "0");
  const [f, setF] = useState({
    contact: initial?.id ?? "", title: initial ? `Meeting with ${initial.name}` : "",
    date: `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`, time: "11:00", dur: "30",
    provider: connected[0], more: "", online: true, notes: "",
  });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string | boolean) => { setMsg(""); setF((s) => ({ ...s, [k]: v })); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return setMsg("Add a title.");
    const start = new Date(`${f.date}T${f.time}`);
    if (isNaN(+start)) return setMsg("Choose a date and start time.");
    if (start < new Date()) return setMsg("Choose a time in the future.");
    const extra = f.more.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    const bad = extra.find((x) => !isEmail(x));
    if (bad) return setMsg(`"${bad}" isn't a valid email address.`);
    const c = contacts.find((x) => x.id === f.contact);
    const attendees = [...(c ? [{ email: c.email!, name: c.name }] : []), ...extra.map((email) => ({ email }))];
    setBusy(true);
    try {
      await callFn("calendarCreateEvent", {
        provider: f.provider, title: f.title.trim(), startISO: start.toISOString(), endISO: new Date(+start + Number(f.dur) * 60000).toISOString(),
        attendees, notes: f.notes, online: f.online, contactId: c?.id ?? "",
      });
      toast(attendees.length ? `Invite sent to ${attendees.length === 1 ? c?.name ?? attendees[0].email : `${attendees.length} guests`}` : "Meeting added to your calendar");
      qc.invalidateQueries({ queryKey: ["calendarEvents"] });
      onClose();
    } catch (err) { setMsg(errorMessage(err, "The meeting couldn't be created.")); }
    setBusy(false);
  };

  return (
    <Drawer open onClose={onClose} title="Schedule meeting"
      footer={<><span className="flex-1" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="meetingForm" variant="primary" busy={busy}>Send invite</Button></>}>
      <form id="meetingForm" onSubmit={submit} noValidate className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Contact" htmlFor="m_contact" hint="Only contacts with an email address are listed. They'll receive the invite." className="sm:col-span-2">
          <Select id="m_contact" value={f.contact} onChange={(e) => { const c = contacts.find((x) => x.id === e.target.value); set("contact", e.target.value); if (c && (!f.title || f.title.startsWith("Meeting with "))) set("title", `Meeting with ${c.name}`); }}>
            <option value="">No contact</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.companyName ? ` · ${c.companyName}` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Title" htmlFor="m_title" className="sm:col-span-2"><Input id="m_title" value={f.title} onChange={(e) => set("title", e.target.value)} /></Field>
        <Field label="Date" htmlFor="m_date"><Input id="m_date" type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Start time" htmlFor="m_time"><Input id="m_time" type="time" step={900} value={f.time} onChange={(e) => set("time", e.target.value)} /></Field>
        <Field label="Duration" htmlFor="m_dur"><Select id="m_dur" value={f.dur} onChange={(e) => set("dur", e.target.value)}>{[["15", "15 minutes"], ["30", "30 minutes"], ["45", "45 minutes"], ["60", "1 hour"], ["90", "1.5 hours"], ["120", "2 hours"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Calendar" htmlFor="m_cal"><Select id="m_cal" value={f.provider} onChange={(e) => set("provider", e.target.value)}>{connected.map((p) => <option key={p} value={p}>{CAL[p].name}</option>)}</Select></Field>
        <Field label={<>Other guests <span className="font-normal text-slate">(optional)</span></>} htmlFor="m_more" className="sm:col-span-2"><Input id="m_more" placeholder="name@company.com, another@company.com" value={f.more} onChange={(e) => set("more", e.target.value)} /></Field>
        <Checkbox className="sm:col-span-2" label={CAL[f.provider].meet} checked={f.online} onChange={(e) => set("online", e.target.checked)} />
        <Field label="Notes for guests" htmlFor="m_notes" className="sm:col-span-2"><Textarea id="m_notes" placeholder="Agenda, dial-in details or anything they should prepare" value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        <p className="text-[12.5px] text-slate sm:col-span-2">Times are in your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
        <div className="sm:col-span-2"><Msg text={msg} /></div>
      </form>
    </Drawer>
  );
}
