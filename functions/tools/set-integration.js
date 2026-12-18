// Set an integration from the command line (same result as Settings → Integrations in the app).
//
// Usage (run from D:\Documents\Chalanas\functions):
//   node tools/set-integration.js google    <CLIENT_ID> <CLIENT_SECRET>
//   node tools/set-integration.js microsoft <APPLICATION_ID> <CLIENT_SECRET_VALUE>
//   node tools/set-integration.js brevo     <API_KEY>
//   node tools/set-integration.js maps      <API_KEY>
//   node tools/set-integration.js status
//
// Needs: gcloud signed in as a project owner, and once: gcloud auth application-default login

const { execSync } = require("child_process");
const crypto = require("crypto");
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const PROJECT = "chalanas-site";
const [, , section, a, b] = process.argv;

function fail(msg) { console.error("\n  " + msg + "\n"); process.exit(1); }

function encryptionSecret() {
  try {
    return execSync(`gcloud secrets versions access latest --secret=AI_KEY_ENCRYPTION_SECRET --project=${PROJECT}`,
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    fail("Couldn't read the app's encryption secret. Run: gcloud auth login   (as nav@wackowave.com), then try again.");
  }
}
// Same scheme as functions/shared.js
function encrypt(plain, secret) {
  const key = crypto.createHash("sha256").update(`integrations:${secret}`).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((x) => x.toString("base64")).join(".");
}

(async () => {
  if (!section) fail("Tell me what to set: google, microsoft, brevo, maps, or status.");
  initializeApp({ credential: applicationDefault(), projectId: PROJECT });
  const ref = getFirestore().doc("platform/integrations");

  if (section === "status") {
    const d = (await ref.get()).data() || {};
    console.log(`
  Google Calendar : ${d.googleClientId ? "Client ID " + d.googleClientId : "not set"}${d.googleClientSecret ? ", secret saved" : ", NO secret"}
  Microsoft 365   : ${d.msClientId ? "Application ID " + d.msClientId : "not set"}${d.msClientSecret ? ", secret saved" : ", NO secret"}
  Brevo           : ${d.brevoApiKey ? "key saved" : "not set"}
  Google Maps     : ${d.googleMapsApiKey ? "key saved" : "not set"}
`);
    return;
  }

  const secret = encryptionSecret();
  const patch = {};
  if (section === "google") {
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(a || "")) fail("The Google Client ID should end in .apps.googleusercontent.com");
    if (!b || b.length < 10) fail("Add the Google client secret after the Client ID.");
    patch.googleClientId = a; patch.googleClientSecret = encrypt(b, secret);
  } else if (section === "microsoft") {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a || "")) fail("The Microsoft Application (client) ID looks like 1a2b3c4d-0000-0000-0000-000000000000");
    if (!b || b.length < 20) fail("Add the Microsoft client secret VALUE after the Application ID.");
    patch.msClientId = a; patch.msClientSecret = encrypt(b, secret);
  } else if (section === "brevo") {
    if (!/^xkeysib-/.test(a || "")) fail("A Brevo API key starts with xkeysib-");
    patch.brevoApiKey = encrypt(a, secret);
  } else if (section === "maps") {
    if (!/^AIza/.test(a || "")) fail("A Google Maps API key starts with AIza");
    patch.googleMapsApiKey = encrypt(a, secret);
  } else fail("Unknown option. Use google, microsoft, brevo, maps or status.");

  await ref.set({ ...patch, updatedBy: "command line", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log(`\n  Saved ${section} settings. They take effect in the app within a minute.\n`);
})().catch((e) => fail(/default credentials|Could not load/i.test(e.message)
  ? "Not signed in for local access. Run: gcloud auth application-default login   then try again."
  : e.message));
