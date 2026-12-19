import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useForm } from "react-hook-form";
import { doc, updateDoc } from "firebase/firestore";
import { sendEmailVerification, updateProfile } from "firebase/auth";
import { db } from "@/lib/firebase";
import { initials } from "@/lib/format";
import { useSession } from "@/auth/session";
import { CAL, CAL_ERRORS, CalendarConnections, type Provider } from "@/features/scheduler/calendar";
import { Banner, Button, Field, Input, Msg, PageHeader, Panel, StatusLine } from "@/ui";

interface Form { displayName: string; title: string; company: string; phone: string }

export default function Profile() {
  const { user, profile, setProfile } = useSession();
  const [params, setParams] = useSearchParams();
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [verifySent, setVerifySent] = useState(false);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<Form>({
    values: { displayName: profile?.displayName ?? "", title: profile?.title ?? "", company: profile?.company ?? "", phone: profile?.phone ?? "" },
  });

  // Back from Google / Microsoft: show the result once, then tidy the address bar.
  useEffect(() => {
    const ok = params.get("calendar_connected") as Provider | null, err = params.get("calendar_error");
    if (!ok && !err) return;
    setBanner(ok ? { ok: true, text: `${CAL[ok]?.name ?? "Calendar"} connected. Your meetings now show in Scheduler.` } : { ok: false, text: CAL_ERRORS[err!] ?? CAL_ERRORS.exchange });
    setParams({}, { replace: true });
  }, [params, setParams]);

  if (!user || !profile) return null;
  const providers = user.providerData.map((p) => (p.providerId === "google.com" ? "Google" : p.providerId === "password" ? "email and password" : p.providerId)).join(" and ") || "unknown";

  const save = async (f: Form) => {
    const data = { displayName: f.displayName.trim(), title: f.title.trim(), company: f.company.trim(), phone: f.phone.trim() };
    try {
      await updateDoc(doc(db, "users", user.uid), { ...data });
      if (data.displayName !== (user.displayName ?? "")) await updateProfile(user, { displayName: data.displayName });
      setProfile({ ...profile, ...data });
      setMsg({ text: "Profile saved.", ok: true });
    } catch { setMsg({ text: "Couldn't save. Try again." }); }
  };
  const verify = async () => {
    try {
      await sendEmailVerification(user, { url: `${location.origin}/app/profile` });
      setVerifySent(true);
      setMsg({ text: `We sent a link to ${user.email}. Open it, then sign out and sign back in.`, ok: true });
    } catch (e) {
      setMsg({ text: (e as { code?: string }).code === "auth/too-many-requests" ? "A link was sent recently. Check your inbox and spam folder." : "Couldn't send the email. Try again." });
    }
  };

  return (
    <>
      <PageHeader title="My profile" sub="Your details and the calendar you work from." />
      {banner && <Banner tone={banner.ok ? "ok" : "warn"}>{banner.text}</Banner>}
      <Panel className="mb-6 max-w-[760px]">
        <div className="mb-5 flex items-center gap-4">
          <span className="ink-clay grid size-14 place-items-center overflow-hidden rounded-full text-xl font-semibold">
            {user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : initials(profile.displayName, user.email)}
          </span>
          <div><strong className="text-[17px]">{profile.displayName || "Add your name"}</strong><div className="text-slate">{user.email}</div></div>
        </div>
        <form onSubmit={handleSubmit(save)} noValidate>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Full name" htmlFor="pf_name" className="sm:col-span-2"><Input id="pf_name" autoComplete="name" {...register("displayName")} /></Field>
            <Field label="Job title" htmlFor="pf_title"><Input id="pf_title" placeholder="e.g. Marketing Director" {...register("title")} /></Field>
            <Field label="Your company" htmlFor="pf_co"><Input id="pf_co" {...register("company")} /></Field>
            <Field label="Phone" htmlFor="pf_phone"><Input id="pf_phone" type="tel" autoComplete="tel" {...register("phone")} /></Field>
            <Field label="Email" htmlFor="pf_email" hint="This is the email you sign in with."><Input id="pf_email" value={user.email ?? ""} readOnly /></Field>
          </div>
          <div className="mt-4">
            <StatusLine on={user.emailVerified} action={!user.emailVerified && <Button size="sm" type="button" disabled={verifySent} onClick={verify}>{verifySent ? "Email sent" : "Verify my email"}</Button>}>
              Signed in with {providers} · Email {user.emailVerified ? "verified" : <b>not verified</b>}
            </StatusLine>
          </div>
          <div className="flex flex-wrap items-center gap-3"><Button type="submit" variant="primary" busy={isSubmitting}>Save profile</Button><Msg text={msg.text} ok={msg.ok} /></div>
        </form>
      </Panel>
      <Panel title="Calendars" sub="Connect your calendar to see your meetings in Scheduler and send invites to contacts from the CRM. Only you can see your calendar." className="max-w-[1000px]">
        <CalendarConnections />
      </Panel>
    </>
  );
}
