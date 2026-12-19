import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, onSnapshot, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import type { Profile, Role, Workspace } from "@/lib/types";

interface Session {
  user: User | null;
  profile: Profile | null;
  workspace: Workspace | null;
  wid: string | null;
  role: Role | null;
  isAdmin: boolean;
  isOwner: boolean;
  status: "loading" | "signed-out" | "ready" | "error";
  setProfile: (p: Profile) => void;
}

const Ctx = createContext<Session | null>(null);

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** First sign-in creates a private workspace (id = uid) and a profile. */
async function ensureWorkspace(user: User): Promise<Profile> {
  const userRef = doc(db, "users", user.uid);
  let snap = await getDoc(userRef);
  if (!snap.exists()) {
    const first = (user.displayName ?? "").split(" ")[0];
    const b = writeBatch(db);
    b.set(doc(db, "workspaces", user.uid), {
      name: first ? `${first}'s workspace` : "My workspace",
      ownerUid: user.uid,
      members: { [user.uid]: "owner" },
      createdAt: serverTimestamp(),
    });
    b.set(userRef, {
      displayName: user.displayName ?? "", email: user.email ?? "", title: "", phone: "", company: "",
      workspaceId: user.uid, createdAt: serverTimestamp(),
    });
    await b.commit();
    snap = await getDoc(userRef);
  }
  return snap.data() as Profile;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [status, setStatus] = useState<Session["status"]>("loading");

  useEffect(() => onAuthStateChanged(auth, async (u) => {
    setUser(u);
    if (!u) { setProfile(null); setWorkspace(null); setStatus("signed-out"); return; }
    try {
      setProfile(await ensureWorkspace(u));
      setStatus("ready");
    } catch (err) {
      console.error(err);
      setStatus("error");
    }
  }), []);

  const wid = profile?.workspaceId ?? null;
  useEffect(() => {
    if (!wid) return;
    return onSnapshot(doc(db, "workspaces", wid), (s) => setWorkspace((s.data() as Workspace) ?? null));
  }, [wid]);

  const role = (user && workspace?.members?.[user.uid]) || null;
  const value: Session = {
    user, profile, workspace, wid, role,
    isAdmin: role === "owner" || role === "admin",
    isOwner: Boolean(user && workspace?.ownerUid === user.uid),
    status, setProfile,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
