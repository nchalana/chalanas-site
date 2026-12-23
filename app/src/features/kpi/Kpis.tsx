// Results against the brief's KPIs, plus what's stopping each one from being measured or met, with the fix.
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { callFn, db } from "@/lib/firebase";
import { useCrm } from "@/lib/crm";
import { useSession } from "@/auth/session";
import { fmtNum } from "@/lib/format";
import { CHALANAS_BRIEF } from "@/features/radar/Targeting";
import { anyConnected, useCalendarStatus } from "@/features/scheduler/calendar";
import { Badge, Panel, Seg } from "@/ui";

type Period = "day" | "week" | "month";
const DAYS: Record<Period, number> = { day: 1, week: 5, month: 20 }; // working days, as the brief counts them

function periodStart(p: Period) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (p === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
  if (p === "month") d.setDate(1);
  return d.getTime();
}
const ms = (t: unknown) => (t && typeof t === "object" && "toMillis" in t ? (t as { toMillis(): number }).toMillis() : typeof t === "string" ? Date.parse(t) : 0);

interface Block { ok: boolean; text: string; fix?: { label: string; to?: string; href?: string } }

export default function Kpis() {
  const { workspace, wid, user } = useSession();
  const { companies, contacts } = useCrm();
  const [period, setPeriod] = useState<Period>("week");
  const from = periodStart(period);

  const radar = useQuery({ queryKey: ["radarHistory"], queryFn: () => callFn<{ enabled: boolean; team: boolean }>("radarHistory"), staleTime: 60_000 });
  const kpis = workspace?.radarProfile?.kpis ?? (radar.data?.team ? CHALANAS_BRIEF.kpis : undefined);
  const searches = useQuery({
    queryKey: ["kpiRadar", wid], enabled: Boolean(wid), staleTime: 60_000,
    queryFn: async () => (await getDocs(query(collection(db, "workspaces", wid!, "radarSearches"), orderBy("createdAt", "desc"), limit(300)))).docs
      .flatMap((d) => ((d.data().results ?? []) as { investigatedAt?: string }[]).map((r) => r.investigatedAt).filter(Boolean) as string[]),
  });
  const outreach = useQuery({
    queryKey: ["kpiOutreach", wid], enabled: Boolean(wid), staleTime: 60_000,
    queryFn: async () => (await getDocs(collection(db, "workspaces", wid!, "outreach"))).docs.map((d) => d.data() as { status: string; firstSentAt?: number; steps?: { sentAt?: number }[] }),
  });
  const cal = useCalendarStatus();
  const calOn = anyConnected(cal.data);
  const events = useQuery({
    queryKey: ["kpiMeetings"], enabled: calOn, staleTime: 60_000,
    queryFn: () => callFn<{ events: { start: string; attendees?: string[] }[] }>("calendarEvents", { days: 1, back: 31 }),
  });
  const mx = useQuery({
    queryKey: ["salesMx"], staleTime: 3600_000, enabled: Boolean(radar.data?.team),
    queryFn: async () => ((await (await fetch("https://dns.google/resolve?name=chalanas.in&type=MX")).json()).Answer ?? []).length > 0,
  });

  // ---- actuals ----
  const contactEmails = new Set(contacts.map((c) => (c.email ?? "").toLowerCase()).filter(Boolean));
  const me = (user?.email ?? "").toLowerCase();
  const researched = (searches.data ?? []).filter((t) => Date.parse(t) >= from).length;
  const meetings = calOn && events.data
    ? events.data.events.filter((e) => Date.parse(e.start) >= from && Date.parse(e.start) <= Date.now() + 864e5 && (e.attendees ?? []).some((a) => a.toLowerCase() !== me && contactEmails.has(a.toLowerCase()))).length
    : null;
  const won = companies.filter((c) => c.type === "client" && ms(c.wonAt) >= from).length;
  const prospectsAdded = companies.filter((c) => c.source === "radar" && ms(c.createdAt) >= from).length;
  const conversion = meetings ? Math.round((won / meetings) * 100) : null;
  const ob = outreach.data ?? [];
  const contacted = ob.filter((o) => (o.firstSentAt ?? 0) >= from).length;
  const replied = ob.filter((o) => o.status === "replied" && (o.firstSentAt ?? 0) >= from).length;
  const waiting = ob.filter((o) => o.status === "draft").length;
  const sendingOn = Boolean(workspace?.outreach?.enabled);

  const n = DAYS[period];
  const tiles = [
    { label: "Meetings with prospects", value: meetings, target: kpis ? [kpis.meetingsPerDay[0] * n, kpis.meetingsPerDay[1] * n] as const : null, note: calOn ? "From your calendar, with people in your Directory" : "Connect a calendar to count these" },
    { label: "Companies researched", value: researched, target: kpis && contacted ? [contacted * kpis.researchPerContact, contacted * kpis.researchPerContact] as const : null, note: kpis ? `Brief: ${kpis.researchPerContact} researched for every 1 contacted` : "Investigated in Radar" },
    { label: "Prospects contacted", value: contacted, target: null, note: contacted ? `${replied} replied (${Math.round((replied / contacted) * 100)}%)` : "First emails sent from Campaigns" },
    { label: "Clients won", value: won, target: null, note: conversion != null && kpis ? `${conversion}% of meetings (brief: ${kpis.conversion[0]}–${kpis.conversion[1]}%)` : "Companies moved from prospect to client" },
    { label: "Prospects added from Radar", value: prospectsAdded, target: null, note: "New companies saved from Radar" },
  ];

  // ---- what's in the way ----
  const radarContacts = contacts.filter((c) => companies.some((co) => co.id === c.companyId && co.source === "radar"));
  const noEmail = radarContacts.filter((c) => !c.email).length;
  const blocks: Block[] = [
    { ok: radar.data?.enabled !== false, text: radar.data?.enabled === false ? "Radar can't search: Google Maps isn't connected." : "Radar is on and finding companies.", fix: radar.data?.enabled === false ? { label: "Settings", to: "/app/settings" } : undefined },
    { ok: Boolean(workspace?.radarProfile), text: workspace?.radarProfile ? "Targeting is set, so Radar ranks companies by the brief." : "No targeting yet, so Radar can't rank companies by your brief.", fix: workspace?.radarProfile ? undefined : { label: "Set up targeting", to: "/app/radar" } },
    { ok: calOn, text: calOn ? "Your calendar is connected, so meetings are counted." : "Meetings can't be counted: your calendar isn't connected.", fix: calOn ? undefined : { label: "Connect in My profile", to: "/app/profile" } },
    { ok: sendingOn, text: sendingOn ? "Campaigns sending is on: approved emails and follow-ups go out automatically." : "Campaigns sending is off, so no prospect is being contacted.", fix: sendingOn ? undefined : { label: "Sending settings", to: "/app/campaigns" } },
    ...(waiting ? [{ ok: false, text: `${fmtNum(waiting)} ${waiting === 1 ? "email is" : "emails are"} waiting for your approval.`, fix: { label: "Review in Campaigns", to: "/app/campaigns" } }] : []),
    { ok: true, text: "Replies are marked by hand for now (\"They replied\" in Campaigns), which stops the follow-ups. Reading the inbox automatically comes next." },
    ...(radar.data?.team && mx.data !== undefined ? [{ ok: mx.data === true, text: mx.data ? "sales@chalanas.in can receive mail." : "sales@chalanas.in isn't set up yet, so outreach has no address to send from or receive replies at.", fix: mx.data ? undefined : { label: "Add chalanas.in to Google Workspace", href: "https://admin.google.com/ac/domains/manage" } }] : []),
    ...(noEmail ? [{ ok: false, text: `${fmtNum(noEmail)} ${noEmail === 1 ? "contact" : "contacts"} saved from Radar ${noEmail === 1 ? "has" : "have"} no email, so ${noEmail === 1 ? "it" : "they"} can't be reached by email.`, fix: { label: "See in Directory", to: "/app/directory" } }] : []),
  ];
  const open = blocks.filter((b) => !b.ok).length;

  return (
    <Panel title="Results against the brief" className="mb-6"
      sub={kpis ? "Targets come from the affiliate brief. Day, week and month count working days." : "Add targets in Radar → Targeting to compare results with them."}>
      <div className="mb-4"><Seg label="Period" value={period} onChange={(v) => setPeriod(v as Period)} options={[["day", "Today"], ["week", "This week"], ["month", "This month"]]} /></div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {tiles.map((t) => {
          const tone = t.value == null || !t.target ? "plain" : t.value >= t.target[0] ? "mint" : t.value >= t.target[0] / 2 ? "peach" : "rose";
          return (
            <li key={t.label} className="rounded-[18px] px-4 py-3.5 clay-sm">
              <span className="text-[13px] text-slate">{t.label}</span>
              <strong className="wdth-80 block text-[26px] leading-tight font-bold">{t.value == null ? "–" : fmtNum(t.value)}</strong>
              {t.target && <Badge tone={tone}>Target {t.target[0]}–{t.target[1]}</Badge>}
              <p className="mt-1.5 text-[12.5px] leading-snug text-slate">{t.note}</p>
            </li>
          );
        })}
      </ul>
      <h3 className="mt-6 mb-2 text-base font-semibold">{open ? `${open} ${open === 1 ? "thing stops" : "things stop"} the app reaching these targets on its own` : "Nothing is in the way"}</h3>
      <ul className="grid gap-2">
        {blocks.map((b) => (
          <li key={b.text} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] px-3.5 py-2.5 pressed">
            <Badge tone={b.ok ? "mint" : "rose"}>{b.ok ? "Done" : "To fix"}</Badge>
            <span className="min-w-0 flex-1 text-[14px]">{b.text}</span>
            {b.fix && (b.fix.to ? <Link to={b.fix.to} className="text-[13.5px] font-semibold underline">{b.fix.label}</Link>
              : <a href={b.fix.href} target="_blank" rel="noopener" className="text-[13.5px] font-semibold underline">{b.fix.label}</a>)}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
