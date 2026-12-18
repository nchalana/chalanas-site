// Claude for the CRM.
// - Customers bring their own Anthropic API key (billed to them).
// - The Chalanas team (CHALANAS_TEAM_EMAILS) uses Chalanas's own Anthropic account via Workload
//   Identity Federation, with daily caps. No API key is stored for that.
//
// Bring-your-own Claude API key.
// Each workspace saves its own Anthropic API key. The key is encrypted (AES-256-GCM) and stored in
// workspaces/{wid}/private/ai, which browsers can never read. Every AI request runs server-side with
// that workspace's key, so usage is billed to the customer's own Anthropic account.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString, defineInt } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");

const REGION = "asia-south1";
const AI_KEY_SECRET = defineSecret("AI_KEY_ENCRYPTION_SECRET");
const ANTHROPIC = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION = "2023-06-01";

const MODELS = {
  "claude-sonnet-5-5": "Claude Sonnet 5.5 (balanced)",
  "claude-opus-5-5": "Claude Opus 5.5 (most capable)",
  "claude-haiku-5-5": "Claude Haiku 5.5 (fastest, lowest cost)",
};
const DEFAULT_MODEL = "claude-sonnet-5-5";

// ---------- Chalanas team: Claude on Chalanas's own Anthropic account (Workload Identity Federation) ----------
// People listed here use AI without their own key; the cost goes to Chalanas's Anthropic account.
// Everyone else must connect their own key in Settings.
const TEAM_EMAILS = defineString("CHALANAS_TEAM_EMAILS", { default: "nav@wackowave.com,abhishek@chalanas.com" });
const WIF_RULE_ID = defineString("ANTHROPIC_FEDERATION_RULE_ID", { default: "fdrl_01DVXbqn6RqkwjttjSxzbhqs" });
const WIF_ORG_ID = defineString("ANTHROPIC_ORGANIZATION_ID", { default: "fa1a2888-3c02-80f0-8000-064db60b9d0a" });
const WIF_SERVICE_ACCOUNT_ID = defineString("ANTHROPIC_SERVICE_ACCOUNT_ID", { default: "svac_015pvwY1QTbpgzvtR7fuQaWT" });
const WIF_WORKSPACE_ID = defineString("ANTHROPIC_WORKSPACE_ID", { default: "wrkspc_017BqVxAxQuv2oC1H6VF5zqS" });
// Daily safety caps for the Chalanas-paid connection (all team members combined, reset at midnight UTC).
const TEAM_DAILY_REQUESTS = defineInt("TEAM_AI_DAILY_REQUEST_CAP", { default: 300 });
const TEAM_DAILY_TOKENS = defineInt("TEAM_AI_DAILY_TOKEN_CAP", { default: 1500000 });
const WIF_API_VERSION = "2026-10-21";

function isTeam(request) {
  const t = request.auth?.token;
  const email = t?.email?.toLowerCase();
  if (!email || !t.email_verified) return false;
  return TEAM_EMAILS.value().split(",").map((s) => s.trim().toLowerCase()).includes(email);
}

