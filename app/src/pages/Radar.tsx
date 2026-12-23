import { useEffect, useState } from "react";
import { Link } from "react-router";
import { create } from "zustand";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { toast } from "sonner";
import { auth, callFn, db, errorMessage } from "@/lib/firebase";
import { col, useCrm } from "@/lib/crm";
import { cx, fmtNum, fmtPhone, lsGet, lsSet, money, waLink } from "@/lib/format";
import { useSession } from "@/auth/session";
import { Badge, Banner, Button, Checkbox, Empty, Field, Input, Msg, PageHeader, Select } from "@/ui";
import TargetingDrawer, { CHALANAS_BRIEF, profileSummary, quickPlaces } from "@/features/radar/Targeting";
import { updateDoc } from "firebase/firestore";

interface DM { name: string; title: string; email?: string; emailSource?: string; phone?: string; mobile?: boolean; whatsapp?: string }
interface Result {
  placeId: string; name: string; website?: string; category?: string; city?: string; state?: string; country?: string; phone?: string; rating?: number; reviews?: number; mapsUrl?: string;
  existingCompanyId?: string | null; investigated?: boolean; websiteReadable?: boolean; summary?: string; aiError?: string; fitScore?: number | null; fitReason?: string;
  revenue?: { min: number; max: number; confidence: string; basis: string } | null; employees?: { min: number; max: number } | null; outreachAngle?: string;
  decisionMakers?: DM[]; companyEmails?: string[]; personalEmails?: string[]; phones?: { number: string; whatsapp?: boolean }[];
  regionTier?: number | null; revenueTier?: string; englishBusiness?: boolean | null; matchedServices?: string[]; qualification?: string;
}
interface Quota { searches: { used: number; cap: number }; investigations: { used: number; cap: number } }
interface Hist { id: string; query: string; location: string; count: number; investigated: number }

const useRadar = create<{ searchId: string | null; query: string; location: string; tier?: number | null; results: Result[]; selected: string[]; enabled: boolean | null; team: boolean; quota: Quota | null; history: Hist[] }>(() => ({
  searchId: null, query: "", location: "", results: [], selected: [], enabled: null, team: false, quota: null, history: [],
}));
const set = useRadar.setState;
const REV_OPTS: [number, string][] = [[5e5, "$500k"], [1e6, "$1M"], [5e6, "$5M"], [10e6, "$10M"], [25e6, "$25M"], [50e6, "$50M"], [60e6, "$60M (₹500 Cr)"], [100e6, "$100M"], [250e6, "$250M"], [1e9, "$1B"]];
const pref = (k: string, d = "") => lsGet(k, d);

