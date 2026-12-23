// Scheduler: connect Google Calendar or Microsoft 365 (Outlook) calendars.
// Each user connects their own calendar with OAuth. Refresh tokens are encrypted (AES-256-GCM) and kept in
// users/{uid}/private/calendars, which browsers can't read. All calendar calls run server-side.

const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");

const REGION = "asia-south1";
const { ENC_SECRET, integrations } = require("./shared");
const SITE_URL = defineString("SITE_URL", { default: "https://chalanas.in" });

// Google and Microsoft app credentials are entered by the Chalanas team in Settings → Integrations.
const SECRETS = [ENC_SECRET];
let creds = { googleClientId: "", googleClientSecret: "", msClientId: "", msClientSecret: "" };
async function loadCreds() { creds = await integrations(); }
const db = () => getFirestore();
const redirectUri = () => `${SITE_URL.value()}/oauth/callback`;
const store = (uid) => db().doc(`users/${uid}/private/calendars`);

const PROVIDERS = {
  google: {
    label: "Google Calendar",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "openid email https://www.googleapis.com/auth/calendar.events",
    clientId: () => creds.googleClientId,
    clientSecret: () => creds.googleClientSecret,
    extraAuth: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
  },
  microsoft: {
    label: "Microsoft 365 Calendar",
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "offline_access openid email User.Read Calendars.ReadWrite",
    clientId: () => creds.msClientId,
    clientSecret: () => creds.msClientSecret,
    extraAuth: { response_mode: "query", prompt: "select_account" },
  },
};

// ---------- crypto helpers ----------
const key = (purpose) => crypto.createHash("sha256").update(`${purpose}:${ENC_SECRET.value()}`).digest();
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key("calendar"), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}
function decrypt(blob) {
  const [iv, tag, data] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key("calendar"), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}
// Signed, short-lived OAuth "state" so the callback knows which user started the connection.
function signState(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", key("oauth-state")).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function readState(state) {
  const [body, sig] = String(state || "").split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", key("oauth-state")).update(body).digest("base64url");
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString());
  if (Date.now() - data.t > 10 * 60 * 1000) return null; // 10 minutes
  return data;
}
const jwtEmail = (idToken) => {
  try { return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString()).email || ""; }
  catch { return ""; }
};

function configured(p) {
  return Boolean(PROVIDERS[p].clientId() && PROVIDERS[p].clientSecret());
}
function needAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  return request.auth.uid;
}

// ---------- token handling ----------
async function tokenRequest(p, params) {
  const res = await fetch(PROVIDERS[p].tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: PROVIDERS[p].clientId(), client_secret: PROVIDERS[p].clientSecret(), ...params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error_description || body.error || `token endpoint ${res.status}`);
    err.code = body.error;
    throw err;
  }
  return body;
}

async function accessTokenFor(uid, p) {
  const snap = await store(uid).get();
  const conn = snap.exists ? snap.data()[p] : null;
  if (!conn?.refreshToken) throw new HttpsError("failed-precondition", `Connect your ${PROVIDERS[p].label} first.`);
  try {
    const t = await tokenRequest(p, {
      grant_type: "refresh_token",
      refresh_token: decrypt(conn.refreshToken),
      ...(p === "microsoft" ? { scope: PROVIDERS[p].scope, redirect_uri: redirectUri() } : {}),
    });
    if (t.refresh_token) await store(uid).set({ [p]: { refreshToken: encrypt(t.refresh_token) } }, { merge: true }); // Microsoft rotates
    return t.access_token;
  } catch (e) {
    if (e.code === "invalid_grant") {
      await store(uid).set({ [p]: FieldValue.delete() }, { merge: true });
      throw new HttpsError("failed-precondition", `Your ${PROVIDERS[p].label} connection expired or was removed. Connect it again.`);
    }
    logger.error("Token refresh failed", { uid, p, message: e.message });
    throw new HttpsError("unavailable", `${PROVIDERS[p].label} isn't responding. Try again shortly.`);
  }
}

// ---------- 1. start connection ----------
exports.calendarConnectStart = onCall({ region: REGION, secrets: SECRETS }, async (request) => {
  await loadCreds();
  const uid = needAuth(request);
  const p = request.data?.provider;
  if (!PROVIDERS[p]) throw new HttpsError("invalid-argument", "Choose Google or Microsoft.");
  if (!configured(p)) throw new HttpsError("failed-precondition", `${PROVIDERS[p].label} isn't set up for this app yet.`);
  const params = new URLSearchParams({
    client_id: PROVIDERS[p].clientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: PROVIDERS[p].scope,
    state: signState({ uid, p, t: Date.now(), n: crypto.randomBytes(8).toString("hex") }),
    ...(request.auth.token.email ? { login_hint: request.auth.token.email } : {}),
    ...PROVIDERS[p].extraAuth,
  });
  return { url: `${PROVIDERS[p].authUrl}?${params}` };
});

