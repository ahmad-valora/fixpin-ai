const hits = new Map(); // best-effort limit, resets when the server restarts

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0];
  const key = ip + new Date().toISOString().slice(0, 10);
  const used = hits.get(key) || 0;
  if (used >= 20) return res.status(429).json({ error: 'Daily limit reached' });
  if (hits.size > 5000) hits.clear();
  hits.set(key, used + 1);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Server API key not configured' });
  }

  try {
    const { imageBase64, mimeType } = req.body || {};
    if (!imageBase64) {
      return res.status(400).json({ error: 'Missing image data' });
    }

    const prompt = `Analyze this hardware/device photo and identify up to 3 visual troubleshooting points. Return ONLY valid JSON with this exact structure: {"model":"short device name","title":"short fix guide title","badge":"Alert Type","pins":[{"num":1,"x":50,"y":50,"zone":"part name","title":"short action title","desc":"1-2 sentence clear repair step"}]}. Coordinates x and y must be percentages (10 to 90).`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt + ' Write all text values in the language with code ' + (/^[a-zA-Z-]{2,12}$/.test(req.query?.lang) ? req.query.lang : 'en') + '.' },
                { inline_data: { mime_type: mimeType || 'image/jpeg', data: imageBase64 } }
              ]
            }
          ]
        })
      }
    );

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) {
      return res.status(502).json({ error: 'Could not parse AI response' });
    }

    return res.status(200).json(JSON.parse(match[0]));
  } catch (err) {
    return res.status(500).json({ error: 'Scan failed' });
  }
}