export default function Radar() {
  const { isAdmin, isOwner, workspace, wid } = useSession();
  const profile = workspace?.radarProfile;
  const [targeting, setTargeting] = useState(false);
  const R = useRadar();
  const [q, setQ] = useState(R.query), [where, setWhere] = useState(R.location), [n, setN] = useState("20");
  const [min, setMin] = useState(+pref("radarMin", "5000000")), [max, setMax] = useState(+pref("radarMax", "50000000"));
  const [offer, setOffer] = useState(pref("radarOffer"));
  useEffect(() => { if (!offer && profile?.offer) setOffer(profile.offer); }, [profile?.offer]); // eslint-disable-line react-hooks/exhaustive-deps
  // start the revenue range at the targeting's minimum company size, unless the user has picked their own
  useEffect(() => {
    if (profile?.minRevenue && !lsGet("radarMinSet")) { setMin(profile.minRevenue); setMax((m) => Math.max(m, 1e9)); }
  }, [profile?.minRevenue]);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [prefs, setPrefs] = useState({ hideCrm: pref("radarHideCrm", "1") === "1", onlyTarget: pref("radarOnlyTarget") === "1", onlyDM: pref("radarOnlyDM") === "1", sort: pref("radarSort", "fit") });

  useEffect(() => {
    callFn<{ enabled: boolean; quota: Quota; searches: Hist[]; team: boolean }>("radarHistory")
      .then((d) => set({ enabled: d.enabled, quota: d.quota, history: d.searches, team: d.team }))
      .catch(() => set({ enabled: null }));
  }, []);

  // The Chalanas team's own workspace starts from the affiliate brief, so there's nothing to set up.
  useEffect(() => {
    if (R.team && isOwner && wid && workspace && !workspace.radarProfile)
      updateDoc(doc(db, "workspaces", wid), { radarProfile: CHALANAS_BRIEF }).then(() => toast("Targeting set from the Chalanas affiliate brief")).catch(() => {});
    else if (R.team && isOwner && wid && workspace?.radarProfile && (workspace.radarProfile.minRevenue === undefined || !workspace.radarProfile.kpis))
      updateDoc(doc(db, "workspaces", wid), { "radarProfile.minRevenue": workspace.radarProfile.minRevenue ?? CHALANAS_BRIEF.minRevenue, "radarProfile.kpis": CHALANAS_BRIEF.kpis }).catch(() => {});
  }, [R.team, isOwner, wid, workspace]);

  const setPref = (k: keyof typeof prefs, store: string, v: boolean | string) => { lsSet(store, typeof v === "boolean" ? (v ? "1" : "0") : v); setPrefs((p) => ({ ...p, [k]: v })); };
  const inTarget = (r: Result) => (r.revenue ? r.revenue.max >= min && r.revenue.min <= max : null);

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    const loc = where.trim();
    if (!loc && !profile?.regions?.length) return setMsg({ text: "Add a location." });
    setBusy(true); setMsg({ text: "Searching Google Maps…", ok: true });
    try {
      const d = await callFn<{ searchId: string; query?: string; location?: string; tier?: number | null; results: Result[]; quota: Quota }>("radarSearch", { query: q.trim(), location: loc, limit: Number(n) });
      const label = d.query || q.trim() || "All industries", place = d.location || loc;
      set((s) => ({ searchId: d.searchId, query: label, location: place, tier: d.tier ?? null, results: d.results, selected: [],
        quota: s.quota ? { ...s.quota, searches: d.quota.searches } : d.quota,
        history: [{ id: d.searchId, query: label, location: place, count: d.results.length, investigated: 0 }, ...s.history] }));
      setMsg({ text: "" });
    } catch (err) { setMsg({ text: errorMessage(err, "The search didn't work. Try again.") }); }
    setBusy(false);
  };

  const load = async (id: string) => {
    try {
      const d = await callFn<{ searchId: string; query: string; location: string; results: Result[] }>("radarLoad", { searchId: id });
      set({ searchId: d.searchId, query: d.query, location: d.location, tier: null, results: d.results, selected: [] });
      setQ(d.query.startsWith("All industries") ? "" : d.query);
    } catch (err) { toast(errorMessage(err, "Couldn't open that search.")); }
  };

  const investigate = async (ids: string[]) => {
    ids = ids.filter((id) => useRadar.getState().results.some((r) => r.placeId === id && !r.investigated));
    if (!ids.length) return toast("Those companies are already investigated.");
    let done = 0;
    for (let i = 0; i < ids.length; i += 5) {
      setProgress(`Investigating ${done + 1}–${Math.min(done + 5, ids.length)} of ${ids.length}… reading websites and analysing`);
      try {
        const d = await callFn<{ results: Result[]; quota: Quota }>("radarInvestigate", { searchId: useRadar.getState().searchId, placeIds: ids.slice(i, i + 5), offer, revenueMin: min, revenueMax: max });
        set((s) => ({ quota: d.quota, results: s.results.map((r) => d.results.find((u) => u.placeId === r.placeId) ?? r) }));
        done += Math.min(5, ids.length - i);
      } catch (err) { toast(errorMessage(err, "Investigation stopped.")); break; }
    }
    setProgress("");
    if (done) toast(`${done} ${done === 1 ? "company" : "companies"} investigated`);
  };

  const addToProspects = async (ids: string[]) => {
    const { companies, contacts } = useCrm.getState();
    const picks = R.results.filter((r) => ids.includes(r.placeId));
    const byEmail = new Set(contacts.map((c) => (c.email ?? "").toLowerCase()).filter(Boolean));
    const byNameCo = new Set(contacts.map((c) => `${c.name.toLowerCase()}|${c.companyId}`));
    const uid = auth.currentUser?.uid ?? "";
    const b = writeBatch(db);
    const linked = new Map<string, string>();
    const toWrite: string[] = [];
    let nCo = 0, nCt = 0;
    for (const r of picks) {
      let companyId = r.existingCompanyId ?? "", companyName = r.name;
      if (!companyId) {
        const ref0 = doc(col("companies")); companyId = ref0.id; nCo++;
        const notes = [r.summary, r.revenue ? `Estimated revenue ${money(r.revenue.min)}–${money(r.revenue.max)} (AI estimate, ${r.revenue.confidence} confidence: ${r.revenue.basis}).` : "",
          r.outreachAngle ? `Outreach angle: ${r.outreachAngle}` : "", r.mapsUrl ? `Google Maps: ${r.mapsUrl}` : ""].filter(Boolean).join("\n");
        b.set(ref0, { name: r.name, type: "prospect", industry: r.category ?? "", website: r.website ?? "", email: r.companyEmails?.[0] ?? "", phone: r.phone ?? "",
          city: r.city ?? "", state: r.state ?? "", country: r.country ?? "", notes, source: "radar",
          radar: { placeId: r.placeId, fitScore: r.fitScore ?? null, revenue: r.revenue ?? null, searchId: R.searchId },
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid });
      } else companyName = companies.find((c) => c.id === companyId)?.name ?? r.name;
      for (const d of r.decisionMakers ?? []) {
        const key = `${d.name.toLowerCase()}|${companyId}`;
        if ((d.email && byEmail.has(d.email.toLowerCase())) || byNameCo.has(key)) continue;
        byNameCo.add(key); if (d.email) byEmail.add(d.email.toLowerCase());
        const cref = doc(col("contacts")); if (d.email) toWrite.push(cref.id);
        b.set(cref, { name: d.name, title: d.title ?? "", email: d.email ?? "", phone: d.mobile ? "" : d.phone ?? "", mobile: d.mobile ? d.phone ?? "" : "",
          city: r.city ?? "", state: r.state ?? "", country: r.country ?? "", status: "prospect", companyId, companyName,
          source: "radar", emailSource: d.emailSource ?? "", whatsapp: d.whatsapp ?? "", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid });
        nCt++;
      }
      linked.set(r.placeId, companyId);
    }
    try {
      await b.commit();
      set((s) => ({ selected: [], results: s.results.map((r) => (linked.has(r.placeId) ? { ...r, existingCompanyId: linked.get(r.placeId) } : r)) }));
      toast(`Added ${nCo} ${nCo === 1 ? "company" : "companies"} and ${nCt} ${nCt === 1 ? "contact" : "contacts"} to Prospects`);
      // write the first emails straight away; they wait in Campaigns for approval
      if (toWrite.length) callFn<{ drafted: number }>("outreachDraft", { contactIds: toWrite.slice(0, 10) })
        .then((r) => r.drafted && toast(`${r.drafted} ${r.drafted === 1 ? "email" : "emails"} written for your approval in Campaigns`)).catch(() => {});
    } catch (err) { console.error(err); toast("Couldn't add to Prospects. Try again."); }
  };

  let rows = R.results.filter((r) => (!prefs.hideCrm || !r.existingCompanyId) && (!prefs.onlyTarget || inTarget(r) === true) && (!prefs.onlyDM || (r.decisionMakers ?? []).some((d) => d.email || d.phone)));
  const tierOf = (r: Result) => r.regionTier ?? 99;
  rows = [...rows].sort((a, b) => (prefs.sort === "name" ? a.name.localeCompare(b.name)
    : prefs.sort === "region" ? tierOf(a) - tierOf(b) || (b.fitScore ?? -1) - (a.fitScore ?? -1)
    : (b.fitScore ?? -1) - (a.fitScore ?? -1) || tierOf(a) - tierOf(b)));
  const sel = R.selected.filter((id) => rows.some((r) => r.placeId === id));
  const toggle = (id: string, on: boolean) => set((s) => ({ selected: on ? [...new Set([...s.selected, id])] : s.selected.filter((x) => x !== id) }));
  const qt = R.quota;

  return (
    <>
      <PageHeader title="Radar" sub="Find decision-makers at companies that match your target, then add them to Prospects." />
      {R.enabled === false && <Banner>Radar isn't switched on yet. {R.team ? <>Add the Google Maps key in <Link to="/app/settings" className="underline">Settings → Integrations</Link>.</> : "Your Chalanas administrator needs to finish setting it up."}</Banner>}

      <form onSubmit={search} noValidate className="mb-5 rounded-[var(--radius-clay)] p-5 clay sm:p-6">
        <div className="grid items-end gap-3.5 sm:grid-cols-2 lg:grid-cols-[2fr_1.4fr_0.7fr_1.3fr]">
          <Field label={<>Companies to find <span className="font-normal text-slate">(optional)</span></>} htmlFor="r_q"><Input id="r_q" placeholder="All industries, or e.g. logistics companies" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          <Field label="Location" htmlFor="r_loc"><Input id="r_loc" list="r_places" placeholder={profile?.regions?.length ? `Next in your region tiers (starts with ${quickPlaces(profile)[0]})` : "e.g. Gurugram, Dubai, Texas"} value={where} onChange={(e) => setWhere(e.target.value)} /></Field>
          <datalist id="r_places">{quickPlaces(profile).map((x) => <option key={x} value={x} />)}</datalist>
          <Field label="How many" htmlFor="r_n"><Select id="r_n" value={n} onChange={(e) => setN(e.target.value)}><option>20</option><option>40</option><option>60</option></Select></Field>
          <Field label="Target revenue">
            <div className="flex items-center gap-2">
              <Select aria-label="Minimum revenue" value={min} onChange={(e) => { setMin(+e.target.value); lsSet("radarMin", e.target.value); lsSet("radarMinSet", "1"); }}>{REV_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <span className="text-slate">to</span>
              <Select aria-label="Maximum revenue" value={max} onChange={(e) => { setMax(+e.target.value); lsSet("radarMax", e.target.value); }}>{REV_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            </div>
          </Field>
          <Field label={<>What you offer <span className="font-normal text-slate">(Claude uses this to suggest an outreach angle for each company)</span></>} htmlFor="r_offer" className="sm:col-span-2 lg:col-span-4">
            <Input id="r_offer" placeholder="e.g. Lead generation and performance marketing for B2B companies" value={offer} onChange={(e) => setOffer(e.target.value)} onBlur={() => lsSet("radarOffer", offer.trim())} />
          </Field>
        </div>
        <p className="mt-4 text-[13.5px] text-slate">
          {profile ? <>Targeting: {profileSummary(profile)}. </> : "No targeting set yet, so companies are ranked by revenue and what you offer only. "}
          <button type="button" className="font-semibold text-ink underline" onClick={() => setTargeting(true)}>{profile ? "Edit targeting" : "Set up targeting"}</button>
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" busy={busy} disabled={R.enabled === false}>Search</Button>
          {qt && <span className="text-[13.5px] text-slate">Today: {qt.searches.cap - qt.searches.used} of {qt.searches.cap} searches and {qt.investigations.cap - qt.investigations.used} of {qt.investigations.cap} investigations left</span>}
          <Msg text={msg.text} ok={msg.ok} />
        </div>
      </form>

      {R.history.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm text-slate">
          <span>Recent searches:</span>
          {R.history.slice(0, 8).map((h) => (
            <button key={h.id} type="button" onClick={() => load(h.id)} title={`${h.investigated} of ${h.count} investigated`}
              className={cx("rounded-[12px] px-3 py-1.5 font-semibold text-ink clay-sm", h.id === R.searchId && "ring-2 ring-ink-soft/40")}>{h.query.startsWith("All industries") ? "All industries" : h.query} · {h.location} ({h.count})</button>
          ))}
        </div>
      )}

      {R.searchId && !R.results.length && <div className="clay"><Empty title="No companies found">Try a broader description or a larger area.</Empty></div>}
      {R.results.length > 0 && (
        <>
          <p className="mb-3 text-[13.5px] text-slate"><b className="text-ink">{R.query}</b> in {R.location}{R.tier ? `, region tier ${R.tier}` : ""}.{!where.trim() && profile?.regions?.length ? " Search again to continue through your region tiers." : R.query.startsWith("All industries") ? " Search again for the next sectors." : ""}</p>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <Checkbox label={`Select all (${rows.length})`} checked={sel.length > 0 && sel.length === rows.length} onChange={(e) => set((s) => ({ selected: e.target.checked ? [...new Set([...s.selected, ...rows.map((r) => r.placeId)])] : s.selected.filter((id) => !rows.some((r) => r.placeId === id)) }))} />
            <Button size="sm" disabled={!sel.length || !!progress} onClick={() => investigate(sel)}>Investigate selected{sel.length ? ` (${sel.length})` : ""}</Button>
            {isAdmin && <Button size="sm" variant="primary" disabled={!sel.length} onClick={() => addToProspects(sel)}>Add to Prospects{sel.length ? ` (${sel.length})` : ""}</Button>}
            <span className="text-[13.5px] text-slate" role="status">{progress || `${R.results.filter((r) => r.investigated).length} of ${R.results.length} investigated`}</span>
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-sm">
            <Checkbox label="Hide companies already in your CRM" checked={prefs.hideCrm} onChange={(e) => setPref("hideCrm", "radarHideCrm", e.target.checked)} />
            <Checkbox label={`Only estimated ${money(min)}–${money(max)}`} checked={prefs.onlyTarget} onChange={(e) => setPref("onlyTarget", "radarOnlyTarget", e.target.checked)} />
            <Checkbox label="Only with a decision-maker contact" checked={prefs.onlyDM} onChange={(e) => setPref("onlyDM", "radarOnlyDM", e.target.checked)} />
            <label className="flex items-center gap-2">Sort
              <select value={prefs.sort} onChange={(e) => setPref("sort", "radarSort", e.target.value)} className="h-[34px] rounded-[10px] border-0 bg-paper px-2 pressed"><option value="fit">Best fit</option>{profile?.regions?.length ? <option value="region">Region priority</option> : null}<option value="name">Name</option></select>
            </label>
          </div>
          {rows.length ? (
            <ul className="grid gap-3.5">
              {rows.map((r) => <Card key={r.placeId} r={r} picked={R.selected.includes(r.placeId)} onPick={(on) => toggle(r.placeId, on)} onInvestigate={() => investigate([r.placeId])} busy={!!progress} />)}
            </ul>
          ) : <div className="clay"><Empty title="Nothing matches these filters">Clear a filter to see more companies.</Empty></div>}
        </>
      )}
      <TargetingDrawer open={targeting} onClose={() => setTargeting(false)} team={R.team} />
    </>
  );
}

function Card({ r, picked, onPick, onInvestigate, busy }: { r: Result; picked: boolean; onPick: (on: boolean) => void; onInvestigate: () => void; busy: boolean }) {
  const dms = r.decisionMakers ?? [];
  const phones = (r.phones ?? []).filter((p) => !dms.some((d) => d.phone === p.number));
  const mails = [...(r.companyEmails ?? []), ...(r.personalEmails ?? []).filter((e) => !dms.some((d) => d.email === e))];
  const fitTone = r.fitScore == null ? "plain" : r.fitScore >= 70 ? "mint" : r.fitScore >= 40 ? "peach" : "rose";
  const mini = "inline-flex h-8 items-center rounded-[10px] bg-paper px-3 text-[13px] font-semibold text-ink-soft shadow-[var(--shadow-clay-sm)]";
  return (
    <li className={cx("rounded-[24px] p-4 clay sm:p-5", r.existingCompanyId && "opacity-80")}>
      <div className="flex flex-wrap items-start gap-3">
        <input type="checkbox" className="mt-1.5 size-[18px] accent-ink-soft" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Select ${r.name}`} />
        <div className="min-w-0 flex-1">
          <div className="text-[16.5px] font-semibold">{r.website ? <a href={r.website} target="_blank" rel="noopener" className="hover:underline">{r.name}</a> : r.name}</div>
          <div className="text-[13.5px] text-slate">
            {[r.category, [r.city, r.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
            {r.rating ? ` · ★ ${r.rating} (${fmtNum(r.reviews ?? 0)})` : ""}{r.phone ? ` · ${r.phone}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.existingCompanyId && <Badge tone="lav">In your CRM</Badge>}
          {r.regionTier != null && <Badge tone={r.regionTier === 1 ? "mint" : "plain"}>Region tier {r.regionTier}</Badge>}
          {r.revenueTier && <Badge tone={r.revenueTier === "Enterprise" ? "mint" : r.revenueTier === "Mid-market" ? "sky" : "plain"}>{r.revenueTier}</Badge>}
          {r.englishBusiness === false && <Badge tone="rose">Website not in English</Badge>}
          {r.fitScore != null && <Badge tone={fitTone} title={r.fitReason}>Fit {r.fitScore}</Badge>}
          {r.revenue && <Badge tone="sky" title={r.revenue.basis}>~{money(r.revenue.min)}–{money(r.revenue.max)} · AI estimate, {r.revenue.confidence} confidence</Badge>}
          {!r.investigated && <Button size="sm" disabled={busy} onClick={onInvestigate}>Investigate</Button>}
        </div>
      </div>
      {r.investigated && (
        <div className="mt-3.5 grid gap-2.5 border-t border-line pt-3.5 text-[14.5px] sm:pl-[30px]">
          {r.summary && <p>{r.summary}</p>}
          {r.aiError && <p className="text-[13.5px] text-slate">{r.aiError}</p>}
          {dms.map((d) => (
            <div key={d.name + d.email} className="grid items-center gap-2 rounded-[16px] px-3.5 py-2.5 pressed md:grid-cols-[1fr_1.3fr_auto]">
              <div><strong>{d.name}</strong><small className="block text-slate">{d.title}</small></div>
              <div className="text-[13.5px]">
                {d.email ? <>{d.email} <Badge tone={d.emailSource === "published" ? "mint" : "peach"} title={d.emailSource}>{d.emailSource === "published" ? "Published" : "Pattern-based"}</Badge></> : <span className="text-slate">No email found</span>}
                {d.phone && <div>{fmtPhone(d.phone)} {d.mobile && <Badge>Mobile</Badge>}</div>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {d.phone && <a className={mini} href={`tel:${d.phone}`}>Call</a>}
                {d.whatsapp && d.phone && <a className={cx(mini, "!text-[#128C4B]")} href={waLink(d.phone)} target="_blank" rel="noopener" title={d.whatsapp === "published" ? "WhatsApp number published on their website" : "Mobile number, likely on WhatsApp. Ask before messaging."}>WhatsApp</a>}
                {d.email && <a className={mini} href={`mailto:${d.email}`}>Email</a>}
              </div>
            </div>
          ))}
          {!dms.length && r.websiteReadable && <p className="text-[13.5px] text-slate">No owners or directors are named on their website.</p>}
          {(mails.length > 0 || phones.length > 0) && (
            <p className="text-[13.5px] text-slate"><b className="text-ink">Company contacts:</b>{" "}
              {[...mails.map((m) => <span key={m}>{m}</span>), ...phones.map((p) => <span key={p.number}>{fmtPhone(p.number)}{p.whatsapp && <> <a className="font-semibold text-[#128C4B] underline" href={waLink(p.number)} target="_blank" rel="noopener">WhatsApp</a></>}</span>)]
                .map((el, i) => <span key={i}>{i > 0 && " · "}{el}</span>)}
            </p>
          )}
          {r.employees && <p className="text-[13.5px] text-slate"><b className="text-ink">Team size:</b> about {fmtNum(r.employees.min)}–{fmtNum(r.employees.max)} people (AI estimate)</p>}
          {!!r.matchedServices?.length && <p className="text-[13.5px] text-slate"><b className="text-ink">Likely needs:</b> {r.matchedServices.join(", ")}</p>}
          {r.qualification && <p className="text-[13.5px] text-slate"><b className="text-ink">Qualification:</b> {r.qualification}</p>}
          {r.outreachAngle && <p className="rounded-[14px] bg-marigold/15 px-3.5 py-2.5"><b>Outreach angle:</b> {r.outreachAngle}</p>}
        </div>
      )}
    </li>
  );
}
