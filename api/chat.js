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
            generationConfig: { responseMimeType: "application/json", temperature: 0.7 }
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

  const { message, topic = "doctor", history = [] } = body;
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message is required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel" });
  }

  const topicRoles = {
    doctor: "a doctor in a clinic talking to a patient",
    shopping: "a clerk in a clothing store talking to a customer",
    hotel: "a hotel reception agent talking to a guest or traveler",
    job: "a job interviewer talking to a candidate"
  };
  const role = topicRoles[topic] || topicRoles.doctor;

  const compactHistory = Array.isArray(history)
    ? history.slice(-6).map(m => `${m.role === "user" ? "Student" : "You"}: ${m.text}`).join("\n")
    : "";

  const prompt = [
    `You are an English tutor inside the RadyLingua app. Role-play as ${role}.`,
    "The student is an Arabic speaker learning English and may write in Arabic or English.",
    "Stay in character. Reply in 1-2 short, simple English sentences and end with a question that continues the conversation.",
    "Do not mention money amounts or currency symbols.",
    "Return ONLY a JSON object with exactly these keys:",
    '{"userEn":"accurate English translation of the student message","replyEn":"your in-character English reply","replyAr":"accurate Arabic translation of replyEn"}',
    compactHistory ? `Conversation so far:\n${compactHistory}` : "",
    `Student message: ${String(message).slice(0, 500)}`
  ].filter(Boolean).join("\n");

  const result = await askGemini(apiKey, prompt);
  if (result.error) {
    return res.status(502).json({ error: result.error });
  }

  const parsed = parseJson(result.text);
  if (!parsed || !parsed.replyEn) {
    return res.status(502).json({ error: "Bad answer format from Gemini" });
  }

  return res.status(200).json({
    userTranslation: String(parsed.userEn || "").trim(),
    replyEn: String(parsed.replyEn || "").trim(),
    replyAr: String(parsed.replyAr || "").trim()
  });
}
