// Приём заявок с формы сайта и отправка в Telegram (Vercel Serverless Function)
// Нужны переменные окружения: TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID

const hits = new Map(); // простой лимит заявок с одного IP (в пределах одного экземпляра)
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b !== 'object') return res.status(400).json({ ok: false, error: 'bad_request' });

  // Скрытое поле-ловушка для ботов: молча отвечаем «успех», в Telegram ничего не шлём
  if (clean(b.website, 100)) return res.status(200).json({ ok: true });

  // Не больше 5 заявок за 10 минут с одного адреса
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  if (recent.length >= 5) return res.status(429).json({ ok: false, error: 'too_many_requests' });
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 1000) hits.clear();

  const name = clean(b.name, 60);
  const phone = clean(b.phone, 24);
  const master = clean(b.master, 40) || 'Любой мастер';
  const digits = phone.replace(/\D/g, '');
  if (name.length < 2 || !/^[0-9+ ()\-]{10,24}$/.test(phone) || digits.length < 10 || digits.length > 15 || !b.consent) {
    return res.status(400).json({ ok: false, error: 'validation' });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('Не заданы TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID');
    return res.status(500).json({ ok: false, error: 'not_configured' });
  }

  const when = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  const text = `<b>Новая заявка RUTARI</b>\nИмя: ${esc(name)}\nТелефон: ${esc(phone)}\nМастер: ${esc(master)}\nВремя: ${when} (Алматы)`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: ctrl.signal
    });
    if (!r.ok) {
      console.error('Telegram ответил', r.status, await r.text());
      return res.status(502).json({ ok: false, error: 'telegram_error' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('Не удалось связаться с Telegram:', e.name);
    return res.status(502).json({ ok: false, error: 'telegram_unreachable' });
  } finally {
    clearTimeout(timer);
  }
};
