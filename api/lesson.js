const MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-3.5-flash-lite",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-2.5-flash-lite"
].filter(Boolean);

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
            generationConfig: { responseMimeType: "application/json", temperature: 0.9 }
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

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel" });
  }

  const level = ["beginner", "intermediate", "advanced"].includes(body.level) ? body.level : "beginner";
  const index = Math.max(1, parseInt(body.index, 10) || 1);
  const avoid = Array.isArray(body.avoid) ? body.avoid.slice(-40).map(String) : [];

  const levelGuide = {
    beginner: "very simple everyday words and short present-tense sentences (A1)",
    intermediate: "daily-life and travel vocabulary with longer sentences (A2-B1)",
    advanced: "professional and academic vocabulary with complex sentences (B2-C1)"
  };

  const prompt = [
    `Create lesson number ${index} of an English course for Arabic speakers.`,
    `Level: ${level} - use ${levelGuide[level]}.`,
    "Pick one practical theme (food, travel, health, work, home, shopping, feelings, school, city...) that fits this lesson number.",
    "Give exactly 4 vocabulary items. Each has an English word, its Arabic meaning, one natural English example sentence, and the Arabic translation of the sentence.",
    avoid.length ? `Do NOT use these words again: ${avoid.join(", ")}.` : "",
    "Add a quiz: one Arabic question asking the Arabic meaning of one of the English words in this lesson, with 3 Arabic options. The answer must be exactly equal to one of the options.",
    "Do not mention money amounts or currency symbols.",
    "Return ONLY a JSON object in this shape:",
    '{"title":"Arabic title like: الدرس 3: في المطعم","items":[{"en":"","ar":"","ex":"","exAr":""}],"quiz":{"q":"","options":["","",""],"answer":""}}'
  ].filter(Boolean).join("\n");

  const result = await askGemini(apiKey, prompt);
  if (result.error) {
    return res.status(502).json({ error: result.error });
  }

  const p = parseJson(result.text);
  const items = Array.isArray(p?.items)
    ? p.items
        .map(i => ({
          en: String(i?.en || "").trim(),
          ar: String(i?.ar || "").trim(),
          ex: String(i?.ex || "").trim(),
          exAr: String(i?.exAr || "").trim()
        }))
        .filter(i => i.en && i.ar && i.ex)
        .slice(0, 4)
    : [];
  const options = Array.isArray(p?.quiz?.options) ? p.quiz.options.map(o => String(o).trim()).filter(Boolean) : [];
  const answer = String(p?.quiz?.answer || "").trim();

  if (items.length < 3 || options.length < 2 || !options.includes(answer)) {
    return res.status(502).json({ error: "Bad lesson format from Gemini" });
  }

  return res.status(200).json({
    title: String(p.title || `الدرس ${index}`).trim(),
    items,
    quiz: { q: String(p.quiz.q || "").trim(), options, answer }
  });
}
