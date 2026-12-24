const MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-3.5-flash-lite",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-2.5-flash-lite"
].filter(Boolean);

const PRICES = { guide: 0.1, course: 0.25, speaking: 0.15 };

async function verifyPayment(type, paymentId) {
  const piKey = process.env.piApiKey || process.env.PI_API_KEY;
  if (!piKey) return "piApiKey is missing in Vercel";
  if (!paymentId || !PRICES[type]) return "payment required";
  try {
    const r = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Key ${piKey}` }
    });
    if (!r.ok) return "payment not found";
    const p = await r.json();
    const ok =
      p && p.status &&
      p.status.developer_completed === true &&
      !p.status.cancelled &&
      !p.status.user_cancelled &&
      p.metadata && p.metadata.item === type &&
      Number(p.amount) >= PRICES[type] - 1e-9;
    return ok ? null : "payment not valid for this product";
  } catch (e) {
    return "payment check failed";
  }
}

async function askGemini(apiKey, parts) {
  let lastError = "no model answered";
  for (const model of MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
          })
        }
      );
      const data = await r.json();
      if (!r.ok) {
        lastError = `${model}: ${data?.error?.message || r.status}`;
        continue;
      }
      const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
      if (text) return { text };
      lastError = `${model}: empty answer`;
    } catch (e) {
      lastError = `${model}: ${e.message}`;
    }
  }
  return { error: lastError };
}

function parseJson(t) {
  try { return JSON.parse(t); } catch (_) {}
  const m = String(t).match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let body = {};
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  } catch (_) {
    return res.status(400).json({ error: "Invalid JSON" });
  }

  const payError = await verifyPayment("speaking", body.paymentId);
  if (payError) {
    return res.status(402).json({ error: payError });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel" });
  }

  const target = String(body.target || "").trim().slice(0, 200);
  const audio = String(body.audio || "");
  if (!target || audio.length < 1000) {
    return res.status(400).json({ error: "target and audio are required" });
  }
  if (audio.length > 3000000) {
    return res.status(413).json({ error: "Recording is too long" });
  }

  const prompt = [
    "You are an English pronunciation coach for Arabic speakers.",
    `The student tried to say this sentence: "${target}"`,
    "Listen to the attached audio and compare what you hear with the sentence.",
    "If the audio is silent, unclear, or not English, give score 0 and say so.",
    "Return ONLY a JSON object:",
    '{"heard":"what you actually heard, in English","score":0-100 integer,"feedbackAr":"one or two short Arabic sentences about how well they did","tipAr":"one short Arabic tip about the hardest sound or word"}'
  ].join("\n");

  const result = await askGemini(apiKey, [
    { text: prompt },
    { inline_data: { mime_type: "audio/wav", data: audio } }
  ]);
  if (result.error) {
    return res.status(502).json({ error: result.error });
  }

  const p = parseJson(result.text);
  if (!p || p.score === undefined) {
    return res.status(502).json({ error: "Bad answer format from Gemini" });
  }

  return res.status(200).json({
    heard: String(p.heard || "").trim(),
    score: Math.max(0, Math.min(100, Math.round(Number(p.score) || 0))),
    feedbackAr: String(p.feedbackAr || "").trim(),
    tipAr: String(p.tipAr || "").trim()
  });
}
