export default async function handler(req, res) {
  const id = String(req.query?.id || '');
  const key = process.env.PADDLE_API_KEY;
  if (!key) return res.status(500).json({ error: 'Payments not configured' });
  if (!/^txn_[a-z0-9]{20,40}$/.test(id)) return res.status(400).json({ error: 'Invalid ID' });
  try {
    const r = await fetch('https://api.paddle.com/transactions/' + id, { headers: { Authorization: 'Bearer ' + key } });
    if (!r.ok) return res.status(404).json({ error: 'Not found' });
    const { data } = await r.json();
    if (!['paid', 'completed'].includes(data.status)) return res.status(402).json({ error: 'Not paid' });
    const days = data.items.some(i => i.price.id === process.env.PADDLE_YEAR) ? 365
      : data.items.some(i => i.price.id === process.env.PADDLE_MONTH) ? 30 : 0;
    if (!days) return res.status(400).json({ error: 'Unknown plan' });
    return res.status(200).json({ until: Date.parse(data.billed_at || data.created_at) + days * 864e5 });
  } catch (err) {
    return res.status(500).json({ error: 'Check failed' });
  }
}
