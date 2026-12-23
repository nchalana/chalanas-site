// Outreach: Radar prospects → AI-written email sequence → one-click approval → automatic sending and follow-ups.
//
// workspaces/{wid}/outreach/{contactId}   one sequence per contact (first email + 2 follow-ups), read by members, written only here
// outreachQueue/{wid_contactId}           the next step due to send: { wid, oid, dueAt } (top-level so one index serves every workspace)
// workspaces/{wid}.outreach               settings set by the owner on the Outreach page: sender, signature, address, daily limit, on/off
//
// Nothing is sent until the owner switches sending on, and each sequence's first email waits for approval.
// Follow-ups go out on their own and stop when the person replies (marked on the Outreach page) or opts out.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ENC_SECRET, integrations } = require("./shared");
const { runClaude, workspaceFor } = require("./claude");

const REGION = "asia-south1";
const SITE = "https://chalanas.in";
const db = () => getFirestore();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clip = (v, n) => String(v ?? "").replace(/\r/g, "").trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function adminOf(request) {
  const w = await workspaceFor(request);
  const ws = (await db().doc(`workspaces/${w.wid}`).get()).data() || {};
  if (!["owner", "admin"].includes(ws.members?.[w.uid])) throw new HttpsError("permission-denied", "Only workspace admins can manage outreach.");
  return { ...w, ws };
}

// ---------- business hours: send only 9:30–17:30, Monday to Friday, in the recipient's country ----------
const UTC_OFFSET = { india: 5.5, "united arab emirates": 4, oman: 4, "saudi arabia": 3, qatar: 3, kuwait: 3, bahrain: 3, egypt: 2,
  singapore: 8, malaysia: 8, china: 8, japan: 9, "south korea": 9, thailand: 7, vietnam: 7, indonesia: 7, bangladesh: 6,
  "united kingdom": 0, ireland: 0, germany: 1, france: 1, denmark: 1, sweden: 1, spain: 1, italy: 1, "united states": -5, canada: -5, mexico: -6 };
const offsetOf = (country) => UTC_OFFSET[String(country || "").toLowerCase()] ?? 5.5;
function inWindow(t, country) {
  const local = new Date(t + offsetOf(country) * 3600e3);
  const day = local.getUTCDay(), mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  return day >= 1 && day <= 5 && mins >= 570 && mins <= 1050;
}
/** The next moment inside the window, at or after t. */
function nextWindow(t, country) {
  for (let i = 0; i < 24 * 4 * 8; i++, t += 15 * 60e3) if (inWindow(t, country)) return t;
  return t;
}
/** t plus n working days, then into the window. */
function addWorkDays(t, n, country) {
  let d = t;
  while (n > 0) { d += 864e5; const day = new Date(d + offsetOf(country) * 3600e3).getUTCDay(); if (day >= 1 && day <= 5) n--; }
  return nextWindow(d, country);
}

// ---------- 1. Draft: Claude writes a 3-step sequence per contact ----------
const SYSTEM = `You write short, specific B2B cold emails for a consultancy. They go to business owners and senior decision-makers.
Rules:
- Plain text. No markdown, no emojis, no exclamation marks, no buzzwords ("synergy", "leverage", "revolutionise").
- First email under 110 words, follow-ups under 70. One clear ask: a 20-minute call.
- Use only the facts given. Never invent results, clients, numbers or personal details. If nothing specific is known about the company, say less, not more.
- Don't start with "I hope this email finds you well" or similar. Start with something about their company or role.
- Don't include a signature, sign-off name, unsubscribe line or links other than the booking link placeholder: those are added automatically.
- Reply with JSON only.`;

