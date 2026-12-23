// Chalanas Cloud Functions
// Subscribers are stored in Firestore (collection "subscribers") inside the chalanas-site project.
// Brevo is used only to deliver each email at send time; no contact list is kept in Brevo.

const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");

initializeApp();
const db = getFirestore();

const REGION = "asia-south1";
const { ENC_SECRET, integrations } = require("./shared");   // Brevo key is set in Settings → Integrations
// Settings. To change one, edit the default here (or override it in functions/.env) and redeploy.
const ADMIN_EMAILS = defineString("ADMIN_EMAILS", { default: "nav@wackowave.com,abhishek@chalanas.com" });
const SENDER_EMAIL = defineString("SENDER_EMAIL", { default: "abhishek@chalanas.in" });
const SENDER_NAME = defineString("SENDER_NAME", { default: "Chalanas" });
const REPLY_TO = defineString("REPLY_TO", { default: "aiagent@chalanas.com" });
const SITE_URL = defineString("SITE_URL", { default: "https://chalanas.in" });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const subscribers = db.collection("subscribers");
const campaigns = db.collection("campaigns");

const idFor = (email) => crypto.createHash("sha256").update(email).digest("hex").slice(0, 32);
const newToken = () => crypto.randomBytes(18).toString("base64url");
const clean = (v, max = 100) => String(v ?? "").trim().slice(0, max);

// ---------- access control ----------

function requireAdmin(request) {
  const token = request.auth?.token;
  const email = token?.email?.toLowerCase();
  const admins = ADMIN_EMAILS.value().split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!email || !admins.includes(email)) {
    throw new HttpsError("permission-denied", "This account can't manage subscribers or campaigns.");
  }
  if (!token.email_verified) {
    throw new HttpsError("permission-denied", "Sign in with Google to use the admin page.");
  }
  return email;
}

// ---------- subscribers ----------

// Adds or updates a batch of subscribers. Never resubscribes someone who unsubscribed,
// unless `resubscribe` is true (used only when the person opts in themselves).
async function upsertMany(rows, source, resubscribe = false) {
  const refs = rows.map((r) => subscribers.doc(idFor(r.email)));
  const existing = refs.length ? await db.getAll(...refs) : [];
  const batch = db.batch();
  const result = { added: 0, updated: 0, skippedUnsubscribed: 0 };

  rows.forEach((row, i) => {
    const snap = existing[i];
    const now = FieldValue.serverTimestamp();
    if (snap.exists) {
      const data = snap.data();
      if (data.status === "unsubscribed" && !resubscribe) { result.skippedUnsubscribed++; return; }
      batch.set(refs[i], {
        firstName: row.firstName || data.firstName || "",
        lastName: row.lastName || data.lastName || "",
        status: "subscribed",
        updatedAt: now,
      }, { merge: true });
      result.updated++;
    } else {
      batch.set(refs[i], {
        email: row.email,
        firstName: row.firstName || "",
        lastName: row.lastName || "",
        status: "subscribed",
        source,
        token: newToken(),
        createdAt: now,
        updatedAt: now,
      });
      result.added++;
    }
  });

  await batch.commit();
  return result;
}

// Called by the sign-up page when a new user ticks the newsletter box.
exports.subscribeNewsletter = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in before subscribing.");
  const email = request.auth.token.email?.toLowerCase();
  if (!email) throw new HttpsError("failed-precondition", "This account has no email address.");
  const [firstName = "", ...rest] = clean(request.data?.name || request.auth.token.name).split(/\s+/).filter(Boolean);
  await upsertMany([{ email, firstName, lastName: rest.join(" ") }], "signup", true);
  return { subscribed: true };
});

// Admin: import up to 500 rows per call from the uploaded CSV.
exports.importSubscribers = onCall({ region: REGION }, async (request) => {
  const admin = requireAdmin(request);
  if (request.data?.consent !== true) {
    throw new HttpsError("failed-precondition", "Confirm that everyone on the list agreed to receive emails.");
  }
  const raw = Array.isArray(request.data?.rows) ? request.data.rows : [];
  if (raw.length > 500) throw new HttpsError("invalid-argument", "Send at most 500 rows per request.");

  const seen = new Set();
  const rows = [];
  let invalid = 0;
  for (const r of raw) {
    const email = clean(r?.email, 254).toLowerCase();
    if (!EMAIL_RE.test(email)) { invalid++; continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    rows.push({ email, firstName: clean(r.firstName), lastName: clean(r.lastName) });
  }

  const result = await upsertMany(rows, "import");
  logger.info("Subscribers imported", { by: admin, ...result, invalid });
  return { ...result, invalid };
});

// Admin: counts and recent campaigns for the admin page.
exports.subscriberStats = onCall({ region: REGION }, async (request) => {
  requireAdmin(request);
  const [subscribed, unsubscribed, recent] = await Promise.all([
    subscribers.where("status", "==", "subscribed").count().get(),
    subscribers.where("status", "==", "unsubscribed").count().get(),
    campaigns.orderBy("createdAt", "desc").limit(8).get(),
  ]);
  return {
    subscribed: subscribed.data().count,
    unsubscribed: unsubscribed.data().count,
    campaigns: recent.docs.map((d) => {
      const c = d.data();
      return {
        subject: c.subject, status: c.status, sent: c.sent || 0, failed: c.failed || 0,
        createdAt: c.createdAt?.toDate().toISOString() || null, by: c.by,
      };
    }),
  };
});

// ---------- email building ----------

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function personalise(text, sub) {
  return text.replace(/\{\{\s*first_name\s*\}\}/gi, sub.firstName || "there");
}

function bodyToHtml(text) {
  return text
    .split(/\n{2,}/)
    .map((para) => {
      const html = escapeHtml(para.trim())
        .replace(/(https?:\/\/[^\s<]+?)([.,!?)]*)(?=\s|<|$)/g, '<a href="$1" style="color:#2A3570;">$1</a>$2')
        .replace(/\n/g, "<br>");
      return html ? `<p style="margin:0 0 16px;">${html}</p>` : "";
    })
    .join("");
}

