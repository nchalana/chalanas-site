// Radar targeting profile: who the workspace sells to. Saved on the workspace (owner edits), read by Radar's
// search (region tier of each result) and investigation (fit score, revenue tier, qualification).
import { useEffect, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useSession } from "@/auth/session";
import type { RadarProfile } from "@/lib/types";
import { Button, Checkbox, Drawer, Field, Input, Msg, Select, Textarea } from "@/ui";

const EMPTY: RadarProfile = { offer: "", decisionMakers: "", exception: "", qualifiers: "", english: false, minRevenue: 0, enterpriseMin: 0, midMin: 0, regions: [] };

/** Chalanas's own affiliate brief, as a starting point for the Chalanas team. */
export const CHALANAS_BRIEF: RadarProfile = {
  offer: "Strategy advisory, business audits, business consulting (investment readiness, IPOs, JVs, M&A, international expansion), business research, non-technical training, vendor evaluation, talent acquisition, marketing services and sales execution.",
  decisionMakers: "Business owner, founder, CEO, managing director, CXOs",
  exception: "CXOs, VPs and directors at Fortune 500-scale multinationals",
  qualifiers: "Right decision-maker at the right company at the right time; open to a fixed retainer with 50–75% in advance; ready to start within 1 week to 1 month; ready to sign an NDA and SOW within 48–72 hours.",
  english: true,
  minRevenue: 60_000_000,
  kpis: { meetingsPerDay: [4, 5], conversion: [20, 80], researchPerContact: 10 },
  enterpriseMin: 5_000_000,
  midMin: 500_000,
  regions: [
    { name: "India", places: "Gurugram, Delhi, Noida, Faridabad, Ghaziabad, India" },
    { name: "UAE and GCC", places: "Dubai, Sharjah, Abu Dhabi, Ajman, Ras Al Khaimah, Fujairah, UAE, Saudi Arabia, Qatar, Kuwait, Oman, Bahrain" },
    { name: "North Africa and Asia", places: "Egypt, Singapore, Malaysia, Thailand, Vietnam, Indonesia, South Korea, Japan, China, Bangladesh" },
    { name: "Western regions and worldwide", places: "USA, Canada, Mexico, UK, Ireland, Germany, France, Denmark, Sweden, Spain, Italy, then any other market" },
  ],
};

const MONEY: [number, string][] = [[0, "Not set"], [250_000, "$250k"], [500_000, "$500k"], [1e6, "$1M"], [2e6, "$2M"], [5e6, "$5M"], [10e6, "$10M"], [25e6, "$25M"], [50e6, "$50M"], [60e6, "$60M (₹500 Cr)"], [100e6, "$100M"], [250e6, "$250M"], [1e9, "$1B"]];

export function profileSummary(p?: RadarProfile | null) {
  if (!p) return "";
  const m = (v: number) => (v >= 1e6 ? `$${v / 1e6}M` : `$${v / 1e3}k`);
  return [p.decisionMakers && p.decisionMakers.split(",")[0].trim(), p.minRevenue ? `revenue from ${MONEY.find(([v]) => v === p.minRevenue)?.[1] ?? m(p.minRevenue)}` : "", p.enterpriseMin ? `Enterprise from ${m(p.enterpriseMin)}` : "",
    p.regions?.length ? `${p.regions.length} region ${p.regions.length === 1 ? "tier" : "tiers"}` : "", p.english ? "English-speaking" : ""].filter(Boolean).join(" · ");
}

/** First few places of each tier, for one-tap locations. */
export function quickPlaces(p?: RadarProfile | null) {
  return (p?.regions ?? []).flatMap((t) => t.places.split(/[,;\n]/).map((x) => x.trim()).filter((x) => x && !/\b(then|any|other|worldwide)\b/i.test(x)).slice(0, 3));
}

