import {
  forwardRef, useEffect, useId, useRef,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cx } from "@/lib/format";
import type { Status } from "@/lib/types";

// ---------- Button ----------
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "danger" | "ghost"; size?: "md" | "sm"; busy?: boolean };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "default", size = "md", busy, className, children, disabled, ...p }, ref) {
  return (
    <button
      ref={ref}
      {...p}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        "relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold transition duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        size === "md" ? "h-11 rounded-[16px] px-5" : "h-8 rounded-[11px] px-3 text-[13px]",
        variant === "primary" && "ink-clay hover:brightness-110 active:translate-y-px active:shadow-[var(--shadow-ink-press)]",
        variant === "default" && "clay-sm text-ink hover:-translate-y-px active:translate-y-px active:shadow-[var(--shadow-press)]",
        variant === "danger" && "clay-sm text-danger hover:-translate-y-px active:shadow-[var(--shadow-press)]",
        variant === "ghost" && "text-ink-soft underline decoration-ink-soft/40 underline-offset-[3px] hover:decoration-current",
        busy && "text-transparent",
        className,
      )}
    >
      {children}
      {busy && <span className="absolute inset-0 m-auto size-5 animate-spin rounded-full border-[2.5px] border-white/40 border-t-white" />}
    </button>
  );
});

// ---------- form fields ----------
const control = "w-full rounded-[16px] border-0 pressed px-3.5 text-[15px] text-ink placeholder:text-[#9AA1B2] focus:shadow-[var(--shadow-press),0_0_0_3px_rgb(58_72_166/0.25)] disabled:opacity-70 read-only:bg-[#E3E6F1] read-only:text-slate";

export function Field({ label, hint, error, children, className, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={className}>
      {label && <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-semibold">{label}</label>}
      {children}
      {error ? <p className="mt-1.5 text-[13px] text-danger">{error}</p> : hint ? <p className="mt-1.5 text-[12.5px] text-slate">{hint}</p> : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cx(control, "h-[46px]", className)} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...p }, ref) {
  return <select ref={ref} {...p} className={cx(control, "h-[46px]", className)} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} {...p} className={cx(control, "min-h-24 resize-y py-2.5", className)} />;
});

export function Checkbox({ label, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx("inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium", className)}>
      <input type="checkbox" {...p} className="size-[18px] flex-none accent-ink" />
      <span>{label}</span>
    </label>
  );
}

/** Segmented radio control (e.g. Prospect | Client). */
export function Seg<T extends string>({ value, onChange, options, label, disabled }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string; disabled?: boolean }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-1 rounded-[16px] p-1 pressed">
      {options.map(([v, l]) => (
        <label key={v} className={cx("cursor-pointer", disabled && "cursor-not-allowed")}>
          <input type="radio" name={name} value={v} checked={value === v} disabled={disabled} onChange={() => onChange(v)} className="peer sr-only" />
          <span className="block rounded-[12px] px-4 py-2 text-sm font-semibold text-slate peer-checked:ink-clay peer-checked:text-white peer-focus-visible:outline-3 peer-focus-visible:outline-marigold">
            {l}
          </span>
        </label>
      ))}
    </div>
  );
}

// ---------- display ----------
export function Tag({ status }: { status?: Status }) {
  if (!status) return null;
  return (
    <span className={cx("inline-block rounded-[14px] px-2.5 py-0.5 text-[12.5px] font-semibold shadow-[inset_1px_1px_2px_#ffffffcc,inset_-1px_-2px_3px_#0000000f,2px_3px_6px_rgb(150_158_196/0.25)]",
      status === "client" ? "bg-mint text-ok" : "bg-peach text-[#8A5A00]")}>
      {status === "client" ? "Client" : "Prospect"}
    </span>
  );
}

export function Badge({ tone = "plain", children, title }: { tone?: "plain" | "mint" | "peach" | "rose" | "sky" | "lav"; children: ReactNode; title?: string }) {
  const bg = { plain: "bg-paper", mint: "bg-mint", peach: "bg-peach", rose: "bg-rose", sky: "bg-sky", lav: "bg-lav" }[tone];
  return <span title={title} className={cx("inline-block whitespace-nowrap rounded-[12px] px-2.5 py-0.5 text-[12.5px] font-semibold shadow-[var(--shadow-clay-sm)]", bg)}>{children}</span>;
}

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="wdth-88 text-[30px] leading-tight font-bold tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-slate">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </div>
  );
}

export function Panel({ children, className, title, sub }: { children: ReactNode; className?: string; title?: ReactNode; sub?: ReactNode }) {
  return (
    <section className={cx("clay p-6", className)}>
      {title && <h2 className="mb-1 text-lg font-semibold">{title}</h2>}
      {sub && <p className="mb-4 text-slate">{sub}</p>}
      {children}
    </section>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-6 py-14 text-center text-slate">
      <strong className="mb-1 block text-[17px] text-ink">{title}</strong>
      {children}
      {action && <div className="mt-4 flex justify-center gap-2.5">{action}</div>}
    </div>
  );
}

export function Banner({ tone = "warn", children }: { tone?: "warn" | "ok"; children: ReactNode }) {
  return <div role={tone === "ok" ? "status" : "alert"} className={cx("mb-4 rounded-[18px] px-4 py-3 text-sm shadow-[var(--shadow-clay-sm)]", tone === "ok" ? "bg-mint" : "bg-peach")}>{children}</div>;
}

export function StatusLine({ on, children, action }: { on?: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center gap-2.5 rounded-[16px] px-3.5 py-3 text-sm pressed">
      <span className={cx("size-2.5 flex-none rounded-full", on ? "bg-ok" : "bg-[#AEB6C9]")} />
      <span>{children}</span>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

export function Msg({ text, ok }: { text?: string; ok?: boolean }) {
  return <p role="status" aria-live="polite" className={cx("min-h-5 text-sm", ok ? "text-ok" : "text-danger")}>{text}</p>;
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return <p className="text-slate">{label}</p>;
}

// ---------- drawer (side panel dialog) ----------
export function Drawer({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const last = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>("input:not([type=radio]):not([type=hidden]),select,textarea,button[data-autofocus]")?.focus(), 0);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); document.removeEventListener("keydown", onKey); last?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-40 bg-[rgb(60_66_110/0.22)] backdrop-blur-[3px]" onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className={cx("fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-clay shadow-[var(--shadow-drawer)] max-md:top-[6vh] max-md:rounded-t-[28px] md:rounded-l-[32px]", wide ? "md:w-[640px]" : "md:w-[520px]")}>
        <header className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-[14px] text-slate hover:pressed hover:text-ink"><X size={20} /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-2.5 border-t border-line px-6 py-4">{footer}</footer>}
      </div>
    </>,
    document.body,
  );
}