function buildEmail({ subject, body, preheader }, sub, unsubUrl) {
  const text = personalise(body, sub);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#F2F3F7;">
<span style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader || "")}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F3F7;"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="background:#18214A;padding:24px 32px;border-radius:12px 12px 0 0;">
      <span style="font:700 26px/1 Arial,Helvetica,sans-serif;color:#ffffff;letter-spacing:-0.5px;">Chalanas</span>
      <div style="width:40px;height:4px;background:#E9A31B;border-radius:2px;margin-top:10px;"></div>
    </td></tr>
    <tr><td style="background:#ffffff;padding:32px;border-radius:0 0 12px 12px;font:16px/1.6 Arial,Helvetica,sans-serif;color:#18214A;">
      ${bodyToHtml(text)}
    </td></tr>
    <tr><td style="padding:20px 8px;font:12px/1.6 Arial,Helvetica,sans-serif;color:#5A6378;text-align:center;">
      You're receiving this because you subscribed to updates from Chalanas.<br>
      Chalanas · Gurugram, Haryana, India<br>
      <a href="${unsubUrl}" style="color:#5A6378;">Unsubscribe</a>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
  const plain = `${text}\n\n--\nChalanas, Gurugram, Haryana, India\nUnsubscribe: ${unsubUrl}`;
  return { html, plain };
}

async function sendViaBrevo(apiKey, to, subject, html, plain, unsubUrl, tag) {
  const payload = {
    sender: { name: SENDER_NAME.value(), email: SENDER_EMAIL.value() },
    replyTo: { email: REPLY_TO.value() },
    to: [{ email: to.email, ...(to.firstName ? { name: `${to.firstName} ${to.lastName || ""}`.trim() } : {}) }],
    subject,
    htmlContent: html,
    textContent: plain,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    tags: [tag],
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return true;
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    logger.warn("Brevo rejected an email", { status: res.status, body: (await res.text()).slice(0, 300) });
    return false;
  }
  return false;
}

const unsubLink = (id, token) => `${SITE_URL.value()}/unsubscribe?id=${id}&t=${token}`;

// Admin: send a test to yourself, or the campaign to every subscribed person.
exports.sendCampaign = onCall(
  { region: REGION, secrets: [ENC_SECRET], timeoutSeconds: 3600, memory: "512MiB" },
  async (request) => {
    const admin = requireAdmin(request);
    const subject = clean(request.data?.subject, 200);
    const body = String(request.data?.body ?? "").trim().slice(0, 50000);
    const preheader = clean(request.data?.preheader, 200);
    if (!subject || !body) throw new HttpsError("invalid-argument", "Add a subject and a message before sending.");

    const apiKey = (await integrations({ fresh: true })).brevoApiKey;
    if (!apiKey) throw new HttpsError("failed-precondition", "Add the Brevo API key in Settings → Integrations before sending.");
    const content = { subject, body, preheader };

    if (request.data?.test) {
      const me = { email: admin, firstName: (request.auth.token.name || "").split(" ")[0] };
      const { html, plain } = buildEmail(content, me, `${SITE_URL.value()}/unsubscribe?test=1`);
      const ok = await sendViaBrevo(apiKey, me, `[Test] ${subject}`, html, plain, `${SITE_URL.value()}/unsubscribe?test=1`, "test");
      if (!ok) throw new HttpsError("internal", "Brevo didn't accept the test email. Check the API key and sender.");
      return { test: true, sentTo: admin };
    }

    const campaignRef = campaigns.doc();
    await campaignRef.set({ subject, preheader, body, status: "sending", sent: 0, failed: 0, by: admin, createdAt: FieldValue.serverTimestamp() });
    const tag = `campaign-${campaignRef.id}`;

    let sent = 0, failed = 0, last = null;
    const PAGE = 400, CONCURRENCY = 8;
    for (;;) {
      let q = subscribers.where("status", "==", "subscribed").orderBy("__name__").limit(PAGE);
      if (last) q = q.startAfter(last);
      const page = await q.get();
      if (page.empty) break;
      last = page.docs[page.docs.length - 1];

      const queue = page.docs.slice();
      await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length) {
          const doc = queue.shift();
          const sub = doc.data();
          const url = unsubLink(doc.id, sub.token);
          const { html, plain } = buildEmail(content, sub, url);
          const ok = await sendViaBrevo(apiKey, sub, personalise(subject, sub), html, plain, url, tag);
          ok ? sent++ : failed++;
        }
      }));
      await campaignRef.update({ sent, failed });
    }

    await campaignRef.update({ status: "sent", sent, failed, finishedAt: FieldValue.serverTimestamp() });
    logger.info("Campaign sent", { id: campaignRef.id, by: admin, sent, failed });
    return { sent, failed };
  }
);

