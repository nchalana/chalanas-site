import { useState } from "react";
import { useSearchParams } from "react-router";
import { useCrm } from "@/lib/crm";
import { fmtNum, loc, matches } from "@/lib/format";
import type { Contact, Status } from "@/lib/types";
import { useSession } from "@/auth/session";
import { useRecordDrawers } from "@/features/records";
import ImportDrawer from "@/features/directory/ImportDrawer";
import DataTable, { Toolbar, toolInput } from "@/components/DataTable";
import { Button, Empty, PageHeader, Tag } from "@/ui";

export default function Directory() {
  const { isAdmin } = useSession();
  const { contacts, companies, loaded } = useCrm();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [st, setSt] = useState<"" | Status>("");
  const [co, setCo] = useState(params.get("company") ?? "");
  const [cn, setCn] = useState("");
  const [importing, setImporting] = useState(false);
  const { drawers, openContact } = useRecordDrawers();

  const countries = [...new Set(contacts.map((c) => c.country).filter(Boolean) as string[])].sort();
  const rows = contacts.filter((c) => (!st || c.status === st) && (!co || c.companyId === co) && (!cn || c.country === cn)
    && matches(c, q, ["name", "email", "companyName", "title", "city", "state", "country", "phone", "mobile"]));
  const addButtons = isAdmin && <><Button onClick={() => setImporting(true)}>Import CSV</Button><Button variant="primary" onClick={() => openContact(null)}>Add contact</Button></>;

  return (
    <>
      <PageHeader title="Directory" sub={`Everyone you deal with, across all your clients and prospects.${isAdmin ? "" : " You have view-only access."}`} actions={addButtons} />
      <Toolbar meta={`${fmtNum(rows.length)} ${rows.length === 1 ? "contact" : "contacts"}`}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, company, title or city" aria-label="Search contacts" className={`${toolInput} min-w-0 flex-[1_1_100%] sm:flex-1 sm:max-w-[320px]`} />
        <select value={st} onChange={(e) => setSt(e.target.value as "" | Status)} aria-label="Filter by status" className={`${toolInput} min-w-0 flex-1 sm:flex-none`}><option value="">All statuses</option><option value="client">Clients</option><option value="prospect">Prospects</option></select>
        <select value={co} onChange={(e) => setCo(e.target.value)} aria-label="Filter by company" className={`${toolInput} min-w-0 flex-1 sm:flex-none`}><option value="">All companies</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={cn} onChange={(e) => setCn(e.target.value)} aria-label="Filter by country" className={`${toolInput} min-w-0 flex-1 sm:flex-none`}><option value="">All countries</option>{countries.map((x) => <option key={x}>{x}</option>)}</select>
      </Toolbar>
      <DataTable<Contact>
        rows={loaded.contacts ? rows : []}
        onOpen={(c) => openContact(c.id)}
        empty={!loaded.contacts ? <Empty title="Loading…" /> : contacts.length ? <Empty title="No matches">Try a different search or clear the filters.</Empty>
          : <Empty title="Your directory is empty" action={addButtons}>Add the people you work with, or import them from a spreadsheet.</Empty>}
        columns={[
          { key: "name", label: "Name", render: (c) => <span className="font-semibold">{c.name}</span> },
          { key: "title", label: "Title", render: (c) => c.title },
          { key: "company", label: "Company", render: (c) => c.companyName },
          { key: "email", label: "Email", render: (c) => c.email },
          { key: "phone", label: "Phone", render: (c) => c.phone },
          { key: "mobile", label: "Mobile", render: (c) => c.mobile },
          { key: "loc", label: "Location", render: (c) => loc(c) },
          { key: "status", label: "Status", render: (c) => <Tag status={c.status} /> },
        ]}
      />
      {drawers}
      <ImportDrawer open={importing} onClose={() => setImporting(false)} />
    </>
  );
}
