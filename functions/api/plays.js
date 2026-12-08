/**
 * 街机厅 2.0 游玩计数 API - /api/plays
 * KV 绑定变量：env.SCORES（key 前缀 plays2:，跟 1.0 分开）
 */
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }});
}
export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.SCORES) return jsonResponse({ counts: {} });
  const list = await env.SCORES.list({ prefix: 'plays2:' });
  const counts = {};
  await Promise.all(list.keys.map(async (k) => {
    const v = await env.SCORES.get(k.name);
    counts[k.name.slice(7)] = parseInt(v || '0', 10) || 0;
  }));
  return jsonResponse({ counts });
}
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env || !env.SCORES) return jsonResponse({ ok: false }, 500);
  let body;
  try { body = await request.json(); } catch (_) { return jsonResponse({ ok: false }, 400); }
  const game = typeof body.game === 'string' ? body.game.replace(/[^a-z0-9-]/gi, '').slice(0, 40) : '';
  if (!game) return jsonResponse({ ok: false }, 400);
  const key = 'plays2:' + game;
  const cur = parseInt((await env.SCORES.get(key)) || '0', 10) || 0;
  await env.SCORES.put(key, String(cur + 1));
  return jsonResponse({ ok: true, game, plays: cur + 1 });
}
