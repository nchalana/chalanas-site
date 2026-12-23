import { Link } from "react-router";
import { useCrm } from "@/lib/crm";
import { fmtNum, loc } from "@/lib/format";
import { useSession } from "@/auth/session";
import { useRecordDrawers } from "@/features/records";
import { Button, PageHeader, Panel } from "@/ui";

export function StatTiles({ tiles }: { tiles: { n: string; label: string; to?: string }[] }) {
  const bg = ["bg-mint", "bg-peach", "bg-lav", "bg-sky"];
  return (
    <div className="mb-7 grid grid-cols-2 gap-3.5 lg:grid-cols-4 lg:gap-5">
      {tiles.map((t, i) => {
        const body = <><strong className="wdth-80 block text-[28px] leading-none font-bold tracking-tight lg:text-[34px]">{t.n}</strong><span className="text-sm text-slate">{t.label}</span></>;
        const cls = `${bg[i % 4]} block rounded-[28px] px-6 py-5 shadow-[var(--shadow-clay)] transition hover:-translate-y-0.5`;
        return t.to ? <Link key={t.label} to={t.to} className={cls}>{body}</Link> : <div key={t.label} className={cls}>{body}</div>;
      })}
    </div>
  );
}

export default function Home() {
  const { profile, user, isAdmin } = useSession();
  const { companies, contacts } = useCrm();
  const { drawers, openCompany, openContact } = useRecordDrawers();
  const first = (profile?.displayName || user?.displayName || "").split(" ")[0];
  const clients = companies.filter((c) => c.type === "client").length;
  const recent = [...contacts].sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)).slice(0, 6);
  const prospects = companies.filter((c) => c.type !== "client").slice(0, 6);
  const empty = !companies.length && !contacts.length;

  return (
    <>
      <PageHeader title={first ? `Good to see you, ${first}` : "Welcome"}
        sub={empty ? "Start by adding the companies you work with, then the people in them." : "Here's where your pipeline stands."}
        actions={isAdmin && <><Button onClick={() => openCompany(null)}>Add company</Button><Button variant="primary" onClick={() => openContact(null)}>Add contact</Button></>} />
      <StatTiles tiles={[
        { n: fmtNum(clients), label: "clients", to: "/app/companies/clients" },
        { n: fmtNum(companies.length - clients), label: "prospects", to: "/app/companies/prospects" },
        { n: fmtNum(contacts.length), label: "contacts", to: "/app/directory" },
        { n: companies.length ? (clients && clients * 100 < companies.length ? "<1%" : `${Math.round((clients / companies.length) * 100)}%`) : "–", label: "of companies are clients", to: "/app/reports" },
      ]} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Recently added contacts">
          {recent.length ? (
            <ul>{recent.map((c) => (
              <li key={c.id} className="flex justify-between gap-3 border-b border-line/70 py-2.5 last:border-0">
                <button type="button" className="font-semibold hover:underline" onClick={() => openContact(c.id)}>{c.name}</button>
                <span className="truncate text-slate">{c.companyName}</span>
              </li>))}
            </ul>
          ) : <p className="text-slate">No contacts yet.</p>}
        </Panel>
        <Panel title="Prospects to follow up">
          {prospects.length ? (
            <ul>{prospects.map((c) => (
              <li key={c.id} className="flex justify-between gap-3 border-b border-line/70 py-2.5 last:border-0">
                <button type="button" className="font-semibold hover:underline" onClick={() => openCompany(c.id)}>{c.name}</button>
                <span className="truncate text-slate">{loc(c)}</span>
              </li>))}
            </ul>
          ) : <p className="text-slate">No prospects yet.</p>}
        </Panel>
      </div>
      {drawers}
    </>
  );
}
