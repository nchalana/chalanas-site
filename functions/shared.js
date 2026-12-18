// Shared helpers for Chalanas functions: team access, encryption, and integration credentials
// that the Chalanas team manages from Settings → Integrations inside the app.

const { HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const { getFirestore } = require("firebase-admin/firestore");
const crypto = require("crypto");

// The one value that must live in Secret Manager: it encrypts everything else.
const ENC_SECRET = defineSecret("AI_KEY_ENCRYPTION_SECRET");
const TEAM_EMAILS = defineString("CHALANAS_TEAM_EMAILS", { default: "nav@wackowave.com,abhishek@chalanas.com" });

function isTeam(request) {
  const t = request.auth?.token;
  const email = t?.email?.toLowerCase();
  if (!email || !t.email_verified) return false;
  return TEAM_EMAILS.value().split(",").map((s) => s.trim().toLowerCase()).includes(email);
}
function requireTeam(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  if (!isTeam(request)) throw new HttpsError("permission-denied", "Only the Chalanas team can change integrations.");
  return request.auth.token.email.toLowerCase();
}

const keyFor = (purpose) => crypto.createHash("sha256").update(`${purpose}:${ENC_SECRET.value()}`).digest();
function encrypt(plain, purpose) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const data = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}
function decrypt(blob, purpose) {
  const [iv, tag, data] = String(blob).split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", keyFor(purpose), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}

// Integration credentials (platform/integrations). Cached briefly so each request doesn't re-read.
const INTEGRATIONS_DOC = "platform/integrations";
let cache = null;
async function integrations({ fresh = false } = {}) {
  if (!fresh && cache && cache.at > Date.now() - 60_000) return cache.value;
  const snap = await getFirestore().doc(INTEGRATIONS_DOC).get();
  const d = snap.exists ? snap.data() : {};
  const open = (field) => { try { return d[field] ? decrypt(d[field], "integrations") : ""; } catch { return ""; } };
  const value = {
    googleClientId: d.googleClientId || "",
    googleClientSecret: open("googleClientSecret"),
    msClientId: d.msClientId || "",
    msClientSecret: open("msClientSecret"),
    brevoApiKey: open("brevoApiKey"),
    googleMapsApiKey: open("googleMapsApiKey"),
  };
  cache = { at: Date.now(), value };
  return value;
}
const clearIntegrationsCache = () => { cache = null; };

module.exports = { ENC_SECRET, TEAM_EMAILS, isTeam, requireTeam, encrypt, decrypt, integrations, clearIntegrationsCache, INTEGRATIONS_DOC };
