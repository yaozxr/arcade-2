/**
 * 街机厅 2.0 全站纪录 API - /api/records?game=xxx
 * KV 绑定变量：env.SCORES（key 前缀 record2:，跟 1.0 分开）
 * GET 返回 {name, score}；POST {game,name,score} 只记更高分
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
function cleanGame(g) {
  return typeof g === 'string' ? g.replace(/[^a-z0-9-]/gi, '').slice(0, 40) : '';
}
export async function onRequestGet(context) {
  const { request, env } = context;
  const game = cleanGame(new URL(request.url).searchParams.get('game'));
  if (!game || !env || !env.SCORES) return jsonResponse({ name: '', score: 0 });
  const v = await env.SCORES.get('record2:' + game);
  if (!v) return jsonResponse({ name: '', score: 0 });
  try { return jsonResponse(JSON.parse(v)); } catch (_) { return jsonResponse({ name: '', score: 0 }); }
}
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env || !env.SCORES) return jsonResponse({ ok: false }, 500);
  let body;
  try { body = await request.json(); } catch (_) { return jsonResponse({ ok: false }, 400); }
  const game = cleanGame(body.game);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 12) : '';
  const score = Math.floor(Number(body.score));
  if (!game || !name || !Number.isFinite(score) || score <= 0) return jsonResponse({ ok: false }, 400);
  const key = 'record2:' + game;
  const curRaw = await env.SCORES.get(key);
  let cur = { name: '', score: 0 };
  if (curRaw) { try { cur = JSON.parse(curRaw); } catch (_) {} }
  if (score <= cur.score) return jsonResponse({ ok: true, record: false, name: cur.name, score: cur.score });
  await env.SCORES.put(key, JSON.stringify({ name, score }));
  return jsonResponse({ ok: true, record: true, name, score });
}
