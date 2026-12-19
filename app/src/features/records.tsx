// Add / edit drawers for companies and contacts.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { addCompany, addContact, deleteCompany, deleteContact, saveCompany, saveContact, useCrm } from "@/lib/crm";
import type { Status } from "@/lib/types";
import { useSession } from "@/auth/session";
import { Button, Drawer, Field, Input, Msg, Seg, Select, Textarea } from "@/ui";

const opt = z.string().trim().max(300).default("");
const email = z.string().trim().max(254).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address, like name@company.com.").default("");
const status = z.enum(["client", "prospect"]);

const companySchema = z.object({
  name: z.string().trim().min(1, "Company name is required.").max(200),
  type: status, industry: opt, website: opt, email, phone: opt, city: opt, state: opt, country: opt,
  notes: z.string().max(5000).default(""),
});
const contactSchema = z.object({
  name: z.string().trim().min(1, "Full name is required.").max(120),
  title: opt, companyId: z.string().default(""), email, phone: opt, mobile: opt, status, city: opt, state: opt, country: opt,
});
type CompanyForm = z.infer<typeof companySchema>;
type ContactForm = z.infer<typeof contactSchema>;

const grid = "grid gap-3.5 sm:grid-cols-2";

function Footer({ ro, onClose, onDelete, deleteLabel, busy, formId }: { ro: boolean; onClose: () => void; onDelete?: () => void; deleteLabel?: string; busy: boolean; formId: string }) {
  if (ro) return <><span className="flex-1" /><Button variant="primary" onClick={onClose}>Close</Button></>;
  return (
    <>
      {onDelete && <Button variant="danger" type="button" onClick={onDelete}>{deleteLabel}</Button>}
      <span className="flex-1" />
      <Button type="button" onClick={onClose}>Cancel</Button>
      <Button type="submit" form={formId} variant="primary" busy={busy}>Save</Button>
    </>
  );
}

