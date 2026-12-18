// Settings → Claude API key, and the "Try it" box. The Claude engine itself lives in claude.js.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { FieldValue } = require("firebase-admin/firestore");
const { AI_KEY_SECRET, MODELS, DEFAULT_MODEL, workspaceFor, encrypt, anthropic, explain, runClaude, isTeam } = require("./claude");

const REGION = "asia-south1";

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


// Run a Claude request (Settings → Try it).
// data: { prompt: string, system?: string, maxTokens?: number, model?: string }
exports.aiComplete = onCall(
  { region: REGION, secrets: [AI_KEY_SECRET], timeoutSeconds: 300 },
  async (request) => runClaude(request, request.data || {})
);
