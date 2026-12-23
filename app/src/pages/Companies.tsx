import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useCrm } from "@/lib/crm";
import { fmtNum, loc, matches } from "@/lib/format";
import type { Company, Status } from "@/lib/types";
import { useSession } from "@/auth/session";
import { useRecordDrawers } from "@/features/records";
import ImportDrawer from "@/features/directory/ImportDrawer";
import DataTable, { Toolbar, toolInput } from "@/components/DataTable";
import { Button, Empty, PageHeader, Tag } from "@/ui";

export default function Companies({ type }: { type: "all" | Status }) {
  const { isAdmin } = useSession();
  const { companies, contacts, loaded } = useCrm();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [typeFilter, setTypeFilter] = useState<"" | Status>("");
  const { drawers, openCompany } = useRecordDrawers();
  const [importing, setImporting] = useState(false);

  const label = type === "client" ? "Clients" : type === "prospect" ? "Prospects" : "Companies";
  const addLabel = type === "client" ? "Add client" : type === "prospect" ? "Add prospect" : "Add company";
  const preset: Status = type === "all" ? "prospect" : type;
  const t = type === "all" ? typeFilter : type;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    contacts.forEach((c) => c.companyId && m.set(c.companyId, (m.get(c.companyId) ?? 0) + 1));
    return m;
  }, [contacts]);
  const rows = companies.filter((c) => (!t || c.type === t) && matches(c, q, ["name", "industry", "city", "state", "country", "website"]));

  return (
    <>
      <PageHeader title={label}
        sub={type === "client" ? "Companies you're working with." : type === "prospect" ? "Companies you're pursuing." : "Every client and prospect in your workspace."}
        actions={isAdmin && <><Button onClick={() => setImporting(true)}>Import CSV</Button><Button variant="primary" onClick={() => openCompany(null, preset)}>{addLabel}</Button></>} />
      <Toolbar meta={`${fmtNum(rows.length)} ${rows.length === 1 ? "company" : "companies"}`}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, industry or location" aria-label="Search companies" className={`${toolInput} min-w-0 flex-1 sm:max-w-[320px]`} />
        {type === "all" && (
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as "" | Status)} aria-label="Filter by type" className={toolInput}>
            <option value="">Clients and prospects</option><option value="client">Clients</option><option value="prospect">Prospects</option>
          </select>
        )}
      </Toolbar>
      <DataTable<Company>
        rows={loaded.companies ? rows : []}
        onOpen={(c) => openCompany(c.id)}
        empty={!loaded.companies ? <Empty title="Loading…" /> : q || typeFilter ? <Empty title="No matches">Try a different search.</Empty>
          : <Empty title={`No ${label.toLowerCase()} yet`} action={isAdmin && <div className="flex flex-wrap justify-center gap-3"><Button onClick={() => setImporting(true)}>Import CSV</Button><Button variant="primary" onClick={() => openCompany(null, preset)}>{addLabel}</Button></div>}>Add your first one, or import a CSV of companies and contacts.</Empty>}
        columns={[
          { key: "name", label: "Name", render: (c) => <span className="font-semibold">{c.name}</span> },
          ...(type === "all" ? [{ key: "type", label: "Type", render: (c: Company) => <Tag status={c.type} /> }] : []),
          { key: "industry", label: "Industry", render: (c) => c.industry },
          { key: "loc", label: "Location", render: (c) => loc(c) },
          { key: "contacts", label: "Contacts", render: (c) => counts.get(c.id) || <span className="text-slate">0</span> },
          { key: "phone", label: "Phone", render: (c) => c.phone },
          { key: "web", label: "Website", render: (c) => <span className="text-slate">{(c.website ?? "").replace(/^https?:\/\//, "")}</span> },
        ]}
      />
      {drawers}
      <ImportDrawer open={importing} onClose={() => setImporting(false)} defaultAs={type === "all" ? undefined : type} mode="companies" />
    </>
  );
}
