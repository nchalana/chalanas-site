import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  createUserWithEmailAndPassword, getAdditionalUserInfo, GoogleAuthProvider, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, updateProfile,
} from "firebase/auth";
import { auth, callFn } from "@/lib/firebase";
import { useSession } from "@/auth/session";
import { Button, Checkbox, Field, Input, Msg } from "@/ui";
import Globe from "@/components/Globe";

type Mode = "signin" | "signup" | "reset";
const COPY: Record<Mode, { title: string; lede: string; submit: string; switchText: string; switchBtn: string; next: Mode }> = {
  signin: { title: "Welcome back", lede: "Sign in to continue to Chalanas.", submit: "Sign in", switchText: "New to Chalanas?", switchBtn: "Create an account", next: "signup" },
  signup: { title: "Create your account", lede: "It takes less than a minute.", submit: "Create account", switchText: "Already have an account?", switchBtn: "Sign in", next: "signin" },
  reset: { title: "Reset your password", lede: "Enter your email and we'll send you a link to choose a new password.", submit: "Send reset link", switchText: "Remembered it?", switchBtn: "Back to sign in", next: "signin" },
};

const ERRORS: Record<string, [string, "email" | "password" | null]> = {
  "auth/invalid-credential": ["That email and password don't match. Check them and try again.", "password"],
  "auth/wrong-password": ["That email and password don't match. Check them and try again.", "password"],
  "auth/user-not-found": ["There's no account with that email. Create one instead.", "email"],
  "auth/email-already-in-use": ["An account with that email already exists. Sign in instead.", "email"],
  "auth/weak-password": ["Use a password with at least 6 characters.", "password"],
  "auth/invalid-email": ["Enter a valid email address, like name@example.com.", "email"],
  "auth/too-many-requests": ["Too many attempts. Wait a few minutes, then try again.", null],
  "auth/network-request-failed": ["No connection. Check your internet and try again.", null],
  "auth/popup-closed-by-user": ["Google sign-in was closed before it finished.", null],
  "auth/popup-blocked": ["Your browser blocked the Google window. Allow pop-ups for this site.", null],
  "auth/unauthorized-domain": ["This web address isn't approved for sign-in yet.", null],
};

const schema = z.object({
  name: z.string().trim().max(80).optional(),
  email: z.string().trim().min(1, "Enter your email.").email("Enter a valid email address, like name@example.com."),
  password: z.string().optional(),
  newsletter: z.boolean().optional(),
});
type Form = z.infer<typeof schema>;

