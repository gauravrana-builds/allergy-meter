// Allergy Meter back-end (Cloudflare Worker).
// - Serves the app from ./public
// - GET /api/conditions?lat=..&lon=..&cc=US  -> air quality + weather (Open-Meteo, free, global)
//                                              + pollen (Google Pollen API, key kept here, never on phones)
// - Caches per ~5 km grid cell: pollen 3 h, air & weather 30 min, so a whole family in one city costs one call.

const POLLEN_TTL = 3 * 3600;   // seconds
const AIR_TTL = 30 * 60;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/api/conditions') {
      try { return await conditions(url, env, ctx); }
      catch (e) { return json({ error: 'upstream_failed' }, 502, 0); }
    }
    if (url.pathname === '/api/health') return json({ ok: true, pollenKey: !!env.GOOGLE_POLLEN_KEY }, 200, 0);
    return env.ASSETS.fetch(req);
  },
};

async function conditions(url, env, ctx) {
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return json({ error: 'bad_location' }, 400, 0);
  }
  const us = (url.searchParams.get('cc') || '').toUpperCase() === 'US';
  // Snap to a ~5 km grid: protects privacy a little and lets nearby phones share cached answers.
  const g = v => (Math.round(v * 20) / 20).toFixed(2);
  const glat = g(lat), glon = g(lon);

  const air = cached(`air/${glat}/${glon}/${us ? 'us' : 'si'}`, AIR_TTL, ctx, async () => {
    const imp = us ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '';
    const [aq, wx] = await Promise.all([
      getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${glat}&longitude=${glon}&timezone=auto&forecast_days=4` +
        `&current=us_aqi,pm2_5,pm10,dust,ozone,uv_index,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen` +
        `&hourly=pm2_5,dust,grass_pollen,birch_pollen,ragweed_pollen`),
      getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${glat}&longitude=${glon}&timezone=auto&forecast_days=4` +
        `&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation` +
        `&daily=temperature_2m_max,temperature_2m_min,wind_speed_10m_max,precipitation_probability_max${imp}`),
    ]);
    return { aq, wx };
  });

  const pollen = env.GOOGLE_POLLEN_KEY
    ? cached(`pollen-v2/${glat}/${glon}`, POLLEN_TTL, ctx, async () => {
        const r = await fetch(`https://pollen.googleapis.com/v1/forecast:lookup?key=${encodeURIComponent(env.GOOGLE_POLLEN_KEY)}` +
          `&location.latitude=${glat}&location.longitude=${glon}&days=4&plantsDescription=false&languageCode=en`);
        if (!r.ok) return { none: true, status: r.status };          // e.g. India: not covered
        const d = await r.json();
        // Out of season, Google lists the pollen types without an index: keep that, it means "none".
        return (d.dailyInfo || []).length ? { src: 'google', d } : { none: true, status: 'no_data' };
      }).catch(() => ({ none: true, status: 'error' }))
    : Promise.resolve({ none: true, status: 'no_key' });

  const [a, p] = await Promise.all([air, pollen]);
  return json({ aq: a.aq, wx: a.wx, pol: p.none ? null : p, pollenStatus: p.none ? p.status : 'ok', at: Date.now() }, 200, 300);
}

async function cached(key, ttl, ctx, make) {
  const cache = caches.default;
  const req = new Request(`https://allergy-meter.cache/${key}`);
  const hit = await cache.match(req);
  if (hit) return hit.json();
  const val = await make();
  if (val && !val.none) {
    ctx.waitUntil(cache.put(req, new Response(JSON.stringify(val), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` },
    })));
  } else if (val && val.none && (val.status === 400 || val.status === 404)) {
    // Remember "not covered" for a day so India doesn't spend a Google call every few hours.
    ctx.waitUntil(cache.put(req, new Response(JSON.stringify(val), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' },
    })));
  }
  return val;
}

async function getJSON(u) {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${r.status} ${u}`);
  return r.json();
}

function json(obj, status, maxAge) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
  });
}
