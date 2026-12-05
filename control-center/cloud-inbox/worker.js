// Sherlock cloud inbox: a tiny Cloudflare Worker.
// Your phone shares a reel, video or idea to your Telegram bot. Telegram sends it here, and it
// waits in a KV box (Cloudflare's small storage) until Sherlock starts and collects it.
//
// Secrets (set by setup.cjs, never in this file):
//   BOT_TOKEN       - the Telegram bot token, used only to answer "Saved" in the chat
//   WEBHOOK_SECRET  - Telegram sends this with every message, so strangers cannot post here
//   PAIR_CODE       - you send "/pair <code>" once, so only YOUR Telegram chat is accepted
//   SHERLOCK_KEY       - Sherlock uses this to read and empty the inbox

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

// Compare two strings without leaking how many characters matched.
function same(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function reply(env, chatId, text) {
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
  } catch {}
}

async function fromTelegram(request, env) {
  if (!same(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.WEBHOOK_SECRET)) return new Response('no', { status: 403 });
  const update = await request.json().catch(() => null);
  const msg = update?.message || update?.edited_message;
  if (!msg?.chat) return json({ ok: true });
  const chat = String(msg.chat.id);
  const text = String(msg.text || msg.caption || '').slice(0, 8000);
  const owner = await env.INBOX.get('owner');

  if (!owner) {
    if (same(text.trim(), `/pair ${env.PAIR_CODE}`)) {
      await env.INBOX.put('owner', chat);
      await reply(env, chat, 'Paired with Sherlock. Share a reel or video link here, with a note if you like. Start a message with "idea:" to save a raw idea.');
    }
    return json({ ok: true });
  }
  if (chat !== owner) return json({ ok: true }); // someone else: ignore quietly

  if (/^\/(start|help)\b/.test(text)) {
    await reply(env, chat, 'Share a reel or video link (Instagram, YouTube...) with a note or command. Start with "idea:" for a raw idea. Sherlock picks everything up when it starts.');
    return json({ ok: true });
  }
  // Links hidden behind words (text_link) are kept too.
  const links = [...(msg.entities || []), ...(msg.caption_entities || [])].filter((e) => e.type === 'text_link' && e.url).map((e) => e.url);
  if (!text && !links.length) {
    await reply(env, chat, 'I can only keep text and links. Please share the link to the video, not the video file.');
    return json({ ok: true });
  }
  const id = `${Date.now()}-${update.update_id}`;
  await env.INBOX.put(`m:${id}`, JSON.stringify({ id, text, links, date: new Date((msg.date || 0) * 1000).toISOString() }));
  await reply(env, chat, 'Saved. Sherlock will work on it when it starts.');
  return json({ ok: true });
}

async function forSherlock(request, env, url) {
  const auth = request.headers.get('authorization') || '';
  if (!same(auth, `Bearer ${env.SHERLOCK_KEY}`)) return json({ error: 'not allowed' }, 401);
  if (request.method === 'GET') {
    const list = await env.INBOX.list({ prefix: 'm:', limit: 100 });
    const items = [];
    for (const key of list.keys) { const value = await env.INBOX.get(key.name); if (value) items.push(JSON.parse(value)); }
    return json({ items });
  }
  if (request.method === 'POST' && url.pathname === '/inbox/ack') {
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? body.ids.filter((x) => /^[0-9-]{3,40}$/.test(String(x))).slice(0, 100) : [];
    for (const id of ids) await env.INBOX.delete(`m:${id}`);
    return json({ deleted: ids.length });
  }
  return json({ error: 'unknown' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/telegram') return fromTelegram(request, env);
    if (url.pathname === '/inbox' || url.pathname === '/inbox/ack') return forSherlock(request, env, url);
    return new Response('Sherlock inbox', { status: 200 });
  },
};
