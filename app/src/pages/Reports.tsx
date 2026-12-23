import Kpis from "@/features/kpi/Kpis";
import { Link } from "react-router";
import { useCrm } from "@/lib/crm";
import { fmtNum, tally } from "@/lib/format";
import { PageHeader, Panel } from "@/ui";
import { StatTiles } from "./Home";

function Bars({ pairs, empty }: { pairs: [string, number][]; empty: string }) {
  if (!pairs.length) return <p className="text-slate">{empty}</p>;
  const max = pairs[0][1];
  return (
    <ul>
      {pairs.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[140px_1fr_44px] items-center gap-3 py-1.5 text-sm">
          <span className="truncate" title={k}>{k}</span>
          <span className="h-3.5 overflow-hidden rounded-lg pressed"><i className="ink-clay block h-full rounded-lg" style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="text-right text-slate">{fmtNum(v)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Reports() {
  const { companies, contacts } = useCrm();
  const clients = companies.filter((c) => c.type === "client").length;
  const cc = contacts.filter((c) => c.status === "client").length;
  const withContacts = new Set(contacts.map((c) => c.companyId).filter(Boolean));
  const tidy = [
    ["Contacts without a company", contacts.filter((c) => !c.companyId).length, "/app/directory"],
    ["Contacts without an email", contacts.filter((c) => !c.email).length, "/app/directory"],
    ["Companies with no contacts", companies.filter((c) => !withContacts.has(c.id)).length, "/app/companies"],
  ] as const;
  return (
    <>
      <PageHeader title="Reports" sub="A snapshot of your workspace, updated live." />
      <Kpis />
      <StatTiles tiles={[
        { n: fmtNum(clients), label: "client companies" }, { n: fmtNum(companies.length - clients), label: "prospect companies" },
        { n: fmtNum(cc), label: "client contacts" }, { n: fmtNum(contacts.length - cc), label: "prospect contacts" },
      ]} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Contacts by country"><Bars pairs={tally(contacts, "country")} empty="Add a country to your contacts to see this." /></Panel>
        <Panel title="Contacts by city"><Bars pairs={tally(contacts, "city")} empty="Add a city to your contacts to see this." /></Panel>
        <Panel title="Companies by industry"><Bars pairs={tally(companies, "industry")} empty="Add an industry to your companies to see this." /></Panel>
        <Panel title="Data to tidy up">
          <ul>{tidy.map(([label, n, to]) => (
            <li key={label} className="flex justify-between border-b border-line/70 py-2.5 last:border-0"><span>{label}</span><Link to={to} className="font-semibold">{fmtNum(n)}</Link></li>
          ))}</ul>
        </Panel>
      </div>
    </>
  );
}
