// Fake callable Cloud Functions with realistic responses. window.__calls records every call for assertions.
import { auth } from "./auth";
import { doc, setDoc, updateDoc, deleteDoc } from "./firestore";
const calls: { name: string; data: any }[] = ((window as any).__calls = []);
const err = (code: string, message: string) => Object.assign(new Error(message), { code: `functions/${code}` });
const team = () => ["nav@wackowave.com", "abhishek@chalanas.com"].includes(auth.currentUser?.email ?? "") && !!auth.currentUser?.emailVerified;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (d: number, h: number, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.toISOString(); };

const S: any = {
  cal: { google: { available: true, connected: true, email: "nav@wackowave.com" }, microsoft: { available: true, connected: false, email: "" } },
  int: { google: { clientId: "1234-abc.apps.googleusercontent.com", hasSecret: true, secretEnding: "x9Q2" }, microsoft: { clientId: "", hasSecret: false, secretEnding: "" }, brevo: { hasKey: true, keyEnding: "7f3a" }, maps: { hasKey: true, keyEnding: "Lk2s" }, updatedBy: "nav@wackowave.com", updatedAt: new Date().toISOString() },
  ai: { connected: true, managed: true, last4: "", model: "claude-sonnet-5-5", models: { "claude-sonnet-5-5": "Claude Sonnet 5.5 (balanced)", "claude-opus-5-5": "Claude Opus 5.5 (most capable)", "claude-haiku-5-5": "Claude Haiku 5.5 (fastest)" }, usage: { requests: 12, inputTokens: 18400, outputTokens: 6200 } },
  quota: { searches: { used: 2, cap: 30 }, investigations: { used: 11, cap: 200 } },
  subs: { subscribed: 1284, unsubscribed: 17, campaigns: [{ id: "c1", subject: "What's new at Chalanas — December", status: "sent", sent: 1279, failed: 3, createdAt: day(-6, 10) }] },
};
const places = [
  ["p1", "Swift Freight Logistics", "https://swiftfreight.example", "Logistics service", "Gurugram"],
  ["p2", "NorthStar Cargo Movers", "https://northstar.example", "Freight forwarding", "Gurugram"],
  ["p3", "Aravali Supply Chain", "", "Logistics service", "Manesar"],
  ["p4", "BlueLine Express", "https://blueline.example", "Courier service", "Gurugram"],
].map(([placeId, name, website, category, city]) => ({ placeId, name, website, category, city, state: "Haryana", country: "India", phone: "+91 124 455 0000", rating: 4.3, reviews: 212, existingCompanyId: null, investigated: false }));

const st = () => (window as any).__store as Map<string, any>;
const wsId = () => [...st().keys()].find((k) => /^workspaces\/[^/]+$/.test(k))!.split("/")[1];
const handlers: Record<string, (d: any) => any> = {
  outreachDraft: async (d) => {
    await wait(150); const w = wsId(); let n = 0;
    const ids: string[] = d.contactIds?.length ? d.contactIds : [...st().keys()].filter((k) => k.startsWith(`workspaces/${w}/contacts/`) && st().get(k).email && st().get(k).status === "prospect" && !st().has(`workspaces/${w}/outreach/${k.split("/").pop()}`)).map((k) => k.split("/").pop()!);
    for (const id of ids.slice(0, 10)) {
      const c = st().get(`workspaces/${w}/contacts/${id}`); if (!c?.email) continue;
      await setDoc(doc(null, `workspaces/${w}/outreach/${id}`), { contactId: id, companyId: c.companyId || "", companyName: c.companyName || "", name: c.name, title: c.title || "", email: c.email, country: c.country || "", status: "draft",
        steps: [{ subject: `${c.companyName || "Your team"} and growth in 2027`, body: `Hi ${c.name.split(" ")[0]},\n\nA short note about ${c.companyName}.`, afterDays: 0, status: "draft" },
          { subject: "Re: growth", body: "One more thought.", afterDays: 3, status: "draft" }, { subject: "Re: growth", body: "Last note.", afterDays: 7, status: "draft" }] });
      n++;
    }
    return { drafted: n, skipped: [] };
  },
  outreachUpdate: async (d) => {
    const w = wsId(); const ids: string[] = d.ids ?? [d.id];
    for (const id of ids) {
      const ref = doc(null, `workspaces/${w}/outreach/${id}`);
      if (d.action === "approve") await updateDoc(ref, { status: "approved" });
      else if (d.action === "skip") await deleteDoc(ref);
      else if (d.action === "edit") await updateDoc(ref, { steps: st().get(ref.path).steps.map((x: any, i: number) => ({ ...x, ...(d.steps[i] ?? {}) })) });
      else await updateDoc(ref, { status: d.action === "replied" ? "replied" : "stopped" });
    }
    return { done: ids.length };
  },
  subscribeNewsletter: () => ({ ok: true }),
  calendarStatus: () => S.cal,
  calendarConnectStart: (d) => ({ url: `/app/profile?calendar_connected=${d.provider}` }),
  calendarDisconnect: (d) => { S.cal[d.provider] = { ...S.cal[d.provider], connected: false, email: "" }; return { ok: true }; },
  calendarEvents: () => ({ errors: {}, events: S.cal.google.connected || S.cal.microsoft.connected ? [
    { id: "e1", provider: "google", title: "Pipeline review", start: day(0, 15), end: day(0, 15, 30), allDay: false, attendees: [], meeting: "https://meet.google.com/abc-defg-hij", link: "https://calendar.google.com" },
    { id: "e2", provider: "google", title: "Intro call: Organic OTC", start: day(1, 11), end: day(1, 11, 30), allDay: false, attendees: ["priya@organicotc.example"], link: "https://calendar.google.com" },
    { id: "e3", provider: "google", title: "Team offsite", start: day(3, 0).slice(0, 10), end: day(4, 0).slice(0, 10), allDay: true, attendees: [] },
  ] : [] }),
  calendarCreateEvent: (d) => { S.lastEvent = d; return { id: "new", link: "https://calendar.google.com" }; },
  integrationsGet: () => ({ allowed: team(), ...S.int }),
  integrationsSave: async (d) => {
    if (!team()) throw err("permission-denied", "Only the Chalanas team can change integrations.");
    await wait(150);
    if (d.clear) { if (d.section === "brevo" || d.section === "maps") S.int[d.section] = { hasKey: false, keyEnding: "" }; else S.int[d.section] = { clientId: "", hasSecret: false, secretEnding: "" }; return { ok: true }; }
    if ((d.section === "brevo" || d.section === "maps") && !d.apiKey) throw err("invalid-argument", "Paste the API key first.");
    if (d.section === "brevo" || d.section === "maps") S.int[d.section] = { hasKey: true, keyEnding: d.apiKey.slice(-4) };
    else S.int[d.section] = { clientId: d.clientId, hasSecret: S.int[d.section].hasSecret || !!d.clientSecret, secretEnding: d.clientSecret ? d.clientSecret.slice(-4) : S.int[d.section].secretEnding };
    return { ok: true };
  },
  aiKeyStatus: () => (team() ? S.ai : { ...S.ai, managed: false, connected: !!S.custKey, last4: S.custKey?.slice(-4) ?? "" }),
  saveAiKey: async (d) => { await wait(150); if (!d.apiKey.startsWith("sk-ant-")) throw err("invalid-argument", "That doesn't look like an Anthropic API key. It should start with sk-ant-."); S.custKey = d.apiKey; return { ok: true }; },
  setAiModel: (d) => { S.ai.model = d.model; return { ok: true }; },
  removeAiKey: () => { S.custKey = null; return { ok: true }; },
  aiComplete: async () => { await wait(200); return { text: "Growth-focused digital marketing for Gurugram's ambitious brands.\nWe turn clicks into customers with performance campaigns that pay for themselves.\nLet's talk about your next quarter.", usage: { inputTokens: 42, outputTokens: 51 }, billedTo: team() ? "chalanas" : "you" }; },
  radarHistory: () => ({ enabled: true, team: team(), quota: S.quota, searches: [{ id: "s0", query: "dental clinics", location: "Dubai", count: 18, investigated: 4 }] }),
  radarSearch: async (d) => { await wait(200); S.quota.searches.used++; S.results = places.map((p, i) => ({ ...p, regionTier: [2, 1, null, 3][i % 4] })); return { searchId: "s1", query: d.query || "All industries (sectors 1–4 of 24): manufacturing companies, IT services companies, logistics companies, hospitals and healthcare groups", location: d.location || "Gurugram", tier: 1, results: S.results.slice(0, d.limit), quota: S.quota }; },
  radarLoad: () => ({ searchId: "s0", query: "dental clinics", location: "Dubai", results: [{ ...places[0], placeId: "d1", name: "Smile Studio Dental", city: "Dubai", country: "UAE" }] }),
  radarInvestigate: async (d) => {
    await wait(250);
    S.quota.investigations.used += d.placeIds.length;
    const results = d.placeIds.map((id: string, i: number) => {
      const p = (S.results ?? places).find((x: any) => x.placeId === id) ?? places[0];
      return { ...p, investigated: true, websiteReadable: !!p.website, summary: `${p.name} runs road freight and warehousing for FMCG brands across North India.`,
        fitScore: [82, 64, 35, 71][i % 4], fitReason: "Mid-size, growing, weak digital presence.", revenue: { min: 8e6, max: 20e6, confidence: "medium", basis: "Fleet size and 6 branches" },
        employees: { min: 120, max: 250 }, outreachAngle: "Their site has no lead capture; pitch a B2B lead-gen funnel for shipper enquiries.",
        decisionMakers: p.website ? [{ name: "Rohit Malhotra", title: "Founder & Managing Director", email: `rohit@${new URL(p.website).hostname}`, emailSource: "published", phone: "+919811122233", mobile: true, whatsapp: "likely" },
          { name: "Anita Rao", title: "Director, Operations", email: `anita.rao@${new URL(p.website).hostname}`, emailSource: "pattern" }] : [],
        revenueTier: ["Enterprise", "Mid-market", "Short-term only", "Enterprise"][i % 4], englishBusiness: i % 4 !== 2,
        matchedServices: ["Sales execution", "Business consulting"], qualification: "Owner is named and reachable; no sign yet of budget timing.",
        companyEmails: p.website ? [`info@${new URL(p.website).hostname}`] : [], phones: [{ number: "+911244550000" }] };
    });
    S.results = (S.results ?? []).map((r: any) => results.find((u: any) => u.placeId === r.placeId) ?? r);
    return { results, quota: S.quota };
  },
  subscriberStats: () => { if (!team()) throw err("permission-denied", "Only the Chalanas team can manage the newsletter."); return S.subs; },
  importSubscribers: (d) => { const added = d.rows.length - 1; S.subs.subscribed += added; return { added, updated: 1, skippedUnsubscribed: 0, invalid: 0 }; },
  sendCampaign: async (d) => { await wait(150); if (d.test) return { sentTo: auth.currentUser?.email }; S.subs.campaigns.unshift({ id: "c" + Date.now(), subject: d.subject, status: "sent", sent: S.subs.subscribed, failed: 0, createdAt: new Date().toISOString() }); return { sent: S.subs.subscribed, failed: 0 }; },
};
(window as any).__fnState = S;
export const getFunctions = () => ({});
export function httpsCallable(_f: unknown, name: string) {
  return async (data: any) => {
    calls.push({ name, data });
    await wait(40);
    const h = handlers[name];
    if (!h) throw err("not-found", `No mock for ${name}`);
    return { data: await h(data ?? {}) };
  };
}
