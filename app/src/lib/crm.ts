// Live CRM data (companies + contacts) for the signed-in workspace, plus the write operations.
import { create } from "zustand";
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { auth, db } from "./firebase";
import type { Company, Contact, Status } from "./types";

interface CrmState {
  wid: string | null;
  companies: Company[];
  contacts: Contact[];
  loaded: { companies: boolean; contacts: boolean };
}

export const useCrm = create<CrmState>(() => ({ wid: null, companies: [], contacts: [], loaded: { companies: false, contacts: false } }));

const byName = (a: { name?: string }, b: { name?: string }) => (a.name ?? "").localeCompare(b.name ?? "");

/** Start realtime listeners for a workspace. Returns an unsubscribe function. */
export function listenWorkspace(wid: string) {
  useCrm.setState({ wid, companies: [], contacts: [], loaded: { companies: false, contacts: false } });
  const u1 = onSnapshot(collection(db, "workspaces", wid, "companies"), (s) =>
    useCrm.setState((st) => ({ companies: s.docs.map((d) => ({ id: d.id, ...d.data() }) as Company).sort(byName), loaded: { ...st.loaded, companies: true } })));
  const u2 = onSnapshot(collection(db, "workspaces", wid, "contacts"), (s) =>
    useCrm.setState((st) => ({ contacts: s.docs.map((d) => ({ id: d.id, ...d.data() }) as Contact).sort(byName), loaded: { ...st.loaded, contacts: true } })));
  return () => { u1(); u2(); };
}

const wid = () => {
  const w = useCrm.getState().wid;
  if (!w) throw new Error("No workspace");
  return w;
};
export const col = (name: string) => collection(db, "workspaces", wid(), name);
export const ref = (name: string, id: string) => doc(db, "workspaces", wid(), name, id);
const stamp = () => ({ updatedAt: serverTimestamp() });
const created = () => ({ createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: auth.currentUser?.uid ?? "" });

export type CompanyInput = Omit<Company, "id" | "createdAt" | "updatedAt">;
export type ContactInput = Omit<Contact, "id" | "createdAt" | "updatedAt">;

export async function addCompany(data: CompanyInput) {
  return addDoc(col("companies"), { ...data, ...created(), ...(data.type === "client" ? { wonAt: serverTimestamp() } : {}) });
}

/** Save a company; keeps its contacts' company name and status in step. */
export async function saveCompany(id: string, data: CompanyInput) {
  const before = useCrm.getState().companies.find((c) => c.id === id);
  const b = writeBatch(db);
  b.update(ref("companies", id), { ...data, ...stamp(), ...(before && before.type === "prospect" && data.type === "client" ? { wonAt: serverTimestamp() } : {}) });
  useCrm.getState().contacts.filter((x) => x.companyId === id).forEach((x) => {
    const patch: Partial<Contact> = {};
    if (x.companyName !== data.name) patch.companyName = data.name;
    if (before && before.type !== data.type && x.status === before.type) patch.status = data.type;
    if (Object.keys(patch).length) b.update(ref("contacts", x.id), patch);
  });
  await b.commit();
  return { typeChanged: Boolean(before && before.type !== data.type) };
}

/** Delete a company; its contacts stay in the Directory without a company. */
export async function deleteCompany(id: string) {
  const b = writeBatch(db);
  useCrm.getState().contacts.filter((x) => x.companyId === id).forEach((x) => b.update(ref("contacts", x.id), { companyId: "", companyName: "" }));
  b.delete(ref("companies", id));
  await b.commit();
}

export async function addContact(data: ContactInput) {
  return addDoc(col("contacts"), { ...data, ...created() });
}
export async function saveContact(id: string, data: Partial<ContactInput>) {
  return updateDoc(ref("contacts", id), { ...data, ...stamp() });
}
export async function deleteContact(id: string) {
  return deleteDoc(ref("contacts", id));
}

export const contactCount = (companyId: string) => useCrm.getState().contacts.filter((c) => c.companyId === companyId).length;
export const companyType = (companyId?: string): Status | undefined => useCrm.getState().companies.find((c) => c.id === companyId)?.type;
