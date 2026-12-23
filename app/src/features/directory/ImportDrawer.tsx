import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { Status } from "@/lib/types";
import { fmtNum } from "@/lib/format";
import { Button, Drawer, Field, Msg, Seg, Select, Tag } from "@/ui";
import { downloadTemplate, FIELD_LABELS, parseFile, planImport, runImport, type Parsed } from "./importer";

type As = "file" | Status;

export default function ImportDrawer({ open, onClose, defaultAs, mode = "contacts" }: { open: boolean; onClose: () => void; defaultAs?: "client" | "prospect"; mode?: "contacts" | "companies" }) {
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fileName, setFileName] = useState("");
  const [text, setText] = useState("");
  const [as, setAs] = useState<As>("file");
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const plan = useMemo(() => (parsed && !parsed.error ? planImport(parsed.rows, as === "file" ? "" : as) : null), [parsed, as]);
  const close = () => { setParsed(null); setFileName(""); setText(""); setMsg({ text: "" }); setAs("file"); onClose(); };

  const load = (file?: File) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") { setMsg({ text: "Choose a .csv file. In Excel, use File → Save As → CSV." }); return; }
    file.text().then((text) => {
      const p = parseFile(text, mode);
      setParsed(p); setFileName(file.name); setText(text);
      setAs(defaultAs ?? (p.hasStatus ? "file" : "prospect"));
      setMsg({ text: p.error });
    });
  };
  const pickCompany = (col: number) => { const p = parseFile(text, mode, col); setParsed(p); setMsg({ text: p.error }); };

  const go = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      await runImport(plan, (d, t) => setMsg({ text: `Importing… ${Math.round((d / t) * 100)}%`, ok: true }));
      const c = plan.counts;
      const nCo = c.newClients + c.newProspects;
      toast(c.contacts ? `Imported ${fmtNum(c.contacts)} contacts${nCo ? `, ${fmtNum(nCo)} new companies` : ""}` : `Imported ${fmtNum(nCo)} ${nCo === 1 ? "company" : "companies"}`);
      close();
    } catch (e) {
      console.error(e);
      setMsg({ text: "The import stopped part-way. Rows already saved are kept; check the Directory, then import the file again to finish." });
    }
    setBusy(false);
  };

  const c = plan?.counts;
  const nCompanies = c ? c.newClients + c.newProspects : 0;
  const goLabel = !plan ? "Import" : plan.contacts.length ? `Import ${fmtNum(plan.contacts.length)} ${plan.contacts.length === 1 ? "contact" : "contacts"}` : nCompanies ? `Import ${fmtNum(nCompanies)} ${nCompanies === 1 ? "company" : "companies"}` : "Nothing new to import";
  return (
    <Drawer open={open} onClose={close} title={mode === "companies" ? "Import companies" : "Import contacts"} wide
      footer={<><span className="flex-1" /><Button onClick={close}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!plan || !(plan.contacts.length || nCompanies || c?.upgraded || plan.bouncedIds.length || plan.companyMerges.length)} onClick={go}>{goLabel}</Button></>}>
      <p className="mb-4 text-slate">Upload a CSV exported from Excel, Google Sheets or another CRM. It can be a list of companies, a list of contacts, or both: companies that don't exist yet are created as clients or prospects, and contacts are linked to them.</p>
      <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); load(e.dataTransfer.files[0]); }}
        className={`relative block cursor-pointer rounded-[22px] px-5 py-8 text-center pressed ${over ? "ring-3 ring-ink-soft/30" : ""}`}>
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => load(e.target.files?.[0])} />
        <strong className="block">{fileName || "Choose a CSV file"}</strong><span className="text-sm text-slate">{fileName ? "Choose another file" : "or drag it here"}</span>
      </label>
      <p className="mt-3.5 text-[13.5px] text-slate">Columns it reads: Company, Industry, Website, Name, Title, Email, Phone, Mobile, City, State, Country, Status (Client or Prospect).{" "}
        <Button variant="ghost" className="!h-auto !p-0 !text-sm" onClick={downloadTemplate}>Download a template</Button></p>

      {parsed && !parsed.companyOnly && parsed.headers.length > 0 && (
        <Field label="Company column" htmlFor="imp_company" className="mt-5"
          hint={parsed.companyCol < 0 ? "No company column was recognised. Pick the column with company names so contacts are linked to their companies." : "Contacts are linked to the company in this column. Change it if it's the wrong one."}>
          <Select id="imp_company" value={parsed.companyCol} onChange={(e) => pickCompany(Number(e.target.value))}>
            <option value={-1}>No company column</option>
            {parsed.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
          </Select>
        </Field>
      )}

      <Field label="Add everyone in this file as" className="mt-5" hint={parsed && !parsed.hasStatus ? "This file has no Status column, so choose Clients or Prospects." : "Rows without a status are added as prospects."}>
        <SegWithDisabled value={as} onChange={setAs} fileDisabled={Boolean(parsed && !parsed.hasStatus)} />
      </Field>

      {plan && c && (
        <>
          <ul className="mt-5 grid grid-cols-2 gap-3">
            {(parsed?.companyOnly ? [[c.newClients, "new clients"], [c.newProspects, "new prospects"]] : [[c.added, "new contacts"], [c.updated, "existing contacts updated"], [c.newClients, "new clients"], [c.newProspects, "new prospects"]]).map(([n, l]) => (
              <li key={l as string} className="rounded-[18px] px-4 py-3.5 clay-sm"><strong className="wdth-80 block text-2xl leading-tight font-bold">{fmtNum(n as number)}</strong><span className="text-[13px] text-slate">{l}</span></li>
            ))}
          </ul>
          <p className="mt-3.5 text-[13.5px] text-slate">{parsed?.companyOnly ? "Companies already in your list are skipped, so nothing is duplicated." : <>Existing contacts are matched by email (or by name and company) and updated rather than duplicated. Imports can turn prospects into clients but never the reverse.</>}</p>
          {c.upgraded > 0 && <p className="mt-2 text-[13.5px] text-slate">{fmtNum(c.upgraded)} existing {c.upgraded === 1 ? "prospect becomes a client" : "prospects become clients"}.</p>}
          {c.bounced > 0 && <p className="mt-2 text-[13.5px] text-slate">{fmtNum(c.bounced)} {c.bounced === 1 ? "contact has an email that bounced and is" : "contacts have emails that bounced and are"} left out{plan.bouncedIds.length ? `, and ${fmtNum(plan.bouncedIds.length)} already in your directory ${plan.bouncedIds.length === 1 ? "is" : "are"} removed` : ""}.</p>}
          {c.companiesMerged > 0 && <p className="mt-2 text-[13.5px] text-slate">{fmtNum(c.companiesMerged)} duplicate {c.companiesMerged === 1 ? "company" : "companies"} from earlier imports will be merged, with their contacts moved to the remaining record.</p>}
          {c.merged > 0 && <p className="mt-2 text-[13.5px] text-slate">{fmtNum(c.merged)} {c.merged === 1 ? "contact that has" : "contacts that have"} only a name will be merged into the matching {c.merged === 1 ? "contact" : "contacts"} with an email, so {c.merged === 1 ? "it isn't" : "they aren't"} listed twice.</p>}
          {c.invalidEmail > 0 && <p className="mt-2 text-[13.5px] text-slate">{fmtNum(c.invalidEmail)} invalid email {c.invalidEmail === 1 ? "address was" : "addresses were"} left blank.</p>}
          <p className="mt-3 text-[13.5px] text-slate">Columns found: {parsed!.found.map((k) => <code key={k} className="mr-1 rounded-md bg-paper px-1.5 text-[12.5px]">{FIELD_LABELS[k]}</code>)}</p>
          <div className="mt-3.5 overflow-x-auto rounded-[16px] pressed">
            <table className="w-full text-[13px]">
              <thead><tr>{(plan.contacts.length ? ["Name", "Company", "Email", "Location", "Status"] : ["Company", "Industry", "Website", "Location", "Status"]).map((h) => <th key={h} className="border-b border-line px-2.5 py-2 text-left font-semibold whitespace-nowrap text-slate">{h}</th>)}</tr></thead>
              <tbody>{(plan.contacts.length
                ? plan.contacts.map((r) => [r.name, r.company, r.email, r.city, r.state, r.country, r.status] as const)
                : [...plan.newCompanies.values()].map((r) => [r.name, r.industry, r.website, r.city, r.state, r.country, r.type] as const)
              ).slice(0, 5).map(([a, b, e, city, state, country, status], i) => (
                <tr key={i}><td className="px-2.5 py-2 whitespace-nowrap">{a}</td><td className="px-2.5 py-2 whitespace-nowrap">{b}</td><td className="px-2.5 py-2 whitespace-nowrap">{e}</td>
                  <td className="px-2.5 py-2 whitespace-nowrap">{[city, state, country].filter(Boolean).join(", ")}</td><td className="px-2.5 py-2"><Tag status={status} /></td></tr>
              ))}</tbody>
            </table>
          </div>
          {(plan.contacts.length || nCompanies) > 5 && <p className="mt-2 text-[13.5px] text-slate">Showing 5 of {fmtNum(plan.contacts.length || nCompanies)} rows.</p>}
        </>
      )}
      <div className="mt-3"><Msg text={msg.text} ok={msg.ok} /></div>
    </Drawer>
  );
}

function SegWithDisabled({ value, onChange, fileDisabled }: { value: As; onChange: (v: As) => void; fileDisabled: boolean }) {
  // "Use Status column" can't be chosen when the file has no Status column
  const options: [As, string][] = fileDisabled ? [["client", "Clients"], ["prospect", "Prospects"]] : [["file", "Use Status column"], ["client", "Clients"], ["prospect", "Prospects"]];
  return <Seg label="Add everyone in this file as" value={value} onChange={onChange} options={options} />;
}
