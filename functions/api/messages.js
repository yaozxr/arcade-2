/**
 * 街机厅 2.0 留言板 API - /api/messages（跟 1.0 分开存，key 前缀 msg2:）
 * 运行环境：Cloudflare Pages Functions
 * KV 绑定变量：env.SCORES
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
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

export async function onRequestGet(context) {
  try {
    const { request, env } = context;
    if (!env || !env.SCORES) {
      return jsonResponse({ error: 'KV 存储未配置' }, 500);
    }

    const url = new URL(request.url);
    let limit = parseInt(url.searchParams.get('limit') || '20', 10);
    if (isNaN(limit) || limit < 1) limit = 20;
    if (limit > 50) limit = 50;
    const cursor = url.searchParams.get('cursor') || undefined;

    // 函数内 30 秒缓存：边缘不缓存 API 时也能省掉重复的 KV 读取
    const cacheKey = new Request(url.toString(), { method: 'GET' });
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const listOptions = { prefix: 'msg2:', limit };
    if (cursor) listOptions.cursor = cursor;

    const listRes = await env.SCORES.list(listOptions);

    // 加速：13 次 KV 读取并行发起（原来串行 await 是首页最慢的原因）
    const vals = await Promise.all(listRes.keys.map((k) => env.SCORES.get(k.name)));

    const messages = [];
    listRes.keys.forEach((key, i) => {
      const valStr = vals[i];
      if (!valStr) return;
      try {
        const val = JSON.parse(valStr);
        if (!val.hidden) {
          const id = key.name.startsWith('msg2:') ? key.name.slice(5) : key.name;
          messages.push({
            id,
            name: val.name,
            text: val.text,
            ts: val.ts,
          });
        }
      } catch (_) {}
    });

    const res = jsonResponse({
      messages,
      cursor: listRes.cursor || null,
      done: !!listRes.list_complete,
    });
    // 30 秒缓存：浏览器 30 秒内不重复请求；函数内缓存兜底省 KV 读取
    res.headers.set('Cache-Control', 'public, max-age=30, s-maxage=30');
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  } catch (err) {
    return jsonResponse({ error: '获取留言失败，请稍后重试' }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;
    if (!env || !env.SCORES) {
      return jsonResponse({ error: 'KV 存储未配置' }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch (_) {
      return jsonResponse({ error: '请求数据格式有误' }, 400);
    }

    let name = typeof body.name === 'string' ? body.name.trim() : '';
    let text = typeof body.text === 'string' ? body.text.trim() : '';

    // 1. 校验必填与字数 (name ≤ 12, text ≤ 40)
    const nameLen = Array.from(name).length;
    const textLen = Array.from(text).length;

    if (!name || nameLen > 12) {
      return jsonResponse({ error: '昵称不能为空且不能超过12个字哦' }, 400);
    }
    if (!text || textLen > 40) {
      return jsonResponse({ error: '留言不能为空且不能超过40个字哦' }, 400);
    }

    // 2. 内容校验：网址、微信号、11位连续数字
    const combined = `${name} ${text}`;
    const urlPattern = /(https?:\/\/|www\.|\.com|\.cn|\.net|\.top)/i;
    const wxPattern = /(微信|weixin)/i;
    const phonePattern = /\d{11}/;

    if (urlPattern.test(combined) || wxPattern.test(combined) || phonePattern.test(combined)) {
      return jsonResponse({ error: '留言里不能放网址/微信号/手机号哦' }, 400);
    }

    // 3. 敏感词小词表替换为 *
    const sensitiveWords = ['傻逼', '操你', '去死', '垃圾', '废物', '白痴', '神经病', '法轮功', '八九', '六四'];
    for (const word of sensitiveWords) {
      const reg = new RegExp(word, 'gi');
      const star = '*'.repeat(word.length);
      name = name.replace(reg, star);
      text = text.replace(reg, star);
    }

    // 4. 限流：同一 IP 每分钟最多1条、每天最多10条
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const rlKey = `rl2:${ip}`;
    const now = Date.now();
    // 使用东八区(UTC+8)计算自然日
    const today = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);

    let rlData = null;
    try {
      const rawRl = await env.SCORES.get(rlKey);
      if (rawRl) rlData = JSON.parse(rawRl);
    } catch (_) {}

    if (rlData) {
      // 检查每分钟最多1条
      if (rlData.last && (now - rlData.last < 60000)) {
        return jsonResponse({ error: '发得太快啦，请休息1分钟后再试哦' }, 429);
      }
      // 检查每天最多10条
      if (rlData.d === today) {
        if (rlData.c >= 10) {
          return jsonResponse({ error: '今天留言次数已达上限（每天最多10条），明天再来吧！' }, 429);
        }
        rlData.c += 1;
        rlData.last = now;
      } else {
        rlData = { c: 1, d: today, last: now };
      }
    } else {
      rlData = { c: 1, d: today, last: now };
    }

    // 保存限流计数（86400秒过期）
    await env.SCORES.put(rlKey, JSON.stringify(rlData), { expirationTtl: 86400 });

    // 5. 写入留言
    // 反向时间戳保证天然降序排列
    const revTs = String(9999999999999 - now).padStart(13, '0');
    const rand = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
    const id = `${revTs}-${rand}`;
    const msgKey = `msg2:${id}`;

    const msgRecord = {
      name,
      text,
      ts: now,
      reports: 0,
      hidden: false,
    };

    await env.SCORES.put(msgKey, JSON.stringify(msgRecord));

    // 6. 最多保留100条：超出后删掉最老的（key 字典序天然最新在前，slice(100) 之后全是最老的）
    try {
      const listed = await env.SCORES.list({ prefix: 'msg2:', limit: 1000 });
      if (listed.keys.length > 100) {
        const overflow = listed.keys.slice(100);
        await Promise.all(overflow.map(k => env.SCORES.delete(k.name)));
      }
    } catch (_) {}

    // 7. 累计留言计数（报纸「累计总榜」用）：按署名终身累加，老留言被清理掉也照样算数；失败不影响发帖
    try {
      const rawCounts = await env.SCORES.get('msg2-counts');
      let countsObj = {};
      if (rawCounts) {
        try {
          const parsed = JSON.parse(rawCounts);
          if (parsed && typeof parsed === 'object') countsObj = parsed;
        } catch (_) {}
      }
      countsObj[name] = (Number(countsObj[name]) || 0) + 1;
      await env.SCORES.put('msg2-counts', JSON.stringify(countsObj));
    } catch (_) {}

    return jsonResponse({ ok: true, id });
  } catch (err) {
    return jsonResponse({ error: '提交留言失败，请稍后重试' }, 500);
  }
}