let cachedToken = null; // { token, expiresAt }
async function teamAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  // 1. Google-signed identity token for this function's service account
  const idRes = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity" +
      "?audience=" + encodeURIComponent("https://api.anthropic.com") + "&format=full",
    { headers: { "Metadata-Flavor": "Google" } }
  );
  if (!idRes.ok) throw new Error(`metadata server returned ${idRes.status}`);
  const jwt = (await idRes.text()).trim();
  // 2. Exchange it for a short-lived Anthropic access token
  const tokRes = await fetch(`${ANTHROPIC}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
      federation_rule_id: WIF_RULE_ID.value(),
      organization_id: WIF_ORG_ID.value(),
      service_account_id: WIF_SERVICE_ACCOUNT_ID.value(),
      workspace_id: WIF_WORKSPACE_ID.value(),
    }),
  });
  const body = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !body.access_token) {
    logger.error("Anthropic token exchange failed", { status: tokRes.status, error: body?.error });
    throw new Error("token exchange failed");
  }
  cachedToken = { token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3000) * 1000 };
  return cachedToken.token;
}

const today = () => new Date().toISOString().slice(0, 10);
const teamUsageRef = () => db().doc(`platform/teamAiUsage-${today()}`);
async function checkTeamCap() {
  const snap = await teamUsageRef().get();
  const d = snap.exists ? snap.data() : {};
  if ((d.requests || 0) >= TEAM_DAILY_REQUESTS.value() || (d.inputTokens || 0) + (d.outputTokens || 0) >= TEAM_DAILY_TOKENS.value()) {
    throw new HttpsError("resource-exhausted", "Today's AI limit for the Chalanas team has been reached. It resets at 5:30 am IST.");
  }
}

const db = () => getFirestore();

// ---------- encryption ----------
function cipherKey() {
  return crypto.createHash("sha256").update(AI_KEY_SECRET.value()).digest();
}
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cipherKey(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}
function decrypt(blob) {
  const [iv, tag, data] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", cipherKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}

// ---------- access ----------
async function workspaceFor(request, { ownerOnly = false } = {}) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const uid = request.auth.uid;
  const user = await db().doc(`users/${uid}`).get();
  const wid = user.exists ? user.data().workspaceId : null;
  if (!wid) throw new HttpsError("failed-precondition", "Your workspace isn't set up yet. Reload the app.");
  const ws = await db().doc(`workspaces/${wid}`).get();
  const members = ws.exists ? ws.data().members || {} : {};
  if (!(uid in members)) throw new HttpsError("permission-denied", "You're not a member of this workspace.");
  if (ownerOnly && ws.data().ownerUid !== uid) {
    throw new HttpsError("permission-denied", "Only the workspace owner can change the Claude API key.");
  }
  return { wid, uid, ref: db().doc(`workspaces/${wid}/private/ai`) };
}

async function anthropic(path, apiKey, init = {}) {
  return fetch(`${ANTHROPIC}${path}`, {
    ...init,
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
}

function explain(status, body) {
  const msg = body?.error?.message || "";
  if (status === 401) return "Anthropic rejected this API key. Check it was copied in full and hasn't been revoked.";
  if (status === 403) return "This API key doesn't have permission for that request.";
  if (status === 429) return "Your Anthropic account hit its rate or spend limit. Try again shortly or raise the limit in the Anthropic Console.";
  if (status === 400 && /credit|billing/i.test(msg)) return "Your Anthropic account is out of credit. Add credit in the Anthropic Console.";
  if (status === 529 || status >= 500) return "Anthropic is busy right now. Try again in a minute.";
  return msg || `Anthropic returned an error (${status}).`;
}

// ---------- functions ----------

// Save (or replace) the workspace's Claude API key. The key is checked with Anthropic before saving.
exports.saveAiKey = onCall({ region: REGION, secrets: [AI_KEY_SECRET] }, async (request) => {
  const { ref, uid } = await workspaceFor(request, { ownerOnly: true });
  const apiKey = String(request.data?.apiKey || "").trim();
  const model = MODELS[request.data?.model] ? request.data.model : DEFAULT_MODEL;
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(apiKey)) {
    throw new HttpsError("invalid-argument", "That doesn't look like a Claude API key. It should start with sk-ant-.");
  }

  const check = await anthropic("/models?limit=1", apiKey, { method: "GET" });
  if (!check.ok) {
    const body = await check.json().catch(() => ({}));
    throw new HttpsError("failed-precondition", explain(check.status, body));
  }

  await ref.set({
    encryptedKey: encrypt(apiKey),
    last4: apiKey.slice(-4),
    model,
    connectedBy: uid,
    connectedAt: FieldValue.serverTimestamp(),
    inputTokens: FieldValue.increment(0),
    outputTokens: FieldValue.increment(0),
    requests: FieldValue.increment(0),
  }, { merge: true });

  return { connected: true, last4: apiKey.slice(-4), model };
});

// Change only the default model.
exports.setAiModel = onCall({ region: REGION }, async (request) => {
  const { ref } = await workspaceFor(request, { ownerOnly: true });
  const model = request.data?.model;
  if (!MODELS[model]) throw new HttpsError("invalid-argument", "Choose one of the listed models.");
  const snap = await ref.get();
  if (!isTeam(request) && (!snap.exists || !snap.data().encryptedKey)) throw new HttpsError("failed-precondition", "Connect a Claude API key first.");
  await ref.set({ model }, { merge: true });
  return { model };
});

// Status for the Settings page. Never returns the key itself.
exports.aiKeyStatus = onCall({ region: REGION }, async (request) => {
  const { ref } = await workspaceFor(request);
  const snap = await ref.get();
  const d = snap.exists ? snap.data() : {};
  const managed = isTeam(request);
  return {
    managed,
    connected: managed || Boolean(d.encryptedKey),
    last4: d.last4 || null,
    model: d.model || DEFAULT_MODEL,
    models: MODELS,
    usage: { inputTokens: d.inputTokens || 0, outputTokens: d.outputTokens || 0, requests: d.requests || 0 },
    connectedAt: d.connectedAt?.toDate().toISOString() || null,
  };
});

// Remove the key.
exports.removeAiKey = onCall({ region: REGION }, async (request) => {
  const { ref } = await workspaceFor(request, { ownerOnly: true });
  await ref.set({
    encryptedKey: FieldValue.delete(), last4: FieldValue.delete(), connectedAt: FieldValue.delete(), connectedBy: FieldValue.delete(),
  }, { merge: true });
  return { connected: false };
});

// Run a Claude request with the workspace's own key.
// data: { prompt: string, system?: string, maxTokens?: number, model?: string }
exports.aiComplete = onCall(
  { region: REGION, secrets: [AI_KEY_SECRET], timeoutSeconds: 300 },
  async (request) => {
    const { ref, wid } = await workspaceFor(request);
    const snap = await ref.get();
    const d = snap.exists ? snap.data() : {};
    const team = isTeam(request);
    if (!team && !d.encryptedKey) {
      throw new HttpsError("failed-precondition", "Connect your Claude API key in Settings to use AI features.");
    }

    const prompt = String(request.data?.prompt || "").trim().slice(0, 100000);
    if (!prompt) throw new HttpsError("invalid-argument", "Write a prompt first.");
    const system = String(request.data?.system || "").slice(0, 20000);
    const maxTokens = Math.min(Math.max(Number(request.data?.maxTokens) || 1024, 1), 8192);
    const model = MODELS[request.data?.model] ? request.data.model : d.model || DEFAULT_MODEL;

    const payload = JSON.stringify({
      model,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: prompt }],
    });

    let res;
    if (team) {
      // Chalanas team: billed to Chalanas's Anthropic account through Workload Identity Federation.
      await checkTeamCap();
      let token;
      try { token = await teamAccessToken(); }
      catch { throw new HttpsError("unavailable", "The Chalanas Claude connection isn't working right now. Try again shortly."); }
      res = await fetch(`${ANTHROPIC}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "anthropic-version": WIF_API_VERSION, "content-type": "application/json" },
        body: payload,
      });
      if (res.status === 401) { cachedToken = null; }
    } else {
      // Customers: billed to their own Anthropic account.
      let apiKey;
      try { apiKey = decrypt(d.encryptedKey); }
      catch { throw new HttpsError("failed-precondition", "The saved key can't be read. Connect your Claude API key again in Settings."); }
      res = await anthropic("/messages", apiKey, { method: "POST", body: payload });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      logger.warn("Claude request failed", { wid, status: res.status });
      throw new HttpsError(res.status === 429 ? "resource-exhausted" : "failed-precondition", explain(res.status, body));
    }

    const text = (body.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    const usage = { inputTokens: body.usage?.input_tokens || 0, outputTokens: body.usage?.output_tokens || 0 };
    const inc = {
      inputTokens: FieldValue.increment(usage.inputTokens),
      outputTokens: FieldValue.increment(usage.outputTokens),
      requests: FieldValue.increment(1),
    };
    await ref.set({ ...inc, lastUsedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (team) await teamUsageRef().set(inc, { merge: true });
    return { text, model: body.model || model, usage, stopReason: body.stop_reason, billedTo: team ? "chalanas" : "workspace" };
  }
);
