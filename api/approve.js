export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const { paymentId } = body;

  if (!paymentId) {
    return res.status(400).json({ error: "paymentId is required" });
  }

  const piApiKey = process.env.piApiKey || process.env.PI_API_KEY;
  if (!piApiKey) {
    return res.status(500).json({ error: "piApiKey is missing in Vercel environment variables" });
  }

  try {
    const response = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/approve`, {
      method: "POST",
      headers: {
        Authorization: `Key ${piApiKey}`,
        "Content-Type": "application/json"
      }
    });

    const text = await response.text();
    if (!response.ok) {
      return res.status(response.status).json({ error: "Pi approve failed", details: text });
    }

    return res.status(200).json(text ? JSON.parse(text) : { approved: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Internal server error" });
  }
}
