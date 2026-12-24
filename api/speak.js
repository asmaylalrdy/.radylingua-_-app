const MODELS = [
  process.env.GEMINI_TTS_MODEL,
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts"
].filter(Boolean);

const SPEECH_SHAPES = [
  { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } },
  { voiceConfig: { voice: "Kore" } }
];

function wavFromPcm(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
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

  const text = String(body.text || "").trim().slice(0, 300);
  if (!text) {
    return res.status(400).json({ error: "Text is required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel" });
  }

  let lastError = "no model answered";
  for (const model of MODELS) {
    for (const shape of SPEECH_SHAPES) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              contents: [{ parts: [{ text }] }],
              generationConfig: { responseModalities: ["AUDIO"], speechConfig: shape }
            })
          }
        );
        const data = await r.json();
        if (!r.ok) {
          lastError = `${model}: ${data?.error?.message || r.status}`;
          if (r.status === 404) break;
          continue;
        }
        const part = (data?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data);
        const inline = part && (part.inlineData || part.inline_data);
        if (!inline || !inline.data) {
          lastError = `${model}: no audio returned`;
          continue;
        }
        const buf = Buffer.from(inline.data, "base64");
        let wav = buf;
        if (buf.slice(0, 4).toString() !== "RIFF") {
          const mime = inline.mimeType || inline.mime_type || "";
          const m = mime.match(/rate=(\d+)/);
          wav = wavFromPcm(buf, m ? parseInt(m[1], 10) : 24000);
        }
        res.setHeader("Content-Type", "audio/wav");
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).send(wav);
      } catch (e) {
        lastError = `${model}: ${e.message}`;
      }
    }
  }
  return res.status(502).json({ error: lastError });
}
