import { useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { signOut } from "firebase/auth";
import {
  BarChart3, Building2, CalendarDays, Home, Megaphone, Menu, Radar, Search, Settings, Users,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { listenWorkspace, useCrm } from "@/lib/crm";
import { cx, initials, matches } from "@/lib/format";
import { useSession } from "@/auth/session";

const NAV = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/companies", label: "Companies", icon: Building2, end: true, count: "companies" as const,
    sub: [{ to: "/app/companies/clients", label: "Clients", count: "clients" as const }, { to: "/app/companies/prospects", label: "Prospects", count: "prospects" as const }] },
  { to: "/app/radar", label: "Radar", icon: Radar },
  { to: "/app/directory", label: "Directory", icon: Users, count: "contacts" as const },
  { to: "/app/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/app/reports", label: "Reports", icon: BarChart3 },
  { to: "/app/scheduler", label: "Scheduler", icon: CalendarDays },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

function Count({ n }: { n: number }) {
  if (!n) return null;
  return <span className="ml-auto min-w-6 rounded-[12px] bg-white/12 px-2 text-center text-xs text-white shadow-[inset_1px_1px_2px_#ffffff33,inset_-1px_-2px_3px_#00000033]">{n}</span>;
}

export default function AppShell() {
  const { status, user, profile, wid, workspace } = useSession();
  const companies = useCrm((s) => s.companies);
  const contacts = useCrm((s) => s.contacts);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const nav = useNavigate();

  useEffect(() => (wid ? listenWorkspace(wid) : undefined), [wid]);
  useEffect(() => { setSideOpen(false); setMenuOpen(false); }, [loc.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menuOpen]);
  // Links from the old app (…/dashboard.html#/profile?x=1) land here as /app#/profile?x=1
  useEffect(() => {
    if (loc.hash.startsWith("#/")) nav(`/app/${loc.hash.slice(2)}`, { replace: true });
  }, [loc.hash, nav]);

  if (status === "loading") return <div className="grid min-h-screen place-items-center text-slate">Loading your workspace…</div>;
  if (status === "signed-out") return <Navigate to="/login" replace />;
  if (status === "error") return <div className="grid min-h-screen place-items-center text-slate">Your workspace couldn't load. Refresh the page to try again.</div>;

  const clients = companies.filter((c) => c.type === "client").length;
  const counts = { companies: companies.length, clients, prospects: companies.length - clients, contacts: contacts.length };
  const name = profile?.displayName || user?.displayName || "";

  const onSearch = (q: string) => {
    const hit = contacts.some((c) => matches(c, q, ["name", "email", "companyName", "title"]));
    nav(`${hit || !q ? "/app/directory" : "/app/companies"}?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="grid min-h-screen md:grid-cols-[264px_1fr]">
      {sideOpen && <div className="fixed inset-0 z-40 bg-black/20 md:hidden" onClick={() => setSideOpen(false)} />}
      <nav aria-label="Main" className={cx(
        "ink-clay fixed top-0 bottom-0 left-0 z-45 flex w-[270px] flex-col overflow-y-auto rounded-r-[28px] px-3.5 py-5 transition-transform md:sticky md:top-3.5 md:m-3.5 md:mr-0 md:h-[calc(100vh-28px)] md:w-auto md:translate-x-0 md:rounded-[30px]",
        sideOpen ? "translate-x-0" : "-translate-x-[calc(100%+40px)] md:translate-x-0")}>
        <NavLink to="/app" className="wdth-80 block px-2.5 pb-6 text-2xl font-bold tracking-tight text-white after:mt-1 after:block after:h-[3px] after:w-[26px] after:rounded after:bg-marigold">Chalanas</NavLink>
        <ul className="space-y-px">
          {NAV.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.end}
                className={({ isActive }) => cx("flex items-center gap-3 rounded-[16px] px-3 py-2.5 font-medium text-white/80 hover:bg-white/8 hover:text-white",
                  isActive && "bg-gradient-to-br from-white/22 to-white/8 text-white shadow-[inset_2px_2px_3px_#ffffff40,inset_-2px_-3px_6px_#00000038,4px_5px_10px_rgb(8_12_40/0.25)]")}>
                <item.icon size={18} strokeWidth={1.8} aria-hidden />
                {item.label}
                {item.count && <Count n={counts[item.count]} />}
              </NavLink>
              {item.sub && (
                <ul className="mb-1 pl-7">
                  {item.sub.map((s) => (
                    <li key={s.to}>
                      <NavLink to={s.to} className={({ isActive }) => cx("flex items-center rounded-[14px] px-3 py-1.5 text-sm text-white/80 hover:text-white", isActive && "bg-white/12 text-white")}>
                        {s.label}<Count n={counts[s.count]} />
                      </NavLink>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-auto px-2.5 pt-4 text-xs text-white/45">{workspace?.name}</div>
      </nav>

      <div className="min-w-0">
        <div className="sticky top-0 z-20 flex h-[76px] items-center gap-3.5 bg-paper/90 px-4 backdrop-blur md:px-7">
          <button type="button" className="grid size-10 place-items-center rounded-[14px] clay-sm md:hidden" aria-label="Open menu" aria-expanded={sideOpen} onClick={() => setSideOpen(true)}><Menu size={20} /></button>
          <form role="search" className="relative max-w-[420px] flex-1" onSubmit={(e) => { e.preventDefault(); onSearch(String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
            <Search size={18} className="pointer-events-none absolute top-3.5 left-3.5 text-slate" aria-hidden />
            <input name="q" type="search" aria-label="Search companies and contacts" placeholder="Search companies and contacts" className="h-[46px] w-full rounded-[18px] border-0 pressed pr-3 pl-10" />
          </form>
          <div className="relative ml-auto" ref={menuRef}>
            <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} className="flex h-[50px] items-center gap-2.5 rounded-[26px] py-0 pr-3.5 pl-1.5 clay-sm">
              <span className="ink-clay grid size-9 place-items-center overflow-hidden rounded-full text-sm font-semibold">
                {user?.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : initials(name, user?.email)}
              </span>
              <span className="max-w-[180px] truncate font-semibold max-md:hidden">{name || user?.email}</span>
            </button>
            {menuOpen && (
              <div role="menu" className="absolute top-14 right-0 z-30 w-[260px] p-2 clay">
                <div className="mb-1.5 border-b border-line px-3 pt-2.5 pb-3"><strong className="block">{name || "Your account"}</strong><span className="text-[13px] break-all text-slate">{user?.email}</span></div>
                <NavLink role="menuitem" to="/app/profile" className="block rounded-[14px] px-3 py-2.5 hover:pressed">My profile</NavLink>
                <NavLink role="menuitem" to="/app/settings" className="block rounded-[14px] px-3 py-2.5 hover:pressed">Settings</NavLink>
                <button role="menuitem" type="button" onClick={() => signOut(auth)} className="block w-full rounded-[14px] px-3 py-2.5 text-left hover:pressed">Sign out</button>
              </div>
            )}
          </div>
        </div>
        <main className="max-w-[1280px] px-4 pt-6 pb-20 md:px-7 md:pt-8"><Outlet /></main>
      </div>
    </div>
  );
}
