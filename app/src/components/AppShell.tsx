import { useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { signOut } from "firebase/auth";
import {
  BarChart3, Building2, CalendarDays, ChevronDown, ChevronLeft, Home, Megaphone, Menu, Radar, Search, Settings, Users,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { listenWorkspace, useCrm } from "@/lib/crm";
import { cx, initials, lsGet, lsSet, matches } from "@/lib/format";
import { useSession } from "@/auth/session";

type Count = "companies" | "clients" | "prospects" | "contacts";
interface NavItem { to: string; label: string; icon: typeof Home; end?: boolean; count?: Count; sub?: { to: string; label: string; count: Count }[] }
const MAIN: NavItem[] = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/companies", label: "Companies", icon: Building2, end: true, count: "companies",
    sub: [{ to: "/app/companies/clients", label: "Clients", count: "clients" }, { to: "/app/companies/prospects", label: "Prospects", count: "prospects" }] },
  { to: "/app/radar", label: "Radar", icon: Radar },
  { to: "/app/directory", label: "Directory", icon: Users, count: "contacts" },
];
const WORKSPACE: NavItem[] = [
  { to: "/app/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/app/reports", label: "Reports", icon: BarChart3 },
  { to: "/app/scheduler", label: "Scheduler", icon: CalendarDays },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

export default function AppShell() {
  const { status, user, profile, wid, workspace } = useSession();
  const companies = useCrm((s) => s.companies);
  const contacts = useCrm((s) => s.contacts);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [wide, setWide] = useState(lsGet("sideCollapsed") !== "1");
  const [coOpen, setCoOpen] = useState(lsGet("companiesOpen") !== "0");
  const searchRef = useRef<HTMLInputElement>(null);
  const toggleWide = () => setWide((w) => { lsSet("sideCollapsed", w ? "1" : "0"); return !w; });
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current?.focus(); } };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, []);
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
  const onCompanies = loc.pathname.startsWith("/app/companies");
  const subOpen = coOpen || onCompanies;
  const item = (it: NavItem) => (
    <li key={it.to}>
      <div className="flex items-center">
        <NavLink to={it.to} end={it.end} title={it.label} onClick={() => { if (!wide && it.sub) toggleWide(); }}
          className={({ isActive }) => cx("cg-item", isActive && "cg-active")}>
          <span className="cg-ic"><it.icon size={20} strokeWidth={1.9} aria-hidden /></span>
          <span className="cg-label">{it.label}</span>
          {it.count && !it.sub && counts[it.count] > 0 && <span className="cg-badge cg-label">{counts[it.count]}</span>}
          {it.sub && counts.companies > 0 && <span className="cg-badge cg-label">{counts.companies}</span>}
        </NavLink>
        {it.sub && (
          <button type="button" className="cg-chev cg-label ml-1 rounded-full p-2 hover:bg-white/12" aria-label={subOpen ? "Hide clients and prospects" : "Show clients and prospects"} aria-expanded={subOpen}
            onClick={() => setCoOpen((o) => { lsSet("companiesOpen", o ? "0" : "1"); return !o; })} disabled={onCompanies}>
            <ChevronDown size={18} className={cx("transition-transform", subOpen && "rotate-180")} aria-hidden />
          </button>
        )}
      </div>
      {it.sub && (
        <ul className={cx("cg-sub", subOpen && "cg-subopen")}>
          {it.sub.map((sb) => (
            <li key={sb.to}><NavLink to={sb.to} className={({ isActive }) => cx("cg-item", isActive && "cg-active")}>
              <span className="cg-label">{sb.label}</span>{counts[sb.count] > 0 && <span className="cg-badge">{counts[sb.count]}</span>}
            </NavLink></li>
          ))}
        </ul>
      )}
    </li>
  );

  const onSearch = (q: string) => {
    const hit = contacts.some((c) => matches(c, q, ["name", "email", "companyName", "title"]));
    nav(`${hit || !q ? "/app/directory" : "/app/companies"}?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="grid min-h-screen md:grid-cols-[auto_1fr]">
      <div className={cx("cg-backdrop max-md:hidden", !wide && "cg-narrow")} aria-hidden />
      {sideOpen && <div className="fixed inset-0 z-40 bg-black/20 md:hidden" onClick={() => setSideOpen(false)} />}
      <nav aria-label="Main" className={cx(
        "cg-bar fixed top-0 bottom-0 left-0 z-45 overflow-y-auto transition-transform md:sticky md:top-3.5 md:m-3.5 md:mr-0 md:h-[calc(100vh-28px)] md:translate-x-0 md:overflow-visible",
        wide && "cg-open", sideOpen ? "translate-x-0" : "-translate-x-[calc(100%+40px)] md:translate-x-0")}>
        <button type="button" className="cg-collapse max-md:hidden" onClick={toggleWide} aria-label={wide ? "Collapse sidebar" : "Expand sidebar"} aria-expanded={wide} title={wide ? "Collapse sidebar" : "Expand sidebar"}>
          <ChevronLeft size={17} strokeWidth={2.6} aria-hidden />
        </button>
        <NavLink to="/app" aria-label="Chalanas home" className="cg-head">
          <span className="cg-logo"><img src="/chalanas-mark-white.svg" alt="" width="30" height="30" /></span>
          <span className="cg-label"><img src="/chalanas-logo-white.svg" alt="" width="122" height="27" className="block h-[27px] w-auto" style={{ clipPath: "inset(0 0 0 26%)", marginLeft: "-32px" }} /><small>{workspace?.name}</small></span>
        </NavLink>
        <button type="button" className="cg-search" title="Search (Ctrl K)" onClick={() => searchRef.current?.focus()}>
          <Search size={19} aria-hidden /><span className="cg-label">Search</span><kbd className="cg-label">Ctrl K</kbd>
        </button>
        <div className="cg-scroll">
        <div className="cg-divider" />
        <div className="cg-section">MAIN</div>
        <ul className="space-y-0.5">{MAIN.map(item)}</ul>
        <div className="cg-divider" />
        <div className="cg-section">WORKSPACE</div>
        <ul className="space-y-0.5">{WORKSPACE.map(item)}</ul>
        </div>
        <NavLink to="/app/profile" className="cg-foot" title="My profile">
          <span className="cg-avatar">{user?.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : initials(name, user?.email)}</span>
          <span className="cg-label min-w-0"><b className="truncate">{name || "Your profile"}</b><small className="truncate">{user?.email}</small></span>
        </NavLink>
      </nav>

      <div className="min-w-0">
        <div className="sticky top-0 z-20 flex h-[76px] items-center gap-3.5 bg-paper/90 px-4 backdrop-blur md:px-7">
          <button type="button" className="grid size-10 place-items-center rounded-[14px] clay-sm md:hidden" aria-label="Open menu" aria-expanded={sideOpen} onClick={() => setSideOpen(true)}><Menu size={20} /></button>
          <form role="search" className="relative max-w-[420px] flex-1" onSubmit={(e) => { e.preventDefault(); onSearch(String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
            <Search size={18} className="pointer-events-none absolute top-3.5 left-3.5 text-slate" aria-hidden />
            <input ref={searchRef} name="q" type="search" aria-label="Search companies and contacts" placeholder="Search companies and contacts" className="h-[46px] w-full rounded-[18px] border-0 pressed pr-3 pl-10" />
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