export default function TargetingDrawer({ open, onClose, team }: { open: boolean; onClose: () => void; team: boolean }) {
  const { workspace, wid, isOwner } = useSession();
  const [p, setP] = useState<RadarProfile>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (open) { setP({ ...EMPTY, ...(workspace?.radarProfile ?? {}) }); setMsg(""); } }, [open, workspace]);

  const upd = <K extends keyof RadarProfile>(k: K, v: RadarProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const updTier = (i: number, k: "name" | "places", v: string) => setP((x) => ({ ...x, regions: x.regions.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }));
  const save = async () => {
    if (!wid) return;
    const regions = p.regions.map((t) => ({ name: t.name.trim(), places: t.places.trim() })).filter((t) => t.places);
    if (p.midMin && p.enterpriseMin && p.midMin >= p.enterpriseMin) return setMsg("Mid-market has to start below Enterprise.");
    setBusy(true);
    try {
      await updateDoc(doc(db, "workspaces", wid), { radarProfile: { ...p, offer: p.offer.trim(), decisionMakers: p.decisionMakers.trim(), exception: p.exception.trim(), qualifiers: p.qualifiers.trim(), regions } });
      toast("Targeting saved"); onClose();
    } catch (e) { console.error(e); setMsg("Couldn't save the targeting. Try again."); }
    setBusy(false);
  };
  const ro = !isOwner;

  return (
    <Drawer open={open} onClose={onClose} title="Targeting" wide
      footer={<><span className="flex-1" /><Button onClick={onClose}>{ro ? "Close" : "Cancel"}</Button>{!ro && <Button variant="primary" busy={busy} onClick={save}>Save targeting</Button>}</>}>
      <p className="mb-4 text-slate">Radar uses this to rank the companies it finds: region priority, revenue tier, the decision-makers you want and what makes a lead qualified.{ro && " Only the workspace owner can change it."}</p>
      {team && !ro && <div className="mb-5"><Button size="sm" onClick={() => setP(CHALANAS_BRIEF)}>Fill in from the Chalanas affiliate brief</Button></div>}
      <fieldset disabled={ro} className="grid gap-4">
        <Field label="What you sell" htmlFor="t_offer" hint="Radar suggests which of these each company is most likely to need."><Textarea id="t_offer" rows={3} value={p.offer} onChange={(e) => upd("offer", e.target.value)} /></Field>
        <Field label="Decision-makers to reach" htmlFor="t_dm"><Input id="t_dm" placeholder="e.g. Business owner, founder, CEO, managing director" value={p.decisionMakers} onChange={(e) => upd("decisionMakers", e.target.value)} /></Field>
        <Field label="Exception" htmlFor="t_ex" hint="Other people worth reaching in some companies, if any."><Input id="t_ex" placeholder="e.g. CXOs at Fortune 500-scale multinationals" value={p.exception} onChange={(e) => upd("exception", e.target.value)} /></Field>
        <Field label="Minimum company revenue" htmlFor="t_min" hint="Smaller companies are marked Below target size. The exception above still applies."><Select id="t_min" value={p.minRevenue ?? 0} onChange={(e) => upd("minRevenue", +e.target.value)}>{MONEY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Enterprise: annual revenue from" htmlFor="t_ent"><Select id="t_ent" value={p.enterpriseMin} onChange={(e) => upd("enterpriseMin", +e.target.value)}>{MONEY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Mid-market: annual revenue from" htmlFor="t_mid" hint="Smaller companies are marked as short-term work only."><Select id="t_mid" value={p.midMin} onChange={(e) => upd("midMin", +e.target.value)}>{MONEY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        </div>
        <Field label="A lead is qualified when" htmlFor="t_q"><Textarea id="t_q" rows={3} value={p.qualifiers} onChange={(e) => upd("qualifiers", e.target.value)} /></Field>
        <Checkbox label="Only companies that do business in English" checked={p.english} onChange={(e) => upd("english", e.target.checked)} />
        <div>
          <p className="mb-2 font-semibold">Region priority</p>
          <p className="mb-3 text-[13.5px] text-slate">Tier 1 ranks highest. List cities and countries separated by commas. Add "then any other market" to a tier to catch everywhere else.</p>
          <div className="grid gap-3">
            {p.regions.map((t, i) => (
              <div key={i} className="grid gap-2 rounded-[16px] p-3 pressed sm:grid-cols-[180px_1fr_auto] sm:items-start">
                <Input aria-label={`Tier ${i + 1} name`} placeholder={`Tier ${i + 1}`} value={t.name} onChange={(e) => updTier(i, "name", e.target.value)} />
                <Textarea aria-label={`Tier ${i + 1} places`} rows={2} placeholder="e.g. Gurugram, Delhi, India" value={t.places} onChange={(e) => updTier(i, "places", e.target.value)} />
                {!ro && <Button size="sm" variant="ghost" onClick={() => setP((x) => ({ ...x, regions: x.regions.filter((_, j) => j !== i) }))} aria-label={`Remove tier ${i + 1}`}>Remove</Button>}
              </div>
            ))}
          </div>
          {!ro && p.regions.length < 6 && <Button size="sm" className="mt-3" onClick={() => upd("regions", [...p.regions, { name: "", places: "" }])}>Add a region tier</Button>}
        </div>
      </fieldset>
      <div className="mt-3"><Msg text={msg} /></div>
    </Drawer>
  );
}
