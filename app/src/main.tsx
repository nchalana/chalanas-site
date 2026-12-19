import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import "./index.css";
import { SessionProvider, useSession } from "./auth/session";
import AppShell from "./components/AppShell";
import Home from "./pages/Home";
import Companies from "./pages/Companies";
import Directory from "./pages/Directory";
import Reports from "./pages/Reports";
import Profile from "./pages/Profile";

const Login = lazy(() => import("./pages/Login"));
const Radar = lazy(() => import("./pages/Radar"));
const Scheduler = lazy(() => import("./pages/Scheduler"));
const Settings = lazy(() => import("./pages/Settings"));
const Campaigns = lazy(() => import("./pages/Campaigns"));
const Newsletter = lazy(() => import("./pages/Newsletter"));

function RootRedirect() {
  const { status } = useSession();
  if (status === "loading") return null;
  return <Navigate to={status === "signed-out" ? "/login" : "/app"} replace />;
}

const page = (el: React.ReactNode) => <Suspense fallback={<p className="text-slate">Loading…</p>}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: "/", element: <RootRedirect /> },
  { path: "/login", element: <Suspense fallback={null}><Login /></Suspense> },
  {
    path: "/app",
    element: <AppShell />,
    children: [
      { index: true, element: <Home /> },
      { path: "companies", element: <Companies type="all" /> },
      { path: "companies/clients", element: <Companies type="client" /> },
      { path: "companies/prospects", element: <Companies type="prospect" /> },
      { path: "directory", element: <Directory /> },
      { path: "reports", element: <Reports /> },
      { path: "profile", element: <Profile /> },
      { path: "radar", element: page(<Radar />) },
      { path: "scheduler", element: page(<Scheduler />) },
      { path: "settings", element: page(<Settings />) },
      { path: "campaigns", element: page(<Campaigns />) },
      { path: "newsletter", element: page(<Newsletter />) },
      { path: "*", element: <Navigate to="/app" replace /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <RouterProvider router={router} />
        <Toaster position="bottom-center" toastOptions={{ className: "!rounded-[18px] !border-0 !bg-ink !text-white !shadow-[var(--shadow-ink)] !font-sans" }} />
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
