import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { callFn, errorMessage } from "@/lib/firebase";
import { Button } from "@/ui";

export type Provider = "google" | "microsoft";
export type CalStatus = Record<Provider, { available: boolean; connected: boolean; email: string }>;

export const CAL: Record<Provider, { name: string; meet: string; short: string; dot: string; logo: React.ReactNode }> = {
  google: {
    name: "Google Calendar", meet: "Add a Google Meet link", short: "Google", dot: "bg-[#1A73E8]",
    logo: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden><rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" stroke="#1A73E8" strokeWidth="1.6" /><path d="M3 9h18" stroke="#1A73E8" strokeWidth="1.6" /><rect x="7" y="2" width="2" height="4" rx="1" fill="#1A73E8" /><rect x="15" y="2" width="2" height="4" rx="1" fill="#1A73E8" /><text x="12" y="18.5" fontSize="8" fontWeight="700" textAnchor="middle" fill="#1A73E8" fontFamily="Arial">31</text></svg>
    ),
  },
  microsoft: {
    name: "Microsoft 365 Calendar", meet: "Add a Microsoft Teams link", short: "Outlook", dot: "bg-[#0F6CBD]",
    logo: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden><rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" /><rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" /><rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" /><rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" /></svg>
    ),
  },
};

export const CAL_ERRORS: Record<string, string> = {
  denied: "You cancelled the connection. Nothing was changed.",
  expired: "That connection link expired. Try connecting again.",
  no_offline: "The calendar didn't grant ongoing access. Try connecting again and approve all permissions.",
  exchange: "The calendar connection couldn't be completed. Try again.",
  provider: "The calendar provider returned an error. Try again.",
};

export function useCalendarStatus() {
  return useQuery({ queryKey: ["calendarStatus"], queryFn: () => callFn<CalStatus>("calendarStatus") });
}
export const anyConnected = (s?: CalStatus) => Boolean(s && (s.google.connected || s.microsoft.connected));

/** Connect / disconnect cards (used in My profile). */
export function CalendarConnections() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useCalendarStatus();
  const connect = useMutation({
    mutationFn: (provider: Provider) => callFn<{ url: string }>("calendarConnectStart", { provider }),
    onSuccess: (d) => { location.href = d.url; },
    onError: (e) => toast(errorMessage(e, "Couldn't start the connection.")),
  });
  const disconnect = useMutation({
    mutationFn: (provider: Provider) => callFn("calendarDisconnect", { provider }),
    onSuccess: (_d, p) => { toast(`${CAL[p].name} disconnected`); qc.invalidateQueries({ queryKey: ["calendarStatus"] }); qc.invalidateQueries({ queryKey: ["calendarEvents"] }); },
    onError: (e) => toast(errorMessage(e, "Couldn't disconnect.")),
  });

  if (isError) return <p className="text-sm text-danger">Calendars couldn't load. Refresh to try again.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:gap-5">
      {(["google", "microsoft"] as Provider[]).map((p) => {
        const st = data?.[p];
        return (
          <div key={p} className="flex items-center gap-4 rounded-[26px] px-5 py-4 clay">
            <span className="grid size-12 flex-none place-items-center rounded-[16px] pressed">{CAL[p].logo}</span>
            <div className="min-w-0 flex-1">
              <strong className="block">{CAL[p].name}</strong>
              <span className="block truncate text-[13.5px] text-slate">
                {isLoading ? "Checking…" : st?.connected ? <><i className="mr-1.5 inline-block size-2.5 rounded-full bg-ok align-[1px]" />Connected as {st.email || "your account"}</> : st?.available ? "Not connected" : "Not available yet"}
              </span>
            </div>
            {st?.connected ? (
              <Button busy={disconnect.isPending && disconnect.variables === p}
                onClick={() => confirm(`Disconnect ${CAL[p].name}? Its events will no longer show here. Events already in your calendar stay there.`) && disconnect.mutate(p)}>Disconnect</Button>
            ) : (
              <Button variant={st?.available ? "primary" : "default"} disabled={!st?.available} busy={connect.isPending && connect.variables === p} onClick={() => connect.mutate(p)}>Connect</Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
