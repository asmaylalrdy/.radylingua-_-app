export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const { message, topic = "doctor", history = [] } = body;

  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message is required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ reply: "GEMINI_API_KEY غير مضاف في Vercel" });
  }

  const topicRoles = {
    doctor: "Doctor in a clinic",
    shopping: "Shop clerk in a clothing store",
    hotel: "Hotel reception desk agent",
    job: "Job interviewer"
  };

  const role = topicRoles[topic] || topicRoles.doctor;
  const compactHistory = Array.isArray(history)
    ? history.slice(-6).map(m => `${m.role === "user" ? "Student" : "Role"}: ${m.text}`).join("\n")
    : "";

  const prompt = [
    `You are an English tutor inside RadyLingua acting as a ${role}.`,
    "Analyze the student's message (Arabic or English) and respond naturally in character.",
    "Return ONLY this exact 3-line format:",
    "USER_EN: <accurate English translation of the student's message>",
    "REPLY_EN: <natural in-character English reply>",
    "REPLY_AR: <accurate Arabic translation of REPLY_EN>",
    compactHistory ? `Recent conversation:\n${compactHistory}` : "",
    `Student message: ${message}`
  ].filter(Boolean).join("\n");

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || "Gemini API error",
        reply: "تعذر الحصول على رد من Gemini حاليًا."
      });
    }

    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const userEnMatch = raw.match(/USER_EN:\s*(.+)/i);
    const replyEnMatch = raw.match(/REPLY_EN:\s*(.+)/i);
    const replyArMatch = raw.match(/REPLY_AR:\s*(.+)/i);

    return res.status(200).json({
      userTranslation: userEnMatch ? userEnMatch[1].trim() : "",
      replyEn: replyEnMatch ? replyEnMatch[1].trim() : raw.trim(),
      replyAr: replyArMatch ? replyArMatch[1].trim() : "",
      reply: raw.trim() || "لم أستطع فهم الرسالة، حاول مرة أخرى."
    });
  } catch (error) {
    return res.status(500).json({ reply: "حدث خطأ في الاتصال بـ Gemini API" });
  }
}
