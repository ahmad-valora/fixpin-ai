const hits = new Map(); // IP-based extra rate limit
const ALLOWED_ORIGINS = [
  'https://ahmad-valora.github.io',
  'https://fixpin-ai-live-xqi2.vercel.app'
];
const FREE_SCAN_LIMIT = 3;

export default async function handler(req, res) {
  // 1. Strict CORS Headers
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }

  // 2. IP Rate Limit
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0];
  const key = ip + new Date().toISOString().slice(0, 10);
  const used = hits.get(key) || 0;
  if (used >= 20) return res.status(429).json({ error: 'Daily limit reached' });
  if (hits.size > 5000) hits.clear();
  hits.set(key, used + 1);

  // 3. Env Keys Check
  const apiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!apiKey || !supabaseUrl || !serviceKey) {
    return res.status(500).json({ error: 'Server configuration missing' });
  }

  // 4. User Login Token Check
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace('Bearer ', '').trim();
  if (!token) {
    return res.status(401).json({ error: 'Please login first to scan.' });
  }

  try {
    // 5. Supabase se User Verify Karein
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${token}`
      }
    });
    if (!userRes.ok) {
      return res.status(401).json({ error: 'Session expired. Please login again.' });
    }
    const user = await userRes.json();

    // 6. Database se Scans aur Pro Status Check Karein
    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}&select=scans_used,is_pro`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        }
      }
    );
    const profiles = await profileRes.json();
    const profile = profiles?.[0];
    if (!profile) {
      return res.status(404).json({ error: 'User profile not found.' });
    }

    if (!profile.is_pro && profile.scans_used >= FREE_SCAN_LIMIT) {
      return res.status(402).json({
        error: 'Free scan limit reached. Please upgrade to Pro.',
        upgradeRequired: true
      });
    }

    // 7. Image Validation
    const { imageBase64, mimeType } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'Missing image data' });
    }
    if (imageBase64.length > 5_500_000) {
      return res.status(413).json({ error: 'Image too large (max 4MB)' });
    }

    // 8. Gemini API Call (Aapka exact prompt)
    const prompt = `Analyze this hardware/device photo and identify up to 3 visual troubleshooting points. Return ONLY valid JSON with this exact structure: {"model":"short device name","title":"short fix guide title","badge":"Alert Type","pins":[{"num":1,"x":50,"y":50,"zone":"part name","title":"short action title","desc":"1-2 sentence clear repair step"}]}. Coordinates x and y must be percentages (10 to 90).`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || 'gemini-3.5-flash'}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    prompt +
                    ' Write all text values in the language with code ' +
                    (/^[a-zA-Z-]{2,12}$/.test(req.query?.lang) ? req.query.lang : 'en') +
                    '.'
                },
                { inline_data: { mime_type: mimeType || 'image/jpeg', data: imageBase64 } }
              ]
            }
          ],
          generationConfig: { responseMimeType: 'application/json' }
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      console.error('Gemini error:', response.status, data?.error?.message);
      return res.status(502).json({ error: 'AI error ' + response.status + ': ' + String(data?.error?.message || '').slice(0, 140) });
    }
    const text = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    let parsedResult;
    try {
      parsedResult = JSON.parse(text.match(/\{[\s\S]*\}/)[0]);
    } catch (e) {
      console.error('Bad AI reply:', data?.candidates?.[0]?.finishReason, text.slice(0, 300));
      return res.status(502).json({ error: 'Could not read AI reply. Please try again.' });
    }

    // 9. Scan kamyab hone par scans_used +1 karein
    if (!profile.is_pro) {
      await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}`, {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ scans_used: profile.scans_used + 1 })
      });
    }

    return res.status(200).json({
      ...parsedResult,
      scansRemaining: profile.is_pro ? 'unlimited' : FREE_SCAN_LIMIT - (profile.scans_used + 1)
    });
  } catch (err) {
    console.error('Scan error:', err);
    return res.status(500).json({ error: 'Scan failed' });
  }
}
