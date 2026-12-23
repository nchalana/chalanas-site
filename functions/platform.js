// Settings → Integrations (Chalanas team only).
// Lets the team paste Google, Microsoft and Brevo credentials in the app instead of using the command line.
// Secrets are encrypted before they're stored and are never sent back to the browser.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ENC_SECRET, requireTeam, isTeam, encrypt, integrations, clearIntegrationsCache, INTEGRATIONS_DOC } = require("./shared");

const REGION = "asia-south1";
const tail = (s) => (s ? s.slice(-4) : "");

exports.integrationsGet = onCall({ region: REGION, secrets: [ENC_SECRET] }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  if (!isTeam(request)) return { allowed: false };
  const i = await integrations({ fresh: true });
  const snap = await getFirestore().doc(INTEGRATIONS_DOC).get();
  const d = snap.exists ? snap.data() : {};
  return {
    allowed: true,
    google: { clientId: i.googleClientId, hasSecret: Boolean(i.googleClientSecret), secretEnding: tail(i.googleClientSecret) },
    microsoft: { clientId: i.msClientId, hasSecret: Boolean(i.msClientSecret), secretEnding: tail(i.msClientSecret) },
    brevo: { hasKey: Boolean(i.brevoApiKey), keyEnding: tail(i.brevoApiKey) },
    maps: { hasKey: Boolean(i.googleMapsApiKey), keyEnding: tail(i.googleMapsApiKey) },
    updatedBy: d.updatedBy || "",
    updatedAt: d.updatedAt?.toDate().toISOString() || null,
  };
});

// data: { section: "google" | "microsoft" | "brevo", clientId?, clientSecret?, apiKey?, clear?: boolean }
exports.integrationsSave = onCall({ region: REGION, secrets: [ENC_SECRET] }, async (request) => {
  const who = requireTeam(request);
  const { section } = request.data || {};
  const clean = (v) => String(v ?? "").trim();
  const patch = {};

  if (section === "google") {
    if (request.data.clear) { patch.googleClientId = FieldValue.delete(); patch.googleClientSecret = FieldValue.delete(); }
    else {
      const id = clean(request.data.clientId), secret = clean(request.data.clientSecret);
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new HttpsError("invalid-argument", "The Google Client ID should end in .apps.googleusercontent.com.");
      patch.googleClientId = id;
      if (secret) {
        if (secret.length < 10 || /\s/.test(secret)) throw new HttpsError("invalid-argument", "That Google client secret doesn't look right. Copy it again from Google Cloud.");
        patch.googleClientSecret = encrypt(secret, "integrations");
      } else if (!(await integrations({ fresh: true })).googleClientSecret) {
        throw new HttpsError("invalid-argument", "Paste the Google client secret too.");
      }
    }
  } else if (section === "microsoft") {
    if (request.data.clear) { patch.msClientId = FieldValue.delete(); patch.msClientSecret = FieldValue.delete(); }
    else {
      const id = clean(request.data.clientId), secret = clean(request.data.clientSecret);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new HttpsError("invalid-argument", "The Microsoft Application (client) ID is a 36-character code like 1a2b3c4d-....");
      patch.msClientId = id;
      if (secret) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(secret)) throw new HttpsError("invalid-argument", "That looks like the secret's ID. Paste the secret's Value instead.");
        if (secret.length < 20 || /\s/.test(secret)) throw new HttpsError("invalid-argument", "That Microsoft client secret doesn't look right. Copy its Value again.");
        patch.msClientSecret = encrypt(secret, "integrations");
      } else if (!(await integrations({ fresh: true })).msClientSecret) {
        throw new HttpsError("invalid-argument", "Paste the Microsoft client secret Value too.");
      }
    }
  } else if (section === "brevo") {
    if (request.data.clear) patch.brevoApiKey = FieldValue.delete();
    else {
      const key = clean(request.data.apiKey);
      if (!/^xkeysib-[\w-]{20,}$/.test(key)) throw new HttpsError("invalid-argument", "A Brevo API key starts with xkeysib-.");
      const r = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": key, accept: "application/json" } });
      if (r.status === 401) {
        const b = await r.json().catch(() => ({}));
        throw new HttpsError("failed-precondition", /ip/i.test(b.message || "")
          ? "Brevo blocked the check because of IP restrictions. In Brevo, go to Security → Authorised IPs and turn off IP blocking, then try again."
          : "Brevo rejected this API key. Check it was copied in full.");
      }
      if (!r.ok) throw new HttpsError("unavailable", "Couldn't reach Brevo to check the key. Try again.");
      patch.brevoApiKey = encrypt(key, "integrations");
    }
  } else if (section === "maps") {
    if (request.data.clear) patch.googleMapsApiKey = FieldValue.delete();
    else {
      const key = clean(request.data.apiKey);
      if (!/^AIza[\w-]{30,}$/.test(key)) throw new HttpsError("invalid-argument", "A Google Maps API key starts with AIza.");
      const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.id" },
        body: JSON.stringify({ textQuery: "business in Gurugram", pageSize: 1 }),
      });
      if (!r.ok) {
        const b = await r.json().catch(() => ({}));
        const m = b.error?.message || "";
        throw new HttpsError("failed-precondition", /not been used|disabled|SERVICE_DISABLED/i.test(m)
          ? "The key works but the Places API (New) isn't enabled for it. Enable it in Google Cloud, then try again."
          : /referer|referrer|ip address|restricted/i.test(m)
            ? "This key is restricted to websites or IP addresses. Use a key restricted to the Places API (New) only."
            : `Google rejected this Maps key${m ? `: "${m.slice(0, 200)}"` : `. Check it was copied in full. [${r.status}]`}`);
      }
      patch.googleMapsApiKey = encrypt(key, "integrations");
    }
  } else {
    throw new HttpsError("invalid-argument", "Unknown integration.");
  }

  await getFirestore().doc(INTEGRATIONS_DOC).set({ ...patch, updatedBy: who, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  clearIntegrationsCache();
  logger.info("Integration updated", { section, by: who, cleared: Boolean(request.data.clear) });
  return { saved: true };
});
