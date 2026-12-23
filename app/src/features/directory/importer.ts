// CSV → contacts (+ new companies). Pure planning step first, then one batched write.
import Papa from "papaparse";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { col, ref, useCrm } from "@/lib/crm";
import type { Company, Contact, Status } from "@/lib/types";

const FIELDS: Record<string, string[]> = {
  name: ["name", "fullname", "contactname", "contact", "displayname"],
  firstName: ["firstname", "first", "givenname", "fname"],
  lastName: ["lastname", "last", "surname", "familyname", "lname"],
  email: ["email", "emailaddress", "e-mail", "mail", "workemail", "email1value", "email1", "emailaddress1", "primaryemail", "businessemail"],
  phone: ["phone", "phonenumber", "telephone", "tel", "officephone", "landline", "workphone", "phone1value", "phone1", "primaryphone", "businessphone", "directphone", "corporatephone"],
  mobile: ["mobile", "mobilenumber", "mobilephone", "cell", "cellphone", "whatsapp", "phone2value", "phone2", "mobilephonenumber", "cellphonenumber"],
  company: ["company", "companyname", "organisation", "organization", "account", "accountname", "business", "organizationname", "organisationname",
    "associatedcompanyprimary", "associatedcompany", "companynameforemails", "employer", "currentcompany", "firm", "organization1name"],
  title: ["title", "jobtitle", "designation", "position", "role", "organizationtitle", "organisationtitle", "organization1title"],
  city: ["city", "town", "address1city", "mailingcity", "businesscity", "companycity"],
  state: ["state", "province", "region", "county", "address1region", "stateregion", "stateprovince", "mailingstate", "businessstate", "companystate"],
  country: ["country", "nation", "address1country", "countryregion", "mailingcountry", "businesscountryregion", "companycountry"],
  location: ["location", "address", "address1formatted"],
  status: ["status", "type", "stage", "relationship", "leadstatus", "dealstage"],
  people: ["associatedcontact", "associatedcontacts", "contacts", "people"],
  owner: ["dealowner", "owner", "recordowner", "accountowner"],
  status2: ["lifecyclestage", "lifecycle"],
  bounce: ["emailhardbouncereason", "hardbouncereason", "bouncereason", "emailbouncereason", "bounced", "emailbounced", "hardbounce"],
  industry: ["industry", "sector", "vertical", "category"],
  website: ["website", "web", "url", "site", "domain", "companywebsite", "websiteurl", "website1value", "companydomainname"],
};
export const FIELD_LABELS: Record<string, string> = {
  name: "Name", firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", mobile: "Mobile",
  company: "Company", title: "Title", city: "City", state: "State", country: "Country", location: "Location", status: "Status", status2: "Lifecycle stage", people: "Associated contacts", owner: "Owner", bounce: "Bounce", industry: "Industry", website: "Website",
};
const norm = (h: string) => String(h ?? "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[\s_\-.()]/g, "");

export interface Row { name: string; email: string; title: string; phone: string; mobile: string; company: string; city: string; state: string; country: string; industry: string; website: string; bounced: boolean; status: Status | "" }
export interface Parsed { rows: Row[]; found: string[]; hasStatus: boolean; companyOnly: boolean; headers: string[]; companyCol: number; error: string }

const pickStatus = (a: Status | "", b: Status | ""): Status | "" => (a === "client" || b === "client" ? "client" : a || b);

/** Matching key for company names: "Accenture, Inc." and "accenture" are the same company. */
export function coKey(name: string): string {
  let k = String(name ?? "").toLowerCase().replace(/&/g, " and ").replace(/[.,'’"()]/g, " ").replace(/\s+/g, " ").trim(), prev = "";
  while (k !== prev) { prev = k; k = k.replace(/\s+(inc|llc|ltd|limited|pvt|private|corp|corporation|co|plc|gmbh|llp|pte)$/, "").trim(); }
  return k;
}

export function readStatus(v: string): Status | "" {
  const t = String(v ?? "").trim().toLowerCase();
  if (!t) return "";
  if (/^(client|customer|active|won|win|closed ?won|contract signed|signed|account)/.test(t)) return "client";
  if (/^(prospect|lead|opportunity|new|cold|warm|hot|target)/.test(t)) return "prospect";
  return "";
}

/** `mode: "companies"` reads a plain Name column as the company name. */
export function parseFile(text: string, mode: "contacts" | "companies" = "contacts", companyCol?: number): Parsed {
  const table = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t"] }).data;
  if (table.length < 2) return { rows: [], found: [], hasStatus: false, companyOnly: false, headers: [], companyCol: -1, error: "The file needs a header row and at least one row of data." };
  const head = table[0].map(norm);
  const idx: Record<string, number> = {};
  for (const [k, keys] of Object.entries(FIELDS)) {
    // exact heading first, then the first heading that is one of these plus a suffix ("Company Name (Primary)")
    idx[k] = head.findIndex((h) => keys.includes(h));
    if (idx[k] < 0 && k !== "status" && k !== "status2") idx[k] = head.findIndex((h, i) => !Object.values(idx).includes(i) && keys.some((x) => x.length > 4 && h.startsWith(x) && !/id|ids$/.test(h.slice(x.length))));
  }
  if (companyCol !== undefined) idx.company = companyCol;
  const headers = table[0].map((h) => String(h ?? "").replace(/^\uFEFF/, "").trim());
  if (mode === "companies" && idx.company < 0 && idx.name > -1) { idx.company = idx.name; idx.name = -1; }
  const companyOnly = idx.name < 0 && idx.firstName < 0 && idx.email < 0 && idx.people < 0;
  if (companyOnly && idx.company < 0) {
    return { rows: [], found: [], hasStatus: false, companyOnly: false, headers, companyCol: -1, error: "Couldn't find a Company, Name or Email column. Check the first row has column headings." };
  }
  const get = (r: string[], k: string) => (idx[k] > -1 ? String(r[idx[k]] ?? "").trim() : "");
  // exports put several values in one cell ("a@x.com ::: b@y.com"): keep the first
  const first = (v: string) => v.split(/\s*(?::::|;|,|\|)\s*/)[0].trim();
  // a company cell that is only a record number (e.g. HubSpot's 3.26155E+11) isn't a name
  const coName = (v: string) => (/^[\d.,\s]+(e\+?\d+)?$/i.test(v) ? "" : v);
  // your own team (the deal owners) is listed among a deal's contacts sometimes: they aren't contacts
  const owners = new Set(table.slice(1).map((r) => get(r, "owner").replace(/\s*\(.*$/, "").trim().toLowerCase()).filter(Boolean));
  const ownerDomains = new Set([...owners].filter((o) => o.includes("@")).map((o) => o.split("@")[1]));
  const isOwner = (n: string, e: string) => owners.has(n.toLowerCase()) || owners.has(e) || (!!e && ownerDomains.has(e.split("@")[1]));
  const rows = table.slice(1).flatMap((r): Row[] => {
    let name = get(r, "name") || [get(r, "firstName"), get(r, "lastName")].filter(Boolean).join(" ");
    const email = first(get(r, "email")).toLowerCase();
    if (!name && email) name = email.split("@")[0].replace(/[._]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
    let city = get(r, "city"), state = get(r, "state"), country = get(r, "country");
    if (!city && !state && !country && get(r, "location")) {
      const parts = get(r, "location").split(",").map((x) => x.trim()).filter(Boolean);
      if (parts.length >= 3) [city, state, country] = [parts[0], parts[1], parts[parts.length - 1]];
      else if (parts.length === 2) [city, country] = parts;
      else city = parts[0] ?? "";
    }
    const base: Row = { name, email, title: get(r, "title"), phone: first(get(r, "phone")), mobile: first(get(r, "mobile")), company: coName(get(r, "company")), city, state, country, industry: get(r, "industry"), website: get(r, "website"), bounced: !/^(|no|false|0|none|n)$/i.test(get(r, "bounce")), status: pickStatus(readStatus(get(r, "status")), readStatus(get(r, "status2"))) };
    // deal exports list several people in one cell: "Chris Dennis (chris@x.com);Luke Hansen (luke@y.com)"
    const people = get(r, "people").split(/\s*;\s*/).map((p) => p.trim()).filter(Boolean);
    if (!people.length) return [base];
    const list = people.map((p) => {
      const m = p.match(/^(.*?)\s*[(<]\s*([^()<>\s]+@[^()<>\s]+)\s*[)>]\s*$/);
      let pn = m ? m[1].trim() : p.includes("@") ? "" : p;
      const pe = (m ? m[2] : p.includes("@") ? p : "").toLowerCase();
      if (!pn && pe) pn = pe.split("@")[0].replace(/[._]+/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
      return { ...base, name: pn, email: pe, phone: "", mobile: "" };
    }).filter((x) => !isOwner(x.name, x.email));
    return list.length ? list : [{ ...base, name: "", email: "" }];
  }).filter((r) => r.name || r.email || r.company);
  return { rows, found: Object.keys(idx).filter((k) => idx[k] > -1), hasStatus: idx.status > -1 || idx.status2 > -1, companyOnly, headers, companyCol: idx.company, error: rows.length ? "" : "No rows with a name, email or company found in the file." };
}

interface PlannedContact extends Omit<Row, "status"> { companyKey: string; existingId: string | null; status: Status; given: boolean }
export interface Plan {
  contacts: PlannedContact[];
  newCompanies: Map<string, { name: string; type: Status; city: string; state: string; country: string; industry: string; website: string; phone: string }>;
  upgrades: Map<string, Status>;
  byName: Map<string, Company>;
  merges: string[];
  bouncedIds: string[];
  companyMerges: { from: string; to: string; toName: string }[];
  counts: { contacts: number; added: number; updated: number; invalidEmail: number; newClients: number; newProspects: number; upgraded: number; merged: number; bounced: number; companiesMerged: number };
}

/** Works out what an import will do, without writing anything. `forceAs` overrides the file's Status column. */
export function planImport(input: Row[], forceAs: Status | "" = ""): Plan {
  const { companies, contacts: existing } = useCrm.getState();
  const rows = input.map((r) => ({ ...r, status: forceAs || r.status }));
  // same company spelt slightly differently, or created twice by earlier imports: one record each
  const groups = new Map<string, Company[]>();
  for (const c of companies) { const k = coKey(c.name); if (k) groups.set(k, [...(groups.get(k) ?? []), c]); }
  const nContacts = new Map<string, number>();
  for (const c of existing) if (c.companyId) nContacts.set(c.companyId, (nContacts.get(c.companyId) ?? 0) + 1);
  const byName = new Map<string, Company>();
  const companyMerges: Plan["companyMerges"] = [];
  const upgrades: Plan["upgrades"] = new Map();
  for (const [k, list] of groups) {
    const mergeable = (c: Company) => c.source === "csv-import" && !c.notes;
    const keep = [...list].sort((a, b) => Number(mergeable(a)) - Number(mergeable(b)) || (nContacts.get(b.id) ?? 0) - (nContacts.get(a.id) ?? 0))[0];
    byName.set(k, keep);
    for (const c of list) if (c.id !== keep.id && mergeable(c)) {
      companyMerges.push({ from: c.id, to: keep.id, toName: keep.name });
      if (c.type === "client" && keep.type !== "client") upgrades.set(keep.id, "client");
    }
  }
  const byEmail = new Map(existing.filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c]));
  const nameKey = (n: string, co?: string) => `${n.trim().toLowerCase()}|${(co ?? "").trim().toLowerCase()}`;
  const byNameCo = new Map(existing.map((c) => [nameKey(c.name, c.companyName), c]));
  // bare records (a name and nothing else, e.g. from an earlier import that missed the email column):
  // fill them in from this file, or merge them into the matching record that has the email
  const bare = new Map<string, Contact>();
  for (const c of existing) if (!c.email && !c.companyId && !c.phone && !c.mobile && c.name) bare.set(c.name.trim().toLowerCase(), c);
  const merges: string[] = [];
  const bouncedIds: string[] = [];
  let bounced = 0;
  const used = new Set<string>();
  const newCompanies: Plan["newCompanies"] = new Map();
  const out: PlannedContact[] = [];
  let updated = 0, invalidEmail = 0;
  const seen = new Set<string>();

  for (const r of rows) {
    if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) { invalidEmail++; r.email = ""; }
    if (r.email) { if (seen.has(r.email)) continue; seen.add(r.email); }
    if (r.bounced) {
      // an email that bounced is no use: leave it out, and remove anyone already saved with it
      bounced++;
      const ex = r.email && byEmail.get(r.email);
      if (ex) bouncedIds.push(ex.id);
      const b = bare.get(r.name.trim().toLowerCase());
      if (b) { bouncedIds.push(b.id); bare.delete(r.name.trim().toLowerCase()); }
      continue;
    }
    const companyKey = coKey(r.company);
    if (r.company) {
      const ex = byName.get(companyKey);
      if (ex) { if (r.status === "client" && ex.type !== "client") upgrades.set(ex.id, "client"); }
      else {
        const nc = newCompanies.get(companyKey) ?? { name: r.company, type: "prospect" as Status, city: r.city, state: r.state, country: r.country, industry: "", website: "", phone: "" };
        if (r.status === "client") nc.type = "client";
        nc.industry ||= r.industry; nc.website ||= r.website;
        if (!r.name && !r.email) nc.phone ||= r.phone || r.mobile;
        newCompanies.set(companyKey, nc);
      }
    }
    if (!r.name && !r.email) continue; // a company-only row
    const nk = r.name.trim().toLowerCase();
    const b = bare.get(nk);
    let ex = (r.email && byEmail.get(r.email)) || (!r.email ? byNameCo.get(nameKey(r.name, r.company)) : undefined);
    if (ex && b && b.id !== ex.id) { merges.push(b.id); bare.delete(nk); }
    else if (!ex && b) { ex = b; bare.delete(nk); }
    if (ex && used.has(ex.id)) ex = undefined;
    if (ex) used.add(ex.id);
    if (ex) updated++;
    out.push({ ...r, companyKey, existingId: ex?.id ?? null, status: (r.status || "prospect") as Status, given: Boolean(r.status) });
  }
  // contacts with no status follow their company
  for (const c of out) {
    if (!c.given && c.companyKey) {
      const ex = byName.get(c.companyKey);
      c.status = (ex && (upgrades.get(ex.id) ?? ex.type)) || newCompanies.get(c.companyKey)?.type || "prospect";
    }
  }
  const nc = [...newCompanies.values()];
  return {
    contacts: out, newCompanies, upgrades, byName, merges, bouncedIds, companyMerges,
    counts: { contacts: out.length, added: out.length - updated, updated, invalidEmail, newClients: nc.filter((c) => c.type === "client").length, newProspects: nc.filter((c) => c.type !== "client").length, upgraded: upgrades.size, merged: merges.length, bounced, companiesMerged: companyMerges.length },
  };
}

export async function runImport(plan: Plan, onProgress: (done: number, total: number) => void) {
  const { contacts: existing } = useCrm.getState();
  const uid = auth.currentUser?.uid ?? "";
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
  const ids = new Map<string, { id: string; name: string; city?: string; state?: string; country?: string }>();
  for (const [k, c] of plan.byName) ids.set(k, c);
  for (const [k, c] of plan.newCompanies) {
    const r = doc(col("companies"));
    ids.set(k, { id: r.id, ...c });
    ops.push((b) => b.set(r, { ...(c.type === "client" ? { wonAt: serverTimestamp() } : {}), name: c.name, type: c.type, industry: c.industry, website: c.website, email: "", phone: c.phone, city: c.city, state: c.state, country: c.country, notes: "", source: "csv-import", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid }));
  }
  for (const [id, type] of plan.upgrades) {
    ops.push((b) => b.update(ref("companies", id), { type, updatedAt: serverTimestamp(), ...(type === "client" ? { wonAt: serverTimestamp() } : {}) }));
    existing.filter((x) => x.companyId === id && x.status === "prospect" && !plan.contacts.some((p) => p.existingId === x.id))
      .forEach((x) => ops.push((b) => b.update(ref("contacts", x.id), { status: type })));
  }
  for (const id of [...plan.merges, ...plan.bouncedIds]) ops.push((b) => b.delete(ref("contacts", id)));
  const gone = new Set([...plan.merges, ...plan.bouncedIds, ...plan.contacts.map((c) => c.existingId)]);
  for (const m of plan.companyMerges) {
    existing.filter((x) => x.companyId === m.from && !gone.has(x.id)).forEach((x) => ops.push((b) => b.update(ref("contacts", x.id), { companyId: m.to, companyName: m.toName })));
    ops.push((b) => b.delete(ref("companies", m.from)));
  }
  for (const c of plan.contacts) {
    const co = c.companyKey ? ids.get(c.companyKey) : undefined;
    const data: Partial<Contact> = {
      name: c.name, title: c.title, email: c.email, phone: c.phone, mobile: c.mobile,
      city: c.city || co?.city || "", state: c.state || co?.state || "", country: c.country || co?.country || "",
      status: c.status, companyId: co?.id ?? "", companyName: co?.name ?? "",
    };
    if (c.existingId) {
      // fill in details but never blank out a field, and never demote a client
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== ""));
      if (existing.find((x) => x.id === c.existingId)?.status === "client" && patch.status === "prospect") delete patch.status;
      ops.push((b) => b.update(ref("contacts", c.existingId!), { ...patch, updatedAt: serverTimestamp() }));
    } else {
      const r = doc(col("contacts"));
      ops.push((b) => b.set(r, { ...data, source: "csv-import", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid }));
    }
  }
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach((op) => op(b));
    await b.commit();
    onProgress(Math.min(i + 400, ops.length), ops.length);
  }
}

export function downloadTemplate() {
  const csv = "Name,Title,Company,Email,Phone,Mobile,City,State,Country,Status\n" +
    "Priya Sharma,Head of Marketing,Organic OTC,priya@example.com,+91 124 400 1100,+91 98110 22334,Gurugram,Haryana,India,Client\n" +
    "Omar Haddad,General Manager,Desert Rose Hospitality,omar@example.ae,+971 4 555 0101,+971 55 123 4567,Dubai,Dubai,UAE,Prospect\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "chalanas-directory-template.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