function draftPrompt({ contact, company, profile, settings }) {
  const notes = clip(company?.notes, 1500);
  return `Seller: ${settings.senderName || "Chalanas"} (Chalanas). What the seller offers: ${profile.offer || "strategy, consulting and growth services"}.
${profile.qualifiers ? `The seller's ideal client: ${profile.qualifiers}\n` : ""}
Recipient: ${contact.name}${contact.title ? `, ${contact.title}` : ""}, at ${company?.name || contact.companyName || "their company"}${company?.industry ? ` (${company.industry})` : ""}${[company?.city, company?.country].filter(Boolean).length ? `, ${[company.city, company.country].filter(Boolean).join(", ")}` : ""}.
${notes ? `What we know about the company:\n${notes}\n` : ""}
${settings.bookingUrl ? "End the first email by offering a time to talk, using the placeholder {{booking_link}} once." : "End the first email by asking if they'd be open to a 20-minute call."}

Write three emails: the first one, a follow-up for 3 working days later if there's no reply (adds one new, useful point), and a last short one 7 working days later (polite, easy to say no).
Return JSON: {"steps": [{"subject": "", "body": ""}, {"subject": "", "body": ""}, {"subject": "", "body": ""}]}
Follow-ups reply in the same thread, so their subject is "Re: " plus the first subject.`;
}

exports.outreachDraft = onCall({ region: REGION, secrets: [ENC_SECRET], timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const { wid, ws } = await adminOf(request);
  let ids = (Array.isArray(request.data?.contactIds) ? request.data.contactIds : []).map(String).slice(0, 10);
  const settings = ws.outreach || {};
  const profile = ws.radarProfile || {};
  const col = db().collection(`workspaces/${wid}/outreach`);

  // No contacts given: pick the next prospects with an email and no sequence yet, Radar finds first.
  if (!ids.length) {
    const [cts, existing, cos] = await Promise.all([
      db().collection(`workspaces/${wid}/contacts`).where("status", "==", "prospect").get(),
      col.select().get(),
      db().collection(`workspaces/${wid}/companies`).where("source", "==", "radar").select("radar").get(),
    ]);
    const have = new Set(existing.docs.map((d) => d.id));
    const fit = new Map(cos.docs.map((d) => [d.id, d.get("radar")?.fitScore ?? 0]));
    ids = cts.docs.filter((d) => EMAIL_RE.test(d.get("email") || "") && !have.has(d.id) && !d.get("doNotEmail"))
      .sort((a, b) => (fit.get(b.get("companyId")) ?? -1) - (fit.get(a.get("companyId")) ?? -1))
      .slice(0, 10).map((d) => d.id);
    if (!ids.length) return { drafted: 0, skipped: [], note: "Every prospect with an email already has a sequence." };
  }

  let drafted = 0; const skipped = [];
  for (const id of ids) {
    const [cSnap, oSnap] = await Promise.all([db().doc(`workspaces/${wid}/contacts/${id}`).get(), col.doc(id).get()]);
    const contact = cSnap.data();
    if (!contact) { skipped.push({ id, reason: "not found" }); continue; }
    if (!EMAIL_RE.test(contact.email || "")) { skipped.push({ id, reason: "no email" }); continue; }
    if (contact.doNotEmail) { skipped.push({ id, reason: "opted out" }); continue; }
    if (oSnap.exists && oSnap.get("status") !== "draft") { skipped.push({ id, reason: "already running" }); continue; }
    const company = contact.companyId ? (await db().doc(`workspaces/${wid}/companies/${contact.companyId}`).get()).data() : null;
    let steps = null;
    try {
      const r = await runClaude(request, { system: SYSTEM, prompt: draftPrompt({ contact, company, profile, settings }), maxTokens: 1500 });
      const m = String(r.text).match(/\{[\s\S]*\}/);
      steps = m ? JSON.parse(m[0]).steps : null;
    } catch (e) {
      if (e instanceof HttpsError) throw e;
      logger.warn("Outreach draft failed", { wid, id, message: e.message });
    }
    if (!Array.isArray(steps) || steps.length < 1 || !steps[0]?.subject || !steps[0]?.body) { skipped.push({ id, reason: "couldn't write it" }); continue; }
    const delays = [0, 3, 7];
    await col.doc(id).set({
      contactId: id, companyId: contact.companyId || "", companyName: clip(contact.companyName || company?.name, 120),
      name: clip(contact.name, 120), title: clip(contact.title, 120), email: contact.email.toLowerCase(), country: clip(contact.country || company?.country, 60),
      steps: steps.slice(0, 3).map((s, i) => ({ subject: clip(s.subject, 160), body: clip(s.body, 3000), afterDays: delays[i], status: "draft" })),
      status: "draft", token: crypto.randomBytes(12).toString("base64url"),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    drafted++;
  }
  return { drafted, skipped };
});

// ---------- 2. Approve, edit, skip, stop ----------
// data: { action: "approve" | "edit" | "skip" | "stop" | "replied", ids?: [], id?, steps?: [{subject, body}] }
exports.outreachUpdate = onCall({ region: REGION }, async (request) => {
  const { wid, uid } = await adminOf(request);
  const action = String(request.data?.action || "");
  const col = db().collection(`workspaces/${wid}/outreach`);
  const queue = db().collection("outreachQueue");
  const ids = (Array.isArray(request.data?.ids) ? request.data.ids : [request.data?.id]).filter(Boolean).map(String).slice(0, 100);
  if (!ids.length) throw new HttpsError("invalid-argument", "Choose an email first.");
  let done = 0;
  for (const id of ids) {
    const ref = col.doc(id), snap = await ref.get();
    if (!snap.exists) continue;
    const o = snap.data();
    if (action === "edit") {
      if (o.status !== "draft" && o.status !== "approved") throw new HttpsError("failed-precondition", "This sequence has started, so it can't be edited.");
      const steps = (Array.isArray(request.data?.steps) ? request.data.steps : []).slice(0, 3);
      if (!steps.length || !clip(steps[0].subject, 160) || !clip(steps[0].body, 3000)) throw new HttpsError("invalid-argument", "The first email needs a subject and a message.");
      await ref.update({ steps: o.steps.map((s, i) => (steps[i] ? { ...s, subject: clip(steps[i].subject, 160), body: clip(steps[i].body, 3000) } : s)), updatedAt: FieldValue.serverTimestamp() });
    } else if (action === "approve") {
      if (o.status !== "draft") continue;
      await ref.update({ status: "approved", approvedAt: FieldValue.serverTimestamp(), approvedBy: uid, step: 0, updatedAt: FieldValue.serverTimestamp() });
      await queue.doc(`${wid}_${id}`).set({ wid, oid: id, dueAt: nextWindow(Date.now(), o.country) });
    } else if (action === "skip") {
      if (o.status !== "draft") continue;
      await ref.delete();
    } else if (action === "stop" || action === "replied") {
      await ref.update({ status: action === "replied" ? "replied" : "stopped", [`${action}At`]: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      await queue.doc(`${wid}_${id}`).delete();
    } else throw new HttpsError("invalid-argument", "Unknown action.");
    done++;
  }
  return { done };
});

// ---------- 3. Send what's due, every 10 minutes ----------
function render(o, step, settings, wid) {
  const optOut = `${SITE}/unsubscribe?o=${encodeURIComponent(`${wid}.${o.contactId}`)}&t=${encodeURIComponent(o.token)}`;
  const body = step.body.replace(/\{\{booking_link\}\}/g, settings.bookingUrl || "").trim();
  const sig = [settings.senderName, settings.signature].filter(Boolean).join("\n");
  const foot = [settings.address, `Don't want these emails? ${optOut}`].filter(Boolean).join("\n");
  const text = `${body}\n\n${sig}\n\n--\n${foot}`;
  const para = (t) => esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>");
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#1d2433">${para(body)}<br><br>${para(sig)}`
    + `<p style="margin-top:24px;font-size:12px;color:#6b7280">${settings.address ? esc(settings.address) + "<br>" : ""}Don't want these emails? <a href="${optOut}" style="color:#6b7280">Opt out</a></p></div>`;
  return { text, html, optOut };
}

