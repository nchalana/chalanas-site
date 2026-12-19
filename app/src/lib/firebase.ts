import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

// Public web config for the chalanas-site Firebase project (safe to ship to browsers).
export const firebaseConfig = {
  apiKey: "AIzaSyB_9YOA2wRmiJo5KGkfSVoc9IWu1fQ0E0E",
  authDomain: "chalanas-site.firebaseapp.com",
  projectId: "chalanas-site",
  storageBucket: "chalanas-site.firebasestorage.app",
  messagingSenderId: "156404230490",
  appId: "1:156404230490:web:e0e4297279f2a296426b63",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, "asia-south1");

/** Call one of the chalanas-site Cloud Functions and return its data. */
export async function callFn<TRes = unknown, TReq = unknown>(name: string, data?: TReq): Promise<TRes> {
  const fn = httpsCallable<TReq, TRes>(functions, name, { timeout: 3_600_000 });
  const res = await fn(data as TReq);
  return res.data;
}

/** Turn a Firebase/Functions error into a sentence for the UI. */
export function errorMessage(err: unknown, fallback = "Something went wrong. Try again."): string {
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    const m = (err as { message: string }).message;
    if (m && !/^(internal|INTERNAL)$/.test(m)) return m;
  }
  return fallback;
}