// ---------- 2. OAuth callback (https://chalanas.in/oauth/callback) ----------
exports.calendarOAuthCallback = onRequest({ region: REGION, secrets: SECRETS, invoker: "public" }, async (req, res) => {
  await loadCreds();
  res.set("Cache-Control", "no-store");
  const back = (q) => res.redirect(302, `${SITE_URL.value()}/dashboard.html#/profile?${q}`);
  const st = readState(req.query.state);
  if (!st) return back("calendar_error=expired");
  if (req.query.error) return back(`calendar_error=${encodeURIComponent(req.query.error === "access_denied" ? "denied" : "provider")}`);
  try {
    const t = await tokenRequest(st.p, {
      grant_type: "authorization_code", code: String(req.query.code || ""), redirect_uri: redirectUri(),
      ...(st.p === "microsoft" ? { scope: PROVIDERS.microsoft.scope } : {}),
    });
    if (!t.refresh_token) {
      logger.warn("No refresh token returned", { p: st.p });
      return back("calendar_error=no_offline");
    }
    let email = jwtEmail(t.id_token);
    if (st.p === "microsoft" && !email) {
      const me = await fetch("https://graph.microsoft.com/v1.0/me", { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json()).catch(() => ({}));
      email = me.mail || me.userPrincipalName || "";
    }
    await store(st.uid).set({
      [st.p]: { refreshToken: encrypt(t.refresh_token), email, connectedAt: FieldValue.serverTimestamp() },
    }, { merge: true });
    return back(`calendar_connected=${st.p}`);
  } catch (e) {
    logger.error("OAuth callback failed", { p: st.p, message: e.message });
    return back("calendar_error=exchange");
  }
});

// ---------- 3. status / disconnect ----------
exports.calendarStatus = onCall({ region: REGION, secrets: SECRETS }, async (request) => {
  await loadCreds();
  const uid = needAuth(request);
  const snap = await store(uid).get();
  const d = snap.exists ? snap.data() : {};
  const out = {};
  for (const p of Object.keys(PROVIDERS)) {
    out[p] = { available: configured(p), connected: Boolean(d[p]?.refreshToken), email: d[p]?.email || "" };
  }
  return out;
});

exports.calendarDisconnect = onCall({ region: REGION, secrets: SECRETS }, async (request) => {
  await loadCreds();
  const uid = needAuth(request);
  const p = request.data?.provider;
  if (!PROVIDERS[p]) throw new HttpsError("invalid-argument", "Unknown calendar.");
  const snap = await store(uid).get();
  const conn = snap.exists ? snap.data()[p] : null;
  if (conn?.refreshToken && p === "google") {
    // best effort: revoke at Google too
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: decrypt(conn.refreshToken) }),
    }).catch(() => {});
  }
  await store(uid).set({ [p]: FieldValue.delete() }, { merge: true });
  return { connected: false };
});

// ---------- 4. upcoming events from every connected calendar ----------
function normGoogle(e) {
  const allDay = Boolean(e.start?.date);
  return {
    id: e.id, provider: "google", title: e.summary || "(No title)",
    start: allDay ? e.start.date : e.start?.dateTime, end: allDay ? e.end?.date : e.end?.dateTime, allDay,
    location: e.location || "", link: e.htmlLink || "", meeting: e.hangoutLink || "",
    attendees: (e.attendees || []).map((a) => a.email).filter(Boolean).slice(0, 20),
  };
}
function normMicrosoft(e) {
  const iso = (x) => (x?.dateTime ? x.dateTime.replace(/(\.\d{3})\d*$/, "$1") + "Z" : null);
  return {
    id: e.id, provider: "microsoft", title: e.subject || "(No title)",
    start: e.isAllDay ? e.start?.dateTime?.slice(0, 10) : iso(e.start), end: e.isAllDay ? e.end?.dateTime?.slice(0, 10) : iso(e.end), allDay: Boolean(e.isAllDay),
    location: e.location?.displayName || "", link: e.webLink || "", meeting: e.onlineMeeting?.joinUrl || "",
    attendees: (e.attendees || []).map((a) => a.emailAddress?.address).filter(Boolean).slice(0, 20),
  };
}

exports.calendarEvents = onCall({ region: REGION, secrets: SECRETS }, async (request) => {
  await loadCreds();
  const uid = needAuth(request);
  const days = Math.min(Math.max(Number(request.data?.days) || 14, 1), 60);
  const back = Math.min(Math.max(Number(request.data?.back) || 0, 0), 31); // days before today, for KPI counts
  const from = new Date(Date.now() - back * 864e5), to = new Date(Date.now() + days * 864e5);
  const snap = await store(uid).get();
  const d = snap.exists ? snap.data() : {};
  const events = [], errors = {};

  await Promise.all(Object.keys(PROVIDERS).filter((p) => d[p]?.refreshToken).map(async (p) => {
    try {
      const token = await accessTokenFor(uid, p);
      if (p === "google") {
        const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" });
        const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { authorization: `Bearer ${token}` } });
        const b = await r.json();
        if (!r.ok) throw new Error(b.error?.message || r.status);
        (b.items || []).filter((e) => e.status !== "cancelled").forEach((e) => events.push(normGoogle(e)));
      } else {
        const q = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $orderby: "start/dateTime", $top: "250" });
        const r = await fetch(`https://graph.microsoft.com/v1.0/me/calendarView?${q}`, { headers: { authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC"' } });
        const b = await r.json();
        if (!r.ok) throw new Error(b.error?.message || r.status);
        (b.value || []).filter((e) => !e.isCancelled).forEach((e) => events.push(normMicrosoft(e)));
      }
    } catch (e) {
      errors[p] = e instanceof HttpsError ? e.message : `Couldn't load your ${PROVIDERS[p].label}. Try again shortly.`;
      if (!(e instanceof HttpsError)) logger.warn("Calendar fetch failed", { uid, p, message: e.message });
    }
  }));

  events.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return { events, errors };
});

// ---------- 5. schedule a meeting ----------
// data: { provider, title, startISO, endISO, attendees: [{email, name}], notes, online, contactId }
exports.calendarCreateEvent = onCall({ region: REGION, secrets: SECRETS }, async (request) => {
  await loadCreds();
  const uid = needAuth(request);
  const p = request.data?.provider;
  if (!PROVIDERS[p]) throw new HttpsError("invalid-argument", "Choose a connected calendar.");
  const title = String(request.data?.title || "").trim().slice(0, 300);
  const start = new Date(request.data?.startISO), end = new Date(request.data?.endISO);
  if (!title) throw new HttpsError("invalid-argument", "Add a title for the meeting.");
  if (isNaN(start) || isNaN(end) || end <= start) throw new HttpsError("invalid-argument", "Check the meeting date and time.");
  const attendees = (Array.isArray(request.data?.attendees) ? request.data.attendees : [])
    .filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a?.email || "")).slice(0, 50);
  const notes = String(request.data?.notes || "").slice(0, 8000);
  const online = Boolean(request.data?.online);
  const token = await accessTokenFor(uid, p);

  let created;
  if (p === "google") {
    const body = {
      summary: title, description: notes,
      start: { dateTime: start.toISOString(), timeZone: "UTC" }, end: { dateTime: end.toISOString(), timeZone: "UTC" },
      attendees: attendees.map((a) => ({ email: a.email, ...(a.name ? { displayName: a.name } : {}) })),
      ...(online ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
    };
    const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const b = await r.json();
    if (!r.ok) { logger.warn("Google create failed", { message: b.error?.message }); throw new HttpsError("internal", "Google Calendar didn't accept the meeting. Try again."); }
    created = normGoogle(b);
  } else {
    const body = {
      subject: title, body: { contentType: "Text", content: notes },
      start: { dateTime: start.toISOString().replace("Z", ""), timeZone: "UTC" }, end: { dateTime: end.toISOString().replace("Z", ""), timeZone: "UTC" },
      attendees: attendees.map((a) => ({ emailAddress: { address: a.email, name: a.name || a.email }, type: "required" })),
      ...(online ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}),
    };
    let r = await fetch("https://graph.microsoft.com/v1.0/me/events", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok && online) {
      // personal Outlook accounts can't create Teams meetings; retry without
      delete body.isOnlineMeeting; delete body.onlineMeetingProvider;
      r = await fetch("https://graph.microsoft.com/v1.0/me/events", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
      });
    }
    const b = await r.json();
    if (!r.ok) { logger.warn("Microsoft create failed", { message: b.error?.message }); throw new HttpsError("internal", "Outlook didn't accept the meeting. Try again."); }
    created = normMicrosoft(b);
  }

  // Remember the meeting against the contact in the user's workspace (server-side only).
  const contactId = String(request.data?.contactId || "");
  if (contactId) {
    const user = await db().doc(`users/${uid}`).get();
    const wid = user.exists ? user.data().workspaceId : null;
    if (wid) {
      await db().collection(`workspaces/${wid}/meetings`).add({
        contactId, title, start: start.toISOString(), end: end.toISOString(), provider: p,
        eventId: created.id, link: created.link, meeting: created.meeting, createdBy: uid, createdAt: FieldValue.serverTimestamp(),
      });
    }
  }
  return { event: created };
});
