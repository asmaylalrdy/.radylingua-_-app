export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const { paymentId, txid } = body;

  if (!paymentId || !txid) {
    return res.status(400).json({ error: "paymentId and txid are required" });
  }

  const piApiKey = process.env.piApiKey || process.env.PI_API_KEY;
  if (!piApiKey) {
    return res.status(500).json({ error: "piApiKey is missing in Vercel environment variables" });
  }

  try {
    const response = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Key ${piApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ txid })
    });

    const text = await response.text();
    if (!response.ok) {
      return res.status(response.status).json({ error: "Pi complete failed", details: text });
    }

    return res.status(200).json(text ? JSON.parse(text) : { completed: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Internal server error" });
  }
}