// ---------- unsubscribe ----------

function page(title, message, form = "") {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Chalanas</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F2F3F7;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#18214A}
main{max-width:440px;margin:24px;padding:36px;background:#fff;border-radius:14px}h1{margin:0 0 8px;font-size:26px}p{margin:0 0 20px;color:#5A6378}
button{height:48px;padding:0 22px;font-family:inherit;font-size:15px;font-weight:600;color:#fff;background:#18214A;border:0;border-radius:10px;cursor:pointer}
a{color:#2A3570}</style></head><body><main><h1>${title}</h1><p>${message}</p>${form}</main></body></html>`;
}

// GET shows a confirm button (so link scanners can't unsubscribe people by accident).
// POST unsubscribes — used by the button and by mail apps' one-click unsubscribe.
exports.unsubscribe = onRequest({ region: REGION, invoker: "public" }, async (req, res) => {
  res.set("Cache-Control", "no-store");
  // Outreach emails: ?o=<workspace>.<contact>&t=<token>
  if (req.query.o) {
    const o = String(req.query.o), t = String(req.query.t || "");
    if (req.method === "POST") {
      const email = await outreach.optOut(o, t);
      if (!email) { res.status(404).send(page("Link not recognised", "We couldn't find this email. You may already have opted out.")); return; }
      res.send(page("You won't hear from us again", `${escapeHtml(email)} has been removed and won't receive any more emails from us.`));
      return;
    }
    const email = await outreach.optOutEmail(o, t);
    if (!email) { res.status(404).send(page("Link not recognised", "We couldn't find this email. You may already have opted out.")); return; }
    res.send(page("Stop these emails?", `${escapeHtml(email)} won't receive any more emails from us.`,
      `<form method="post" action="/unsubscribe?o=${encodeURIComponent(o)}&t=${encodeURIComponent(t)}"><button type="submit">Stop emails</button></form>`));
    return;
  }
  const id = String(req.query.id || req.body?.id || "");
  const t = String(req.query.t || req.body?.t || "");

  if (req.query.test) {
    res.send(page("This was a test email", "Unsubscribe links work in real campaigns, not in test sends."));
    return;
  }
  if (!/^[a-f0-9]{32}$/.test(id) || !t) {
    res.status(400).send(page("Link not recognised", "This unsubscribe link is incomplete. Use the link from the bottom of your latest Chalanas email."));
    return;
  }

  const ref = subscribers.doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().token !== t) {
    res.status(404).send(page("Link not recognised", "We couldn't find this subscription. It may already have been removed."));
    return;
  }

  if (req.method === "POST") {
    await ref.update({ status: "unsubscribed", unsubscribedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    res.send(page("You're unsubscribed", `${escapeHtml(snap.data().email)} won't receive Chalanas emails any more.`));
    return;
  }

  if (snap.data().status === "unsubscribed") {
    res.send(page("Already unsubscribed", `${escapeHtml(snap.data().email)} isn't receiving Chalanas emails.`));
    return;
  }

  res.send(page(
    "Unsubscribe from Chalanas emails?",
    `${escapeHtml(snap.data().email)} will stop receiving newsletters and announcements.`,
    `<form method="post" action="/unsubscribe?id=${id}&t=${encodeURIComponent(t)}"><button type="submit">Unsubscribe</button></form>`
  ));
});

// ---------- Claude (bring your own API key) ----------
Object.assign(exports, require("./ai"));

// ---------- Scheduler: Google Calendar / Microsoft 365 ----------
Object.assign(exports, require("./calendar"));

// ---------- Settings → Integrations (Chalanas team) ----------
Object.assign(exports, require("./platform"));

// ---------- Radar ----------
Object.assign(exports, require("./radar"));

// ---------- Outreach: approved sequences, sent and followed up automatically ----------
const outreach = require("./outreach");
exports.outreachDraft = outreach.outreachDraft;
exports.outreachUpdate = outreach.outreachUpdate;
exports.outreachTick = outreach.outreachTick;
