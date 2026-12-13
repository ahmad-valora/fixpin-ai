import crypto from 'node:crypto';

export const config = {
  api: {
    bodyParser: false
  }
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function verifyPaddleSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    String(signatureHeader)
      .split(';')
      .map((p) => p.trim().split('='))
      .filter(([k, v]) => k && v)
  );
  if (!parts.ts || !parts.h1) return false;
  const signedPayload = `${parts.ts}:${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const a = Buffer.from(parts.h1, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!webhookSecret || !supabaseUrl || !serviceKey) {
    return res.status(500).json({ error: 'Server environment variables missing' });
  }

  const rawBody = await readRawBody(req);
  const sig = req.headers['paddle-signature'];

  if (!verifyPaddleSignature(rawBody, sig, webhookSecret)) {
    return res.status(401).json({ error: 'Invalid Paddle signature' });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  const eventType = event?.event_type || '';
  const data = event?.data || {};
  const userId = data?.custom_data?.user_id;

  const activateEvents = new Set([
    'transaction.completed',
    'subscription.activated',
    'subscription.updated'
  ]);
  const deactivateEvents = new Set([
    'subscription.canceled',
    'subscription.paused',
    'subscription.past_due'
  ]);

  if (!userId) {
    return res.status(200).json({ received: true, skipped: 'No user_id in custom_data' });
  }

  let updatePayload = null;
  if (activateEvents.has(eventType)) {
    const status = data?.status;
    if (eventType === 'subscription.updated' && status && status !== 'active' && status !== 'trialing') {
      updatePayload = { is_pro: false, plan_name: 'free' };
    } else {
      updatePayload = { is_pro: true, plan_name: 'pro' };
    }
  } else if (deactivateEvents.has(eventType)) {
    updatePayload = { is_pro: false, plan_name: 'free' };
  }

  if (updatePayload) {
    const resp = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(updatePayload)
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return res.status(500).json({ error: 'Supabase update failed', detail: errText });
    }
  }

  return res.status(200).json({ received: true });
}