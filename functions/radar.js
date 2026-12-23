// Radar: Chalanas's own prospecting engine.
// 1. Discover  — Google Places text search finds companies by industry + location.
// 2. Investigate — reads each company's public website (home, contact, about, team pages; robots.txt respected)
//                  and pulls published emails, phones, WhatsApp links and leadership names.
// 3. Analyse   — Claude (the workspace's own key) estimates revenue/headcount from public signals, scores fit,
//                  and suggests an outreach angle. It may only cite contacts found on the website.
// Results are saved per workspace in workspaces/{wid}/radarSearches/{id}.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineInt } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ENC_SECRET, integrations } = require("./shared");
const { runClaude, workspaceFor, isTeam } = require("./claude");

const REGION = "asia-south1";
const DAILY_SEARCHES = defineInt("RADAR_DAILY_SEARCHES", { default: 30 });
const DAILY_INVESTIGATIONS = defineInt("RADAR_DAILY_INVESTIGATIONS", { default: 200 });
const UA = "ChalanasRadar/1.0 (+https://chalanas.in)";
const db = () => getFirestore();

// ---------- usage caps (per workspace per day) ----------
const today = () => new Date().toISOString().slice(0, 10);
async function useQuota(wid, kind, n) {
  const ref = db().doc(`workspaces/${wid}/private/radarUsage`);
  const snap = await ref.get();
  const d = snap.exists && snap.data().day === today() ? snap.data() : { day: today(), searches: 0, investigations: 0 };
  const cap = kind === "searches" ? DAILY_SEARCHES.value() : DAILY_INVESTIGATIONS.value();
  if ((d[kind] || 0) + n > cap) {
    throw new HttpsError("resource-exhausted", kind === "searches"
      ? `You've used today's ${cap} Radar searches. More are available tomorrow.`
      : `You've investigated ${d[kind]} of today's ${cap} companies. Pick fewer, or continue tomorrow.`);
  }
  d[kind] = (d[kind] || 0) + n;
  await ref.set(d);
  return { used: d[kind], cap };
}
async function quotaStatus(wid) {
  const snap = await db().doc(`workspaces/${wid}/private/radarUsage`).get();
  const d = snap.exists && snap.data().day === today() ? snap.data() : {};
  return { searches: { used: d.searches || 0, cap: DAILY_SEARCHES.value() }, investigations: { used: d.investigations || 0, cap: DAILY_INVESTIGATIONS.value() } };
}

// ---------- helpers ----------
const domainOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const normName = (s) => String(s || "").toLowerCase().replace(/\b(pvt|private|ltd|limited|llc|inc|fze|fzco|llp|co|company)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
const comp = (components, type) => (components || []).find((c) => (c.types || []).includes(type));

// ---------- targeting profile (workspaces/{wid}.radarProfile, set by the owner on the Radar page) ----------
const clip = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
const ALIAS = { uae: "united arab emirates", usa: "united states", us: "united states", uk: "united kingdom", ksa: "saudi arabia", "delhi ncr": "delhi", gurugram: "gurugram|gurgaon" };
async function loadProfile(wid) {
  const p = (await db().doc(`workspaces/${wid}`).get()).data()?.radarProfile || {};
  const tiers = (Array.isArray(p.regions) ? p.regions : []).slice(0, 6).map((t) => ({ name: clip(t?.name, 60), places: clip(t?.places, 600) }));
  return {
    offer: clip(p.offer, 800), decisionMakers: clip(p.decisionMakers, 300), exception: clip(p.exception, 300),
    qualifiers: clip(p.qualifiers, 800), english: p.english === true,
    minRevenue: Number(p.minRevenue) > 0 ? Number(p.minRevenue) : 0,
    enterpriseMin: Number(p.enterpriseMin) > 0 ? Number(p.enterpriseMin) : 0, midMin: Number(p.midMin) > 0 ? Number(p.midMin) : 0,
    tiers,
  };
}
const esc = (x) => x.replace(/[.*+?^${}()[\]\\]/g, "\\$&");
function placesOf(text) {
  return String(text).toLowerCase().replace(/[()]/g, ",").split(/[,;\n/.]|\band\b|:/)
    .map((x) => x.trim().replace(/^(then\s+)?((all|any)\s+)?(other\s+)?((regions?|parts?|cities|areas?|markets?)\s+)?((of|in)\s+)?/, "")
      .replace(/\s+(top priority|first|primary|secondary)$/, "").trim())
    .filter((x) => x.length > 1).map((x) => ALIAS[x] || x);
}
/** 1 = top-priority region, then 2, 3…; null = outside every region tier. A tier that says "worldwide" or "any other" catches the rest. */
function regionTierOf(r, profile) {
  const hay = [r.city, r.state, r.country, r.address].join(" | ").toLowerCase();
  let catchAll = null;
  for (let i = 0; i < profile.tiers.length; i++) {
    const t = profile.tiers[i].places;
    if (/worldwide|any other|anywhere|rest of the world|global/i.test(t) && catchAll === null) catchAll = i + 1;
    if (placesOf(t).some((pl) => pl.split("|").some((x) => new RegExp(`(^|[^a-z])${esc(x)}([^a-z]|$)`).test(hay)))) return i + 1;
  }
  return catchAll;
}
/** The places to search, in priority order: every place of tier 1, then tier 2, and so on. */
function tierPlaces(profile) {
  const out = [];
  profile.tiers.forEach((t, i) => t.places.replace(/[()]/g, ",").split(/[,;\n]/).map((x) => x.replace(/^\s*(then|and)\s+/i, "").trim())
    .filter((x) => x.length > 1 && !/\b(any|other|worldwide|anywhere|rest|global)\b/i.test(x))
    .forEach((place) => out.push({ place, tier: i + 1, tierName: t.name })));
  return out;
}
function revenueTierOf(rev, profile) {
  if (!rev || (!profile.enterpriseMin && !profile.minRevenue)) return "";
  const mid = (rev.min + rev.max) / 2;
  if (profile.minRevenue && mid < profile.minRevenue) return "Below target size";
  if (!profile.enterpriseMin) return "Target size";
  if (mid >= profile.enterpriseMin) return "Enterprise";
  if (profile.midMin && mid >= profile.midMin) return "Mid-market";
  return "Short-term only";
}

// ---------- Google Places sign-in ----------
// A Maps key saved in Settings → Integrations is used if there is one. Otherwise Radar signs in to Places as this
// project's own service account (no key to leak or restrict), billed to this project.
const PROJECT = process.env.GCLOUD_PROJECT || (() => { try { return JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId; } catch { return ""; } })();
let saToken = { value: "", until: 0 };
async function placesAuth() {
  const key = (await integrations()).googleMapsApiKey;
  if (key) return { "X-Goog-Api-Key": key };
  if (saToken.until > Date.now() + 60_000) return { Authorization: `Bearer ${saToken.value}`, "X-Goog-User-Project": PROJECT };
  const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "Metadata-Flavor": "Google" } }).catch(() => null);
  if (!r || !r.ok) throw new HttpsError("failed-precondition", "Radar isn't switched on yet. The Chalanas team needs to add the Google Maps key in Settings → Integrations.");
  const t = await r.json();
  saToken = { value: t.access_token, until: Date.now() + (t.expires_in || 300) * 1000 };
  return { Authorization: `Bearer ${saToken.value}`, "X-Goog-User-Project": PROJECT };
}

// Sectors Radar works through, a few per search, when no industry is given.
const ALL_INDUSTRIES = ["manufacturing companies", "IT services companies", "logistics companies", "hospitals and healthcare groups",
  "real estate developers", "financial services firms", "engineering companies", "pharmaceutical companies", "construction companies",
  "education institutions", "hotel and hospitality groups", "retail chains", "textile and apparel companies", "automotive companies",
  "chemical companies", "food processing companies", "consulting firms", "energy and power companies", "telecom companies", "FMCG companies",
  "trading and import export companies", "media and advertising agencies", "agriculture companies", "aviation companies"];

// ---------- 1. Discover ----------
exports.radarSearch = onCall({ region: REGION, secrets: [ENC_SECRET], timeoutSeconds: 60 }, async (request) => {
  const { wid, uid } = await workspaceFor(request);
  const query = String(request.data?.query || "").trim().slice(0, 120);
  let location = String(request.data?.location || "").trim().slice(0, 120);
  const limit = [20, 40, 60].includes(Number(request.data?.limit)) ? Number(request.data.limit) : 20;
  const profile = await loadProfile(wid);
  const order = tierPlaces(profile);
  if (!location && !order.length) throw new HttpsError("invalid-argument", "Add a city, region or country to search in.");

  const auth = await placesAuth();
  const quota = await useQuota(wid, "searches", 1);
  const rotRef = db().doc(`workspaces/${wid}/private/radarRotation`);
  const rot = (await rotRef.get()).data() || {};
  const per = 4, N = ALL_INDUSTRIES.length;
  // No location given = follow the region tiers: every place of tier 1 first, then tier 2, and so on.
  let tier = null, auto = null;
  if (!location) {
    const a = { p: Number(rot.auto?.p) || 0, at: Number(rot.auto?.at) || 0 };
    const pl = order[a.p % order.length];
    location = pl.place; tier = pl.tier;
    auto = a;
  }
  // No industry given = all industries: each search covers the next few sectors for this place, in turn.
  let queries = [{ q: query, n: limit }], label = query;
  const key = location.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80) || "x";
  const at = auto ? auto.at : Number(rot[key]) || 0;
  if (!query) {
    const picks = Array.from({ length: per }, (_, i) => ALL_INDUSTRIES[(at + i) % N]);
    queries = picks.map((q) => ({ q, n: Math.ceil(limit / per) }));
    label = `All industries (sectors ${at + 1}–${Math.min(at + per, N)} of ${N}): ${picks.join(", ")}`;
  }
  const nextAt = query ? at : (at + per) % N;
  // Automatic mode moves to the next place once every sector of this one is done (or after each search for one industry).
  await rotRef.set(auto
    ? { auto: { p: query || nextAt === 0 ? (auto.p + 1) % order.length : auto.p, at: query ? auto.at : nextAt } }
    : { [key]: nextAt }, { merge: true });
  if (tier == null && profile.tiers.length) tier = regionTierOf({ city: location, address: location }, profile);

  const fields = ["id", "displayName", "formattedAddress", "addressComponents", "internationalPhoneNumber", "nationalPhoneNumber",
    "websiteUri", "rating", "userRatingCount", "primaryTypeDisplayName", "googleMapsUri", "businessStatus"].map((f) => "places." + f).join(",") + ",nextPageToken";
  const places = [], seen = new Set();
  for (const { q, n } of queries) {
    let pageToken = "", got = 0;
    while (got < n) {
      const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: { "content-type": "application/json", ...auth, "X-Goog-FieldMask": fields },
        body: JSON.stringify({ textQuery: `${q} in ${location}`, pageSize: Math.min(20, n - got), ...(pageToken ? { pageToken } : {}) }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) {
        logger.error("Places search failed", { status: r.status, message: b.error?.message });
        throw new HttpsError("unavailable", r.status === 403 ? (auth["X-Goog-Api-Key"] ? "Google rejected the Maps key. Check the Places API (New) is enabled for it." : "Google Maps refused Radar's sign-in. Give the project's service account the Service Usage Consumer role.") : "Google Maps search isn't responding. Try again shortly.");
      }
      for (const p of b.places || []) if (!seen.has(p.id)) { seen.add(p.id); places.push(p); got++; }
      if (!b.nextPageToken || !(b.places || []).length) break;
      pageToken = b.nextPageToken;
      await new Promise((res) => setTimeout(res, 300));
    }
  }

  // flag companies already in this workspace
  const existing = await db().collection(`workspaces/${wid}/companies`).get();
  const byDomain = new Map(), byName = new Map();
  existing.forEach((d) => { const c = d.data(); if (c.website) byDomain.set(domainOf(c.website), d.id); byName.set(normName(c.name), d.id); });

  const results = places.slice(0, limit).filter((p) => p.businessStatus !== "CLOSED_PERMANENTLY").map((p) => {
    const website = p.websiteUri || "";
    const domain = domainOf(website);
    const name = p.displayName?.text || "";
    return {
      placeId: p.id, name, category: p.primaryTypeDisplayName?.text || "",
      address: p.formattedAddress || "",
      city: comp(p.addressComponents, "locality")?.longText || comp(p.addressComponents, "administrative_area_level_2")?.longText || "",
      state: comp(p.addressComponents, "administrative_area_level_1")?.longText || "",
      country: comp(p.addressComponents, "country")?.longText || "",
      countryCode: comp(p.addressComponents, "country")?.shortText || "",
      phone: p.internationalPhoneNumber || p.nationalPhoneNumber || "",
      website, domain, rating: p.rating || null, reviews: p.userRatingCount || 0, mapsUrl: p.googleMapsUri || "",
      existingCompanyId: (domain && byDomain.get(domain)) || byName.get(normName(name)) || null,
      investigated: false,
    };
  }).map((x) => ({ ...x, regionTier: profile.tiers.length ? regionTierOf(x, profile) : null }));

  const ref = db().collection(`workspaces/${wid}/radarSearches`).doc();
  await ref.set({ query: label, location, tier, limit, results, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
  return { searchId: ref.id, query: label, location, tier, results, quota: { searches: quota } };
});

// ---------- 2. Investigate (website) ----------
async function fetchText(url, maxBytes = 400_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,*/*;q=0.5" }, redirect: "follow", signal: ctl.signal });
    if (!r.ok) return null;
    const type = r.headers.get("content-type") || "";
    if (!/text\/html|text\/plain|xml/.test(type)) return null;
    const reader = r.body.getReader(); const chunks = []; let size = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; chunks.push(value); if (size > maxBytes) { ctl.abort(); break; } }
    return { html: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8"), url: r.url || url };
  } catch { return null; } finally { clearTimeout(t); }
}

async function robotsAllows(origin, paths) {
  const r = await fetchText(origin + "/robots.txt", 100_000);
  if (!r) return () => true;
  const rules = []; let applies = false;
  for (const line of r.html.split(/\r?\n/)) {
    const [k, ...rest] = line.split(":"); const v = rest.join(":").trim(); const key = k.trim().toLowerCase();
    if (key === "user-agent") applies = v === "*" || /chalanasradar/i.test(v);
    else if (applies && key === "disallow" && v) rules.push(v);
  }
  return (path) => !rules.some((rule) => path.startsWith(rule));
}

const GENERIC = /^(info|contact|contactus|hello|hi|sales|enquiry|enquiries|inquiry|admin|office|support|help|mail|team|marketing|hr|careers|jobs|accounts|billing|service|customercare|care|feedback|bd|business)$/i;
const JUNK_EMAIL = /(example\.|sentry|wixpress|\.png|\.jpg|\.jpeg|\.gif|\.webp|\.svg|@2x|domain\.com|yourdomain|email\.com$)/i;

function stripHtml(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#64;|&commat;/g, "@").replace(/&[a-z]+;/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
function digits(s) { return String(s).replace(/[^\d+]/g, "").replace(/(?!^)\+/g, ""); }
function toE164(raw, cc) {
  let d = digits(raw);
  if (d.startsWith("+")) return d;
  if (d.startsWith("00")) return "+" + d.slice(2);
  const dial = { IN: "91", AE: "971", US: "1", GB: "44", SA: "966", QA: "974", OM: "968", KW: "965", BH: "973", SG: "65", AU: "61", CA: "1" }[cc];
  if (!dial) return d.length >= 8 ? d : "";
  d = d.replace(/^0+/, "");
  if (d.startsWith(dial) && d.length > 10) return "+" + d;
  return "+" + dial + d;
}
function isMobile(e164) {
  return /^\+91[6-9]\d{9}$/.test(e164) || /^\+9715\d{8}$/.test(e164) || /^\+9665\d{8}$/.test(e164) || /^\+447\d{9}$/.test(e164) || /^\+65[89]\d{7}$/.test(e164);
}

async function crawl(company) {
  const out = { pages: [], emails: new Set(), phones: new Set(), whatsapp: new Set(), jsonld: [], text: "" };
  if (!company.website) return out;
  let base;
  try { base = new URL(company.website); } catch { return out; }
  const allowed = await robotsAllows(base.origin);
  const home = allowed(base.pathname || "/") ? await fetchText(base.href) : null;
  if (!home) return out;
  const queue = [home];
  const links = [...home.html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => { try { return new URL(m[1], home.url); } catch { return null; } })
    .filter((u) => u && u.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "") && /contact|about|team|leadership|management|founder|people|our-story|who-we-are|company|directors/i.test(u.pathname));
  const seen = new Set([home.url]);
  for (const u of links) {
    if (queue.length >= 5) break;
    const href = u.origin + u.pathname;
    if (seen.has(href) || !allowed(u.pathname)) continue;
    seen.add(href);
    const page = await fetchText(href);
    if (page) queue.push(page);
  }

  for (const p of queue) {
    for (const m of p.html.matchAll(/mailto:([^"'?>\s]+)/gi)) out.emails.add(decodeURIComponent(m[1]).toLowerCase());
    for (const m of p.html.matchAll(/tel:([^"'>]+)/gi)) out.phones.add(decodeURIComponent(m[1]));
    for (const m of p.html.matchAll(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp:\/\/send\?phone=)(\+?\d{8,15})/gi)) out.whatsapp.add("+" + m[1].replace(/^\+/, ""));
    for (const m of p.html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) out.jsonld.push(m[1].trim().slice(0, 3000));
    const text = stripHtml(p.html);
    for (const m of text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) out.emails.add(m[0].toLowerCase());
    for (const m of text.matchAll(/(?:\+|00)?\d[\d\s().-]{8,16}\d/g)) if (digits(m[0]).replace("+", "").length >= 9) out.phones.add(m[0].trim());
    out.pages.push(p.url);
    out.text += `\n\n=== ${p.url} ===\n` + text.slice(0, 6000);
  }
  out.text = out.text.slice(0, 16000);
  return out;
}

async function domainAcceptsMail(domain) {
  try {
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`);
    const b = await r.json();
    return Array.isArray(b.Answer) && b.Answer.length > 0;
  } catch { return null; }
}

// Work out a likely address for a named person from the company's own email format.
function guessEmail(name, domain, knownEmails) {
  const parts = String(name).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").replace(/\b(mr|mrs|ms|dr|er|ca|shri|smt)\b/g, "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length || !domain) return null;
  const [first, last = ""] = [parts[0], parts[parts.length - 1] === parts[0] ? "" : parts[parts.length - 1]];
  const personal = knownEmails.filter((e) => e.endsWith("@" + domain) && !GENERIC.test(e.split("@")[0]));
  // If the company's own staff addresses use first.last, follow that; otherwise use first name only.
  const dotted = personal.some((e) => /^[a-z]+\.[a-z]+$/.test(e.split("@")[0]));
  const local = dotted && last ? `${first}.${last}` : first;
  return { email: `${local}@${domain}`, pattern: personal.length ? (dotted ? "follows the company's first.last format" : "follows the company's first-name format") : "most common format" };
}

const SYSTEM = `You are a B2B research analyst inside a CRM. You receive one company's Google Maps listing and text from its own public website.
Rules:
- Use only the provided text. Never invent people, emails or phone numbers. Only list a person if the text names them with a role.
- Decision makers: owner, founder, co-founder, CEO, managing director, director, partner, president, proprietor, chairman. When the seller's targeting profile names the decision-makers it wants, list those first.
- Revenue and headcount are estimates from public signals (offices, team size, clients, years in business, reviews). Say "low" confidence when signals are thin.
- Reply with JSON only, no prose, matching the schema exactly.`;

function profileText(p, regionTier) {
  const m = (v) => `US$${(v / 1e6).toLocaleString("en-US")} million`;
  const lines = [
    p.decisionMakers && `- Decision-makers the seller wants to reach: ${p.decisionMakers}.`,
    p.exception && `- Exception: ${p.exception}.`,
    p.minRevenue && `- Minimum company size: annual revenue of at least ${m(p.minRevenue)} (about ₹${Math.round(p.minRevenue * 83 / 1e9) * 100} crore). Smaller companies are a poor fit unless they fall under the exception.`,
    p.enterpriseMin && `- Revenue tiers: Enterprise from ${m(p.enterpriseMin)} a year${p.midMin ? `; Mid-market from ${m(p.midMin)}` : ""}; smaller companies only suit short-term work.`,
    p.tiers.length && `- Region priority: ${regionTier ? `this company is in tier ${regionTier} of ${p.tiers.length} (1 is the top priority)` : "this company is outside the seller's priority regions"}.`,
    p.qualifiers && `- The seller treats a lead as qualified when: ${p.qualifiers}`,
    p.english && "- The seller only works in English: judge from the website whether the company does business in English.",
  ].filter(Boolean);
  return lines.length ? `\nSeller's targeting profile:\n${lines.join("\n")}\n` : "";
}

function analysisPrompt(c, crawlOut, target, profile, regionTier) {
  return `Target: companies with annual revenue ${target}. Seller's offer: ${c.offer || "not specified"}.
${profile ? profileText(profile, regionTier) : ""}
Listing:
${JSON.stringify({ name: c.name, category: c.category, address: c.address, phone: c.phone, website: c.website, rating: c.rating, reviews: c.reviews })}

Contacts found on the website:
emails: ${JSON.stringify([...crawlOut.emails].slice(0, 30))}
phones: ${JSON.stringify([...crawlOut.phones].slice(0, 30))}
whatsapp links: ${JSON.stringify([...crawlOut.whatsapp])}
structured data: ${crawlOut.jsonld.join("\n").slice(0, 4000)}

Website text:
${crawlOut.text || "(website could not be read)"}

Return JSON:
{"summary": "one sentence on what the company does",
 "decisionMakers": [{"name": "", "title": "", "email": "exact email from the list above or empty", "phone": "exact phone from the list above or empty", "evidence": "short quote"}],
 "employeesEstimate": {"min": 0, "max": 0} or null,
 "revenueEstimateUSD": {"min": 0, "max": 0, "confidence": "low|medium|high", "basis": "short reason"} or null,
 "inTargetRange": true|false|null,
 "englishBusiness": true|false|null,
 "matchedServices": ["which of the seller's services this company most likely needs, up to 3"],
 "qualification": "one sentence on how well it meets the seller's qualified-lead criteria, or empty",
 "fitScore": 0-100 (weigh: a reachable decision-maker of the kind the seller wants, revenue tier, region priority, need for the seller's services, and doing business in English if the seller requires it),
 "fitReason": "one sentence",
 "outreachAngle": "one or two sentences tailored to the seller's offer"}`;
}

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function investigateOne(request, c, offer, target, profile) {
  const crawlOut = await crawl(c);
  const emails = [...crawlOut.emails].filter((e) => !JUNK_EMAIL.test(e) && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
  const phoneSet = new Map();
  [c.phone, ...crawlOut.phones].filter(Boolean).forEach((p) => { const e = toE164(p, c.countryCode); if (e && e.replace("+", "").length >= 9) phoneSet.set(e, p); });
  const whatsapp = new Set([...crawlOut.whatsapp].map((p) => toE164(p, c.countryCode)));

  let ai = null, aiError = "";
  if (!crawlOut.pages.length) {
    // nothing to analyse: don't spend the customer's Claude tokens
    return {
      investigated: true, investigatedAt: new Date().toISOString(), pagesRead: 0, websiteReadable: false, mailDomainOk: null,
      companyEmails: [], personalEmails: [], decisionMakers: [],
      phones: [...phoneSet.keys()].slice(0, 4).map((e) => ({ number: e, mobile: isMobile(e), whatsapp: isMobile(e) ? "likely" : "" })),
      summary: "", employees: null, revenue: null, inTargetRange: null, fitScore: null, fitReason: "", outreachAngle: "",
      aiError: c.website ? "The website couldn't be read (it may block automated visits), so there was nothing to analyse." : "This company has no website listed on Google Maps.",
    };
  }
  try {
    const r = await runClaude(request, { system: SYSTEM, prompt: analysisPrompt({ ...c, offer }, { ...crawlOut, emails: new Set(emails) }, target, profile, c.regionTier ?? null), maxTokens: 1500 });
    ai = parseJson(r.text);
    if (!ai) aiError = "Claude's answer couldn't be read.";
  } catch (e) {
    aiError = e.message || "Claude analysis failed.";
    if (e.code === "failed-precondition" && /Connect your Claude API key/.test(e.message)) throw e; // no key: stop the whole batch
  }

  // Keep only contacts that really appear on the website (no invented data).
  const emailOk = (e) => e && emails.includes(String(e).toLowerCase());
  const mailDomainOk = c.domain ? await domainAcceptsMail(c.domain) : null;
  const decisionMakers = (ai?.decisionMakers || []).filter((p) => p?.name).slice(0, 6).map((p) => {
    let email = emailOk(p.email) ? p.email.toLowerCase() : "", emailSource = email ? "published" : "";
    if (!email && c.domain && mailDomainOk) {
      const g = guessEmail(p.name, c.domain, emails);
      if (g) { email = g.email; emailSource = `pattern-based (${g.pattern}), not verified`; }
    }
    const phoneE = p.phone ? toE164(p.phone, c.countryCode) : "";
    const phone = phoneE && phoneSet.has(phoneE) ? phoneE : "";
    return { name: String(p.name).slice(0, 80), title: String(p.title || "").slice(0, 80), email, emailSource, phone,
      mobile: Boolean(phone && isMobile(phone)), whatsapp: phone ? (whatsapp.has(phone) ? "published" : isMobile(phone) ? "likely" : "") : "",
      evidence: String(p.evidence || "").slice(0, 160) };
  });

  const phones = [...phoneSet.keys()].slice(0, 8).map((e) => ({ number: e, mobile: isMobile(e), whatsapp: whatsapp.has(e) ? "published" : isMobile(e) ? "likely" : "" }));
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const rev = ai?.revenueEstimateUSD && num(ai.revenueEstimateUSD.min) !== null ? {
    min: num(ai.revenueEstimateUSD.min), max: num(ai.revenueEstimateUSD.max), confidence: ["low", "medium", "high"].includes(ai.revenueEstimateUSD.confidence) ? ai.revenueEstimateUSD.confidence : "low",
    basis: String(ai.revenueEstimateUSD.basis || "").slice(0, 200) } : null;

  return {
    investigated: true, investigatedAt: new Date().toISOString(), pagesRead: crawlOut.pages.length,
    websiteReadable: crawlOut.pages.length > 0, mailDomainOk,
    companyEmails: emails.filter((e) => GENERIC.test(e.split("@")[0]) || !c.domain || !e.endsWith("@" + c.domain)).slice(0, 6),
    personalEmails: emails.filter((e) => c.domain && e.endsWith("@" + c.domain) && !GENERIC.test(e.split("@")[0])).slice(0, 10),
    phones, decisionMakers,
    summary: String(ai?.summary || "").slice(0, 300),
    employees: ai?.employeesEstimate && num(ai.employeesEstimate.min) !== null ? { min: num(ai.employeesEstimate.min), max: num(ai.employeesEstimate.max) } : null,
    revenue: rev, inTargetRange: typeof ai?.inTargetRange === "boolean" ? ai.inTargetRange : null,
    revenueTier: profile ? revenueTierOf(rev, profile) : "",
    englishBusiness: typeof ai?.englishBusiness === "boolean" ? ai.englishBusiness : null,
    matchedServices: (Array.isArray(ai?.matchedServices) ? ai.matchedServices : []).slice(0, 3).map((x) => String(x).slice(0, 80)),
    qualification: String(ai?.qualification || "").slice(0, 300),
    fitScore: Math.max(0, Math.min(100, Math.round(num(ai?.fitScore) ?? 0))) || null,
    fitReason: String(ai?.fitReason || "").slice(0, 300), outreachAngle: String(ai?.outreachAngle || "").slice(0, 500),
    aiError,
  };
}

// data: { searchId, placeIds: [..up to 5], offer?, revenueMin?, revenueMax? }
exports.radarInvestigate = onCall({ region: REGION, secrets: [ENC_SECRET], timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const { wid } = await workspaceFor(request);
  const searchId = String(request.data?.searchId || "");
  const ids = (Array.isArray(request.data?.placeIds) ? request.data.placeIds : []).slice(0, 5).map(String);
  if (!searchId || !ids.length) throw new HttpsError("invalid-argument", "Choose companies to investigate.");
  const ref = db().doc(`workspaces/${wid}/radarSearches/${searchId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "That search no longer exists. Run it again.");
  const results = snap.data().results || [];
  const targets = results.filter((r) => ids.includes(r.placeId));
  if (!targets.length) throw new HttpsError("invalid-argument", "Those companies aren't in this search.");
  // check Claude is available before using up any of today's investigations
  if (!isTeam(request)) {
    const ai = await db().doc(`workspaces/${wid}/private/ai`).get();
    if (!ai.exists || !ai.data().encryptedKey) throw new HttpsError("failed-precondition", "Connect your Claude API key in Settings to use AI features.");
  }
  await useQuota(wid, "investigations", targets.length);

  const profile = await loadProfile(wid);
  if (profile.tiers.length) targets.forEach((t) => { if (t.regionTier === undefined) t.regionTier = regionTierOf(t, profile); });
  const offer = String(request.data?.offer || profile.offer || "").slice(0, 800);
  const min = Number(request.data?.revenueMin) || 5_000_000, max = Number(request.data?.revenueMax) || 50_000_000;
  const target = `US$${(min / 1e6).toLocaleString("en-US")}–${(max / 1e6).toLocaleString("en-US")} million`;

  const done = {};
  for (let i = 0; i < targets.length; i += 3) {
    await Promise.all(targets.slice(i, i + 3).map(async (c) => {
      try { done[c.placeId] = await investigateOne(request, c, offer, target, profile); }
      catch (e) {
        if (e instanceof HttpsError) throw e;
        logger.warn("Investigation failed", { placeId: c.placeId, message: e.message });
        done[c.placeId] = { investigated: true, investigatedAt: new Date().toISOString(), aiError: "This company couldn't be investigated. Try again later." };
      }
    }));
  }

  const fresh = (await ref.get()).data().results || results;
  const merged = fresh.map((r) => (done[r.placeId] ? { ...r, ...done[r.placeId] } : r));
  await ref.update({ results: merged, updatedAt: FieldValue.serverTimestamp() });
  return { results: merged.filter((r) => done[r.placeId]), quota: await quotaStatus(wid) };
});

// Saved searches list + today's quota.
exports.radarHistory = onCall({ region: REGION, secrets: [ENC_SECRET] }, async (request) => {
  const { wid } = await workspaceFor(request);
  const snap = await db().collection(`workspaces/${wid}/radarSearches`).orderBy("createdAt", "desc").limit(12).get();
  return {
    searches: snap.docs.map((d) => {
      const s = d.data();
      return { id: d.id, query: s.query, location: s.location, count: (s.results || []).length,
        investigated: (s.results || []).filter((r) => r.investigated).length, createdAt: s.createdAt?.toDate().toISOString() || null };
    }),
    quota: await quotaStatus(wid),
    enabled: await placesAuth().then(() => true, () => false),
    team: isTeam(request),
  };
});

exports.radarLoad = onCall({ region: REGION }, async (request) => {
  const { wid } = await workspaceFor(request);
  const snap = await db().doc(`workspaces/${wid}/radarSearches/${String(request.data?.searchId || "x")}`).get();
  if (!snap.exists) throw new HttpsError("not-found", "That search no longer exists.");
  const s = snap.data();
  return { searchId: snap.id, query: s.query, location: s.location, results: s.results || [] };
});
