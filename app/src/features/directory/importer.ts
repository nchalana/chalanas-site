// CSV → contacts (+ new companies). Pure planning step first, then one batched write.
import Papa from "papaparse";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { col, ref, useCrm } from "@/lib/crm";
import type { Company, Contact, Status } from "@/lib/types";

const FIELDS: Record<string, string[]> = {
  name: ["name", "fullname", "contactname", "contact"],
  firstName: ["firstname", "first", "givenname", "fname"],
  lastName: ["lastname", "last", "surname", "familyname", "lname"],
  email: ["email", "emailaddress", "e-mail", "mail", "workemail"],
  phone: ["phone", "phonenumber", "telephone", "tel", "officephone", "landline", "workphone"],
  mobile: ["mobile", "mobilenumber", "mobilephone", "cell", "cellphone", "whatsapp"],
  company: ["company", "companyname", "organisation", "organization", "account", "accountname", "business"],
  title: ["title", "jobtitle", "designation", "position", "role"],
  city: ["city", "town"],
  state: ["state", "province", "region", "county"],
  country: ["country", "nation"],
  location: ["location", "address"],
  status: ["status", "type", "stage", "relationship", "leadstatus"],
  industry: ["industry", "sector", "vertical", "category"],
  website: ["website", "web", "url", "site", "domain", "companywebsite", "websiteurl"],
};
export const FIELD_LABELS: Record<string, string> = {
  name: "Name", firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", mobile: "Mobile",
  company: "Company", title: "Title", city: "City", state: "State", country: "Country", location: "Location", status: "Status", industry: "Industry", website: "Website",
};
const norm = (h: string) => String(h ?? "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[\s_\-.()]/g, "");

export interface Row { name: string; email: string; title: string; phone: string; mobile: string; company: string; city: string; state: string; country: string; industry: string; website: string; status: Status | "" }
export interface Parsed { rows: Row[]; found: string[]; hasStatus: boolean; companyOnly: boolean; error: string }

export function readStatus(v: string): Status | "" {
  const t = String(v ?? "").trim().toLowerCase();
  if (!t) return "";
  if (/^(client|customer|active|won|account)/.test(t)) return "client";
  if (/^(prospect|lead|opportunity|new|cold|warm|hot|target)/.test(t)) return "prospect";
  return "";
}

/** `mode: "companies"` reads a plain Name column as the company name. */
export function parseFile(text: string, mode: "contacts" | "companies" = "contacts"): Parsed {
  const table = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t"] }).data;
  if (table.length < 2) return { rows: [], found: [], hasStatus: false, companyOnly: false, error: "The file needs a header row and at least one row of data." };
  const head = table[0].map(norm);
  const idx: Record<string, number> = {};
  for (const [k, keys] of Object.entries(FIELDS)) idx[k] = head.findIndex((h) => keys.includes(h));
  if (mode === "companies" && idx.company < 0 && idx.name > -1) { idx.company = idx.name; idx.name = -1; }
  const companyOnly = idx.name < 0 && idx.firstName < 0 && idx.email < 0;
  if (companyOnly && idx.company < 0) {
    return { rows: [], found: [], hasStatus: false, companyOnly: false, error: "Couldn't find a Company, Name or Email column. Check the first row has column headings." };
  }
  const get = (r: string[], k: string) => (idx[k] > -1 ? String(r[idx[k]] ?? "").trim() : "");
  const rows = table.slice(1).map((r): Row => {
    let name = get(r, "name") || [get(r, "firstName"), get(r, "lastName")].filter(Boolean).join(" ");
    const email = get(r, "email").toLowerCase();
    if (!name && email) name = email.split("@")[0].replace(/[._]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
    let city = get(r, "city"), state = get(r, "state"), country = get(r, "country");
    if (!city && !state && !country && get(r, "location")) {
      const parts = get(r, "location").split(",").map((x) => x.trim()).filter(Boolean);
      if (parts.length >= 3) [city, state, country] = [parts[0], parts[1], parts[parts.length - 1]];
      else if (parts.length === 2) [city, country] = parts;
      else city = parts[0] ?? "";
    }
    return { name, email, title: get(r, "title"), phone: get(r, "phone"), mobile: get(r, "mobile"), company: get(r, "company"), city, state, country, industry: get(r, "industry"), website: get(r, "website"), status: readStatus(get(r, "status")) };
  }).filter((r) => r.name || r.email || r.company);
  return { rows, found: Object.keys(idx).filter((k) => idx[k] > -1), hasStatus: idx.status > -1, companyOnly, error: rows.length ? "" : "No rows with a name, email or company found in the file." };
}

interface PlannedContact extends Omit<Row, "status"> { companyKey: string; existingId: string | null; status: Status; given: boolean }
export interface Plan {
  contacts: PlannedContact[];
  newCompanies: Map<string, { name: string; type: Status; city: string; state: string; country: string; industry: string; website: string; phone: string }>;
  upgrades: Map<string, Status>;
  byName: Map<string, Company>;
  counts: { contacts: number; added: number; updated: number; invalidEmail: number; newClients: number; newProspects: number; upgraded: number };
}

/** Works out what an import will do, without writing anything. `forceAs` overrides the file's Status column. */
export function planImport(input: Row[], forceAs: Status | "" = ""): Plan {
  const { companies, contacts: existing } = useCrm.getState();
  const rows = input.map((r) => ({ ...r, status: forceAs || r.status }));
  const byName = new Map(companies.map((c) => [c.name.trim().toLowerCase(), c]));
  const byEmail = new Map(existing.filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c]));
  const nameKey = (n: string, co?: string) => `${n.trim().toLowerCase()}|${(co ?? "").trim().toLowerCase()}`;
  const byNameCo = new Map(existing.map((c) => [nameKey(c.name, c.companyName), c]));
  const newCompanies: Plan["newCompanies"] = new Map();
  const upgrades: Plan["upgrades"] = new Map();
  const out: PlannedContact[] = [];
  let updated = 0, invalidEmail = 0;
  const seen = new Set<string>();

  for (const r of rows) {
    if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) { invalidEmail++; r.email = ""; }
    if (r.email) { if (seen.has(r.email)) continue; seen.add(r.email); }
    const companyKey = r.company.toLowerCase();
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
    const ex = (r.email && byEmail.get(r.email)) || (!r.email ? byNameCo.get(nameKey(r.name, r.company)) : undefined);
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
    contacts: out, newCompanies, upgrades, byName,
    counts: { contacts: out.length, added: out.length - updated, updated, invalidEmail, newClients: nc.filter((c) => c.type === "client").length, newProspects: nc.filter((c) => c.type !== "client").length, upgraded: upgrades.size },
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
    ops.push((b) => b.set(r, { name: c.name, type: c.type, industry: c.industry, website: c.website, email: "", phone: c.phone, city: c.city, state: c.state, country: c.country, notes: "", source: "csv-import", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid }));
  }
  for (const [id, type] of plan.upgrades) {
    ops.push((b) => b.update(ref("companies", id), { type, updatedAt: serverTimestamp() }));
    existing.filter((x) => x.companyId === id && x.status === "prospect" && !plan.contacts.some((p) => p.existingId === x.id))
      .forEach((x) => ops.push((b) => b.update(ref("contacts", x.id), { status: type })));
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