export default function Login() {
  const { status } = useSession();
  const [mode, setMode] = useState<Mode>("signin");
  const [msg, setMsg] = useState<{ text: string; ok?: boolean }>({ text: "" });
  const [show, setShow] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [done, setDone] = useState(false);
  const c = COPY[mode];
  const { register, handleSubmit, setError, clearErrors, getValues, formState: { errors, isSubmitting } } =
    useForm<Form>({ resolver: zodResolver(schema), defaultValues: { newsletter: false } });

  useEffect(() => { document.title = `${c.title} | Chalanas`; setMsg({ text: "" }); clearErrors(); }, [mode, c.title, clearErrors]);

  if ((status === "ready" && !settingUp) || done) return <Navigate to="/app" replace />;

  const fail = (err: unknown) => {
    const code = (err as { code?: string })?.code ?? "";
    const [text, field] = ERRORS[code] ?? ["Something went wrong. Try again.", null];
    if (field) setError(field, { message: text }); else setMsg({ text });
  };
  const finishSignup = async (name: string) => {
    if (getValues("newsletter")) { try { await callFn("subscribeNewsletter", { name }); } catch { /* not critical */ } }
    setDone(true);
  };

  const onSubmit = async (f: Form) => {
    setMsg({ text: "" });
    if (mode !== "reset" && !f.password) { setError("password", { message: "Enter your password." }); return; }
    try {
      if (mode === "signin") await signInWithEmailAndPassword(auth, f.email, f.password!);
      else if (mode === "signup") {
        setSettingUp(true);
        const { user } = await createUserWithEmailAndPassword(auth, f.email, f.password!);
        if (f.name) await updateProfile(user, { displayName: f.name });
        await finishSignup(f.name ?? "");
      } else {
        await sendPasswordResetEmail(auth, f.email);
        setMsg({ text: `Reset link sent to ${f.email}. Check your inbox and spam folder.`, ok: true });
      }
    } catch (err) { setSettingUp(false); fail(err); }
  };

  const google = async () => {
    setMsg({ text: "" });
    const signingUp = mode === "signup";
    setSettingUp(signingUp);
    try {
      const r = await signInWithPopup(auth, new GoogleAuthProvider());
      if (signingUp && getAdditionalUserInfo(r)?.isNewUser) await finishSignup(r.user.displayName ?? "");
      else setDone(true);
    } catch (err) { setSettingUp(false); fail(err); }
  };

  return (
    <div className="grid min-h-screen gap-4 p-3 md:grid-cols-[1.1fr_1fr] md:gap-7 md:p-[22px]">
      <aside aria-hidden className="ink-clay relative flex min-h-[200px] flex-col justify-between overflow-hidden rounded-[28px] px-6 py-6 md:rounded-[36px] md:px-12 md:py-10">
        <Globe className="absolute inset-0 size-full" />
        <p className="pointer-events-none relative text-[15px] font-medium text-white/80">chalanas.in</p>
        <p className="wdth-80 pointer-events-none relative text-[clamp(56px,8.4vw,150px)] leading-[0.86] font-extrabold tracking-[-0.035em] text-white">
          Chalanas<span className="mt-3.5 block h-1.5 w-[1.1em] rounded bg-marigold md:mt-5" />
        </p>
      </aside>

      <main className="flex items-start justify-center pb-8 md:items-center md:p-6">
        <div className="w-full max-w-[440px] px-6 py-7 clay md:rounded-[36px] md:px-9 md:py-10">
          <h1 className="wdth-88 text-[28px] leading-tight font-bold tracking-tight md:text-[34px]">{c.title}</h1>
          <p className="mt-1.5 mb-7 text-slate">{c.lede}</p>

          {mode !== "reset" && (
            <>
              <button type="button" onClick={google} className="flex h-[50px] w-full items-center justify-center gap-3 rounded-[18px] font-semibold clay-sm transition hover:-translate-y-px active:shadow-[var(--shadow-press)]">
                <svg viewBox="0 0 48 48" className="size-5" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                Continue with Google
              </button>
              <div className="my-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3.5 text-sm text-slate before:h-px before:bg-line after:h-px after:bg-line">or use your email</div>
            </>
          )}

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            {mode === "signup" && <Field label="Your name" htmlFor="name"><Input id="name" autoComplete="name" {...register("name")} /></Field>}
            <Field label="Email" htmlFor="email" error={errors.email?.message}>
              <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" aria-invalid={!!errors.email} {...register("email")} />
            </Field>
            {mode !== "reset" && (
              <Field htmlFor="password" error={errors.password?.message}
                label={<span className="flex items-baseline justify-between">Password{mode === "signin" && <button type="button" className="text-sm font-medium text-ink-soft underline decoration-ink-soft/35 underline-offset-[3px]" onClick={() => setMode("reset")}>Forgot password?</button>}</span>}>
                <div className="relative">
                  <Input id="password" type={show ? "text" : "password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} className="pr-16" aria-invalid={!!errors.password} {...register("password")} />
                  <button type="button" aria-pressed={show} aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((s) => !s)} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-[12px] px-2 py-1.5 text-[13px] font-semibold text-slate hover:text-ink">{show ? "Hide" : "Show"}</button>
                </div>
              </Field>
            )}
            {mode === "signup" && <Checkbox label="Send me the Chalanas newsletter. You can unsubscribe at any time." {...register("newsletter")} className="!font-normal text-slate" />}
            <Button type="submit" variant="primary" busy={isSubmitting} className="mt-1 h-[52px] w-full rounded-[18px] text-base">{c.submit}</Button>
            <Msg text={msg.text} ok={msg.ok} />
          </form>

          <p className="mt-6 border-t border-line pt-5 text-[15px] text-slate">
            {c.switchText} <Button type="button" variant="ghost" className="!h-auto !p-0 !font-medium" onClick={() => setMode(c.next)}>{c.switchBtn}</Button>
          </p>
        </div>
      </main>
    </div>
  );
}
