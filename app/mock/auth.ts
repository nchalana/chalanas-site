// Fake Firebase Auth. Starting state comes from localStorage "mock:user" (JSON) so tests can pick a persona.
type Listener = (u: User | null) => void;
export interface User {
  uid: string; email: string | null; displayName: string | null; photoURL: string | null; emailVerified: boolean;
  providerData: { providerId: string }[];
}
const listeners = new Set<Listener>();
const stored = () => { try { return JSON.parse(localStorage.getItem("mock:user") ?? "null"); } catch { return null; } };
export const auth: { currentUser: User | null } = { currentUser: stored() };
const emit = () => listeners.forEach((l) => l(auth.currentUser));
const setUser = (u: User | null) => { auth.currentUser = u; localStorage.setItem("mock:user", JSON.stringify(u)); emit(); };

export const getAuth = () => auth;
export function onAuthStateChanged(_a: unknown, cb: Listener) { listeners.add(cb); setTimeout(() => cb(auth.currentUser), 30); return () => listeners.delete(cb); }
export async function signOut() { setUser(null); }
const mk = (email: string, name: string | null, provider: string, verified: boolean): User =>
  ({ uid: "u_" + email.replace(/\W/g, ""), email, displayName: name, photoURL: null, emailVerified: verified, providerData: [{ providerId: provider }] });
export class GoogleAuthProvider { setCustomParameters() {} }
export async function signInWithPopup() { const u = mk("nav@wackowave.com", "Navneet Chalana", "google.com", true); setUser(u); return { user: u }; }
export async function signInWithEmailAndPassword(_a: unknown, email: string, pw: string) {
  if (pw.length < 6) throw Object.assign(new Error("bad"), { code: "auth/invalid-credential" });
  const u = mk(email, null, "password", false); setUser(u); return { user: u };
}
export async function createUserWithEmailAndPassword(_a: unknown, email: string) { const u = mk(email, null, "password", false); setUser(u); return { user: u }; }
export async function sendPasswordResetEmail() {}
export async function sendEmailVerification() { (window as any).__verifySent = true; }
export async function updateProfile(u: User, p: { displayName?: string }) { Object.assign(u, p); setUser({ ...u }); }
export const getAdditionalUserInfo = () => ({ isNewUser: false });