async function sendOne(apiKey, o, step, settings, wid, stepIndex) {
  const { text, html, optOut } = render(o, step, settings, wid);
  const payload = {
    sender: { name: settings.senderName || "Chalanas", email: settings.senderEmail },
    replyTo: { email: settings.senderEmail, name: settings.senderName || "Chalanas" },
    to: [{ email: o.email, name: o.name }],
    subject: step.subject, htmlContent: html, textContent: text,
    headers: { "List-Unsubscribe": `<${optOut}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      ...(stepIndex > 0 && o.messageId ? { "In-Reply-To": o.messageId, References: o.messageId } : {}) },
    tags: ["outreach"],
  };
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.message || `Brevo returned ${r.status}`);
  return b.messageId || "";
}

const today = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);

exports.outreachTick = onSchedule({ schedule: "every 10 minutes", region: REGION, secrets: [ENC_SECRET], timeoutSeconds: 540, memory: "512MiB" }, async () => {
  const due = await db().collection("outreachQueue").where("dueAt", "<=", Date.now()).orderBy("dueAt").limit(60).get();
  if (due.empty) return;
  const apiKey = (await integrations()).brevoApiKey;
  if (!apiKey) { logger.warn("Outreach waiting: no Brevo key in Settings → Integrations"); return; }
  const wsCache = new Map();
  for (const q of due.docs) {
    const { wid, oid } = q.data();
    if (!wsCache.has(wid)) wsCache.set(wid, (await db().doc(`workspaces/${wid}`).get()).data() || {});
    const settings = wsCache.get(wid).outreach || {};
    if (!settings.enabled || !EMAIL_RE.test(settings.senderEmail || "")) continue; // paused: stays queued
    const ref = db().doc(`workspaces/${wid}/outreach/${oid}`), snap = await ref.get();
    if (!snap.exists) { await q.ref.delete(); continue; }
    const o = snap.data();
    if (!["approved", "active"].includes(o.status)) { await q.ref.delete(); continue; }
    if (!inWindow(Date.now(), o.country)) { await q.ref.update({ dueAt: nextWindow(Date.now(), o.country) }); continue; }
    const contact = (await db().doc(`workspaces/${wid}/contacts/${oid}`).get()).data();
    if (!contact || contact.doNotEmail) { await ref.update({ status: "stopped", stopReason: "opted out" }); await q.ref.delete(); continue; }

    // daily limit per workspace, so a new sending domain warms up gently
    const statsRef = db().doc(`workspaces/${wid}/private/outreachStats`);
    const stats = (await statsRef.get()).data() || {};
    const sentToday = stats.day === today() ? stats.sent || 0 : 0;
    if (sentToday >= (Number(settings.dailyLimit) || 30)) continue;

    const i = Number(o.step) || 0, step = o.steps?.[i];
    if (!step) { await ref.update({ status: "done" }); await q.ref.delete(); continue; }
    try {
      const messageId = await sendOne(apiKey, o, step, settings, wid, i);
      const steps = o.steps.map((s, j) => (j === i ? { ...s, status: "sent", sentAt: Date.now() } : s));
      const next = o.steps[i + 1];
      await ref.update({ steps, step: i + 1, status: next ? "active" : "done", lastSentAt: Date.now(), ...(i === 0 ? { messageId, firstSentAt: Date.now() } : {}), updatedAt: FieldValue.serverTimestamp() });
      if (next) await q.ref.set({ wid, oid, dueAt: addWorkDays(Date.now(), next.afterDays - (o.steps[i].afterDays || 0), o.country) });
      else await q.ref.delete();
      await statsRef.set({ day: today(), sent: sentToday + 1 }, { merge: true });
      wsCache.get(wid).sentToday = sentToday + 1;
    } catch (e) {
      logger.warn("Outreach send failed", { wid, oid, message: e.message });
      const steps = o.steps.map((s, j) => (j === i ? { ...s, status: "failed", error: clip(e.message, 200) } : s));
      await ref.update({ steps, status: "failed", updatedAt: FieldValue.serverTimestamp() });
      await q.ref.delete();
    }
  }
});

// ---------- 4. Opt-out, from the link at the bottom of every email (handled by /unsubscribe) ----------
async function optOut(o, t) {
  const [wid, oid] = String(o).split(".");
  if (!wid || !oid) return null;
  const ref = db().doc(`workspaces/${wid}/outreach/${oid}`), snap = await ref.get();
  if (!snap.exists || snap.get("token") !== t) return null;
  await ref.update({ status: "optedOut", optedOutAt: FieldValue.serverTimestamp() });
  await db().doc(`outreachQueue/${wid}_${oid}`).delete();
  await db().doc(`workspaces/${wid}/contacts/${oid}`).set({ doNotEmail: true }, { merge: true });
  return snap.get("email");
}
async function optOutEmail(o, t) {
  const [wid, oid] = String(o).split(".");
  if (!wid || !oid) return null;
  const snap = await db().doc(`workspaces/${wid}/outreach/${oid}`).get();
  return snap.exists && snap.get("token") === t ? snap.get("email") : null;
}

module.exports = { outreachDraft: exports.outreachDraft, outreachUpdate: exports.outreachUpdate, outreachTick: exports.outreachTick, optOut, optOutEmail };
