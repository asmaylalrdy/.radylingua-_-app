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

async function askGemini(apiKey, prompt) {
  let lastError = "no model answered";
  for (const model of MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.8 }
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

const S = v => String(v || "").trim();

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

  const type = body.type;
  if (!PRICES[type]) {
    return res.status(400).json({ error: "Unknown product" });
  }

  const payError = await verifyPayment(type, body.paymentId);
  if (payError) {
    return res.status(402).json({ error: payError });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel" });
  }

  const n = Math.max(1, parseInt(body.n, 10) || 1);
  const title = S(body.title).slice(0, 80);
  const common = "Use simple natural English and accurate Arabic translations. Do not mention money amounts or currency symbols. Return ONLY JSON.";
  let prompt = "";

  if (type === "guide") {
    prompt = [
      `Write chapter ${n} of an English conversation guide for Arabic speakers. Topic: ${title}.`,
      common,
      '{"title":"Arabic chapter title","intro":"1-2 Arabic sentences","dialogue":[{"speaker":"A","en":"","ar":""}],"phrases":[{"en":"","ar":""}],"tip":"short Arabic tip"}',
      'The dialogue has exactly 8 lines alternating between speakers "A" and "B". The phrases list has exactly 6 useful phrases for this topic.'
    ].join("\n");
  } else if (type === "course") {
    prompt = [
      `Create unit ${n} of an English course for Arabic speakers. Level: intermediate. Theme: ${title}.`,
      common,
      "Give exactly 5 vocabulary items with one English example sentence each and the Arabic translation of the sentence.",
      "Add a quiz: one Arabic question asking the Arabic meaning of one English word from the unit, with 3 Arabic options. The answer must equal one of the options exactly.",
      '{"title":"Arabic unit title","items":[{"en":"","ar":"","ex":"","exAr":""}],"quiz":{"q":"","options":["","",""],"answer":""}}'
    ].join("\n");
  } else {
    prompt = [
      `Create pronunciation practice set ${n} for Arabic speakers learning English. Theme: ${title}.`,
      common,
      "Give exactly 5 short sentences (4 to 9 words each), useful in daily life, with Arabic translation.",
      '{"title":"Arabic set title","sentences":[{"en":"","ar":""}]}'
    ].join("\n");
  }

  const result = await askGemini(apiKey, prompt);
  if (result.error) {
    return res.status(502).json({ error: result.error });
  }
  const p = parseJson(result.text);
  if (!p) {
    return res.status(502).json({ error: "Bad answer format from Gemini" });
  }

  if (type === "guide") {
    const dialogue = (Array.isArray(p.dialogue) ? p.dialogue : [])
      .map(d => ({ speaker: S(d.speaker) || "A", en: S(d.en), ar: S(d.ar) }))
      .filter(d => d.en);
    const phrases = (Array.isArray(p.phrases) ? p.phrases : [])
      .map(d => ({ en: S(d.en), ar: S(d.ar) }))
      .filter(d => d.en);
    if (dialogue.length < 4 || phrases.length < 3) {
      return res.status(502).json({ error: "Bad chapter format from Gemini" });
    }
    return res.status(200).json({ title: S(p.title) || title, intro: S(p.intro), dialogue, phrases, tip: S(p.tip) });
  }

  if (type === "course") {
    const items = (Array.isArray(p.items) ? p.items : [])
      .map(i => ({ en: S(i.en), ar: S(i.ar), ex: S(i.ex), exAr: S(i.exAr) }))
      .filter(i => i.en && i.ar && i.ex)
      .slice(0, 5);
    const options = Array.isArray(p?.quiz?.options) ? p.quiz.options.map(S).filter(Boolean) : [];
    const answer = S(p?.quiz?.answer);
    if (items.length < 3 || options.length < 2 || !options.includes(answer)) {
      return res.status(502).json({ error: "Bad unit format from Gemini" });
    }
    return res.status(200).json({ title: S(p.title) || title, items, quiz: { q: S(p.quiz.q), options, answer } });
  }

  const sentences = (Array.isArray(p.sentences) ? p.sentences : [])
    .map(s => ({ en: S(s.en), ar: S(s.ar) }))
    .filter(s => s.en)
    .slice(0, 5);
  if (sentences.length < 3) {
    return res.status(502).json({ error: "Bad practice set format from Gemini" });
  }
  return res.status(200).json({ title: S(p.title) || title, sentences });
}
