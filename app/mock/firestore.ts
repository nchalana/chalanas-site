// Tiny in-memory Firestore: docs keyed by path, realtime listeners, batches. Seeded from localStorage "mock:seed".
type Data = Record<string, any>;
const store = new Map<string, Data>();
const listeners = new Set<{ path: string; kind: "doc" | "col"; cb: (s: any) => void }>();
let n = 0;
const rid = () => "id" + (++n).toString(36) + Math.random().toString(36).slice(2, 6);

try { const seed = JSON.parse(localStorage.getItem("mock:seed") ?? "{}"); for (const [k, v] of Object.entries(seed)) store.set(k, v as Data); } catch { /* none */ }
(window as any).__store = store;

export interface DocumentReference { kind: "doc"; path: string; id: string }
export interface CollectionReference { kind: "col"; path: string }
export const getFirestore = () => ({});
export function collection(_db: unknown, ...parts: string[]): CollectionReference { return { kind: "col", path: parts.join("/") }; }
export function doc(a: any, ...parts: string[]): DocumentReference {
  if (a?.kind === "col") { const id = parts[0] ?? rid(); return { kind: "doc", path: `${a.path}/${id}`, id }; }
  const path = parts.join("/"); return { kind: "doc", path, id: parts[parts.length - 1] };
}
export const serverTimestamp = () => ({ __ts: Date.now(), toDate() { return new Date(this.__ts); }, toMillis() { return this.__ts; } });

const docSnap = (path: string) => ({ id: path.split("/").pop()!, exists: () => store.has(path), data: () => (store.has(path) ? { ...store.get(path) } : undefined) });
const colSnap = (path: string) => {
  const depth = path.split("/").length + 1;
  const docs = [...store.keys()].filter((k) => k.startsWith(path + "/") && k.split("/").length === depth).map(docSnap);
  return { docs, size: docs.length, empty: !docs.length };
};
let queued = false;
function notify() {
  if (queued) return; queued = true;
  setTimeout(() => { queued = false; listeners.forEach((l) => l.cb(l.kind === "doc" ? docSnap(l.path) : colSnap(l.path))); }, 0);
}
export function onSnapshot(ref: DocumentReference | CollectionReference, cb: (s: any) => void) {
  const l = { path: ref.path, kind: ref.kind, cb }; listeners.add(l);
  setTimeout(() => cb(ref.kind === "doc" ? docSnap(ref.path) : colSnap(ref.path)), 10);
  return () => { listeners.delete(l); };
}
export async function getDoc(ref: DocumentReference) { return docSnap(ref.path); }
const fail = () => { if ((window as any).__failWrites) throw Object.assign(new Error("denied"), { code: "permission-denied" }); };
const setRaw = (p: string, d: Data) => { store.set(p, { ...d }); };
const updRaw = (p: string, d: Data) => { if (!store.has(p)) throw new Error("No document " + p); store.set(p, { ...store.get(p), ...d }); };
export async function setDoc(r: DocumentReference, d: Data) { fail(); setRaw(r.path, d); notify(); }
export async function addDoc(c: CollectionReference, d: Data) { fail(); const r = doc(c); setRaw(r.path, d); notify(); return r; }
export async function updateDoc(r: DocumentReference, d: Data) { fail(); updRaw(r.path, d); notify(); }
export async function deleteDoc(r: DocumentReference) { fail(); store.delete(r.path); notify(); }
export function writeBatch() {
  const ops: (() => void)[] = [];
  return {
    set(r: DocumentReference, d: Data) { ops.push(() => setRaw(r.path, d)); return this; },
    update(r: DocumentReference, d: Data) { ops.push(() => updRaw(r.path, d)); return this; },
    delete(r: DocumentReference) { ops.push(() => store.delete(r.path)); return this; },
    async commit() { fail(); (window as any).__batches = ((window as any).__batches ?? 0) + 1; ops.forEach((o) => o()); notify(); },
  };
}
export const query = (c: CollectionReference, ..._rest: unknown[]) => c;
export const orderBy = (..._a: unknown[]) => null;
export const limit = (..._a: unknown[]) => null;
export async function getDocs(c: CollectionReference) { return colSnap(c.path); }