export function CompanyDrawer({ id, presetType, open, onClose }: { id: string | null; presetType?: Status; open: boolean; onClose: () => void }) {
  const { isAdmin } = useSession();
  const ro = !isAdmin;
  const nav = useNavigate();
  const company = useCrm((s) => (id ? s.companies.find((c) => c.id === id) : undefined));
  const contacts = useCrm((s) => (id ? s.contacts.filter((c) => c.companyId === id).length : 0));
  const [err, setErr] = useState("");
  const { register, handleSubmit, control, reset, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(companySchema) });

  useEffect(() => {
    if (!open) return;
    setErr("");
    reset({ name: "", industry: "", website: "", email: "", phone: "", city: "", state: "", country: "", notes: "", ...(company ?? {}), type: company?.type ?? presetType ?? "prospect" } as CompanyForm);
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSave = async (data: CompanyForm) => {
    try {
      if (id) {
        const { typeChanged } = await saveCompany(id, data);
        toast(typeChanged ? `${data.name} is now a ${data.type}` : "Company saved");
      } else {
        await addCompany(data);
        toast(`${data.type === "client" ? "Client" : "Prospect"} added`);
      }
      onClose();
    } catch (e) { console.error(e); setErr("Couldn't save. Check your connection and try again."); }
  };
  const onDelete = async () => {
    if (!id || !company) return;
    if (!confirm(`Delete ${company.name}?${contacts ? ` Its ${contacts} ${contacts === 1 ? "contact stays" : "contacts stay"} in the Directory without a company.` : ""} This can't be undone.`)) return;
    await deleteCompany(id); toast("Company deleted"); onClose();
  };

  return (
    <Drawer open={open} onClose={onClose} title={id ? company?.name ?? "Company" : presetType === "client" ? "New client" : presetType === "prospect" ? "New prospect" : "New company"}
      footer={<Footer ro={ro} onClose={onClose} onDelete={id ? onDelete : undefined} deleteLabel="Delete company" busy={isSubmitting} formId="companyForm" />}>
      <form id="companyForm" onSubmit={handleSubmit(onSave)} noValidate>
        <fieldset disabled={ro} className={grid}>
          <Field label="Company name" htmlFor="c_name" error={errors.name?.message} className="sm:col-span-2"><Input id="c_name" {...register("name")} /></Field>
          <Field label="Type" className="sm:col-span-2">
            <Controller control={control} name="type" render={({ field }) => <Seg label="Type" value={field.value ?? "prospect"} onChange={field.onChange} disabled={ro} options={[["prospect", "Prospect"], ["client", "Client"]]} />} />
          </Field>
          <Field label="Industry" htmlFor="c_ind"><Input id="c_ind" {...register("industry")} /></Field>
          <Field label="Website" htmlFor="c_web"><Input id="c_web" type="url" placeholder="https://" {...register("website")} /></Field>
          <Field label="Email" htmlFor="c_email" error={errors.email?.message}><Input id="c_email" type="email" {...register("email")} /></Field>
          <Field label="Phone" htmlFor="c_phone"><Input id="c_phone" type="tel" {...register("phone")} /></Field>
          <Field label="City" htmlFor="c_city"><Input id="c_city" {...register("city")} /></Field>
          <Field label="State" htmlFor="c_state"><Input id="c_state" {...register("state")} /></Field>
          <Field label="Country" htmlFor="c_country" className="sm:col-span-2"><Input id="c_country" {...register("country")} /></Field>
          <Field label="Notes" htmlFor="c_notes" className="sm:col-span-2"><Textarea id="c_notes" {...register("notes")} /></Field>
        </fieldset>
        {id && contacts > 0 && (
          <p className="mt-4 text-sm text-slate">{contacts} {contacts === 1 ? "contact works" : "contacts work"} here.{" "}
            <Button type="button" variant="ghost" className="!h-auto !p-0" onClick={() => { onClose(); nav(`/app/directory?company=${id}`); }}>View in Directory</Button></p>
        )}
        {ro && <p className="mt-4 text-sm text-slate">View only. Ask a workspace admin to make changes.</p>}
        <Msg text={err} />
      </form>
    </Drawer>
  );
}

export function ContactDrawer({ id, open, onClose }: { id: string | null; open: boolean; onClose: () => void }) {
  const { isAdmin } = useSession();
  const ro = !isAdmin;
  const nav = useNavigate();
  const contact = useCrm((s) => (id ? s.contacts.find((c) => c.id === id) : undefined));
  const companies = useCrm((s) => s.companies);
  const [err, setErr] = useState("");
  const [statusTouched, setStatusTouched] = useState(false);
  const { register, handleSubmit, control, reset, setValue, getValues, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(contactSchema) });

  useEffect(() => {
    if (!open) return;
    setErr(""); setStatusTouched(Boolean(id));
    reset({ name: "", title: "", companyId: "", email: "", phone: "", mobile: "", city: "", state: "", country: "", ...(contact ?? {}), status: contact?.status ?? "prospect" } as ContactForm);
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const companyField = register("companyId");
  const onCompany = (cid: string) => {
    const co = companies.find((c) => c.id === cid);
    if (!co) return;
    if (!statusTouched) setValue("status", co.type);
    if (!getValues("city")) { setValue("city", co.city ?? ""); setValue("state", co.state ?? ""); setValue("country", co.country ?? ""); }
  };

  const onSave = async (data: ContactForm) => {
    const companyName = companies.find((c) => c.id === data.companyId)?.name ?? "";
    try {
      if (id) { await saveContact(id, { ...data, companyName }); toast("Contact saved"); }
      else { await addContact({ ...data, companyName }); toast("Contact added"); }
      onClose();
    } catch (e) { console.error(e); setErr("Couldn't save. Check your connection and try again."); }
  };
  const onDelete = async () => {
    if (!id || !contact || !confirm(`Delete ${contact.name} from your directory? This can't be undone.`)) return;
    await deleteContact(id); toast("Contact deleted"); onClose();
  };

  return (
    <Drawer open={open} onClose={onClose} title={id ? contact?.name ?? "Contact" : "New contact"}
      footer={<Footer ro={ro} onClose={onClose} onDelete={id ? onDelete : undefined} deleteLabel="Delete contact" busy={isSubmitting} formId="contactForm" />}>
      <form id="contactForm" onSubmit={handleSubmit(onSave)} noValidate>
        <fieldset disabled={ro} className={grid}>
          <Field label="Full name" htmlFor="p_name" error={errors.name?.message} className="sm:col-span-2"><Input id="p_name" {...register("name")} /></Field>
          <Field label="Title" htmlFor="p_title"><Input id="p_title" placeholder="e.g. Head of Marketing" {...register("title")} /></Field>
          <Field label="Company" htmlFor="p_company">
            <Select id="p_company" {...companyField} onChange={(e) => { companyField.onChange(e); onCompany(e.target.value); }}>
              <option value="">No company</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Email" htmlFor="p_email" error={errors.email?.message}><Input id="p_email" type="email" {...register("email")} /></Field>
          <Field label="Phone" htmlFor="p_phone"><Input id="p_phone" type="tel" {...register("phone")} /></Field>
          <Field label="Mobile" htmlFor="p_mobile"><Input id="p_mobile" type="tel" {...register("mobile")} /></Field>
          <Field label="Status">
            <Controller control={control} name="status" render={({ field }) => <Seg label="Status" value={field.value ?? "prospect"} disabled={ro} onChange={(v) => { setStatusTouched(true); field.onChange(v); }} options={[["prospect", "Prospect"], ["client", "Client"]]} />} />
          </Field>
          <Field label="City" htmlFor="p_city"><Input id="p_city" {...register("city")} /></Field>
          <Field label="State" htmlFor="p_state"><Input id="p_state" {...register("state")} /></Field>
          <Field label="Country" htmlFor="p_country" className="sm:col-span-2"><Input id="p_country" {...register("country")} /></Field>
        </fieldset>
        {id && contact?.email && (
          <Button type="button" className="mt-5" onClick={() => { onClose(); nav(`/app/scheduler?contact=${id}`); }}>Schedule a meeting with {contact.name.split(" ")[0]}</Button>
        )}
        {ro && <p className="mt-4 text-sm text-slate">View only. Ask a workspace admin to make changes.</p>}
        <Msg text={err} />
      </form>
    </Drawer>
  );
}

/** Small hook to manage which record drawer is open. */
export function useRecordDrawers() {
  const [company, setCompany] = useState<{ id: string | null; preset?: Status } | null>(null);
  const [contact, setContact] = useState<{ id: string | null } | null>(null);
  const drawers = (
    <>
      <CompanyDrawer open={!!company} id={company?.id ?? null} presetType={company?.preset} onClose={() => setCompany(null)} />
      <ContactDrawer open={!!contact} id={contact?.id ?? null} onClose={() => setContact(null)} />
    </>
  );
  return {
    drawers,
    openCompany: (id: string | null, preset?: Status) => setCompany({ id, preset }),
    openContact: (id: string | null) => setContact({ id }),
  };
}
