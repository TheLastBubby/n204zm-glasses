// N204ZM Traffic relay — Cloudflare Worker (free tier is plenty).
// v3 (Dec 22, 2026): v2 diagnostics showed adsb.fi 403, adsb.lol 429,
// OpenSky 522 from Cloudflare's edge — all three block/rate-limit
// datacenter IPs. v3 adds Flightradar24's public feed (normalized to
// the same shape) as first upstream, keeps the others as fallback,
// and caches each response 8 s at the edge to cut upstream load.
//
// App calls:  GET /v2/point/<lat>/<lon>/<radius_nm>

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "content-type": "application/json",
  "cache-control": "no-store",
};

async function tryJson(url) {
  const r = await fetch(url, { headers: { "user-agent": UA, "accept": "application/json" } });
  if (!r.ok) return { status: r.status };
  const data = await r.json();
  if (Array.isArray(data.aircraft) || Array.isArray(data.ac)) return { status: 200, data };
  return { status: "bad-shape" };
}

// FR24 row: [hex, lat, lon, track, alt_ft, gs_kt, squawk, radar,
//            type, reg, timestamp, origin, dest, flight, ...,
//            vspeed_fpm(idx15), callsign(idx16)]
async function tryFR24(lat, lon, nm) {
  const dLat = nm / 60;
  const dLon = nm / (60 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  const bounds = `${(lat + dLat).toFixed(3)},${(lat - dLat).toFixed(3)},${(lon - dLon).toFixed(3)},${(lon + dLon).toFixed(3)}`;
  const url = "https://data-cloud.flightradar24.com/zones/fcgi/feed.js"
    + `?bounds=${bounds}&faa=1&satellite=1&mlat=1&flarm=1&adsb=1&gnd=1&air=1&vehicles=1&estimated=1&maxage=14400&gliders=1&stats=1`;
  const r = await fetch(url, {
    headers: {
      "user-agent": UA,
      "accept": "application/json",
      "origin": "https://www.flightradar24.com",
      "referer": "https://www.flightradar24.com/",
    },
  });
  if (!r.ok) return { status: r.status };
  const data = await r.json();
  const rows = Object.values(data).filter(v => Array.isArray(v));
  if (!rows.length && data.full_count == null) return { status: "bad-shape" };
  const now = Math.floor(Date.now() / 1000);
  const ac = rows
    .filter(s => s[1] != null && s[2] != null)
    .map(s => ({
      hex: (s[0] || "").toLowerCase(),
      flight: (s[16] || s[13] || "").trim() || undefined,
      r: s[9] || undefined,
      t: s[8] || undefined,
      lat: s[1], lon: s[2],
      alt_baro: s[4] != null ? s[4] : undefined,
      gs: s[5] != null ? s[5] : undefined,
      track: s[3] != null ? s[3] : undefined,
      baro_rate: s[15] != null ? s[15] : undefined,
      squawk: s[6] || undefined,
      seen_pos: s[10] != null ? Math.max(0, now - s[10]) : undefined,
    }));
  return { status: 200, data: { ac, source: "fr24" } };
}

async function tryOpenSky(lat, lon, nm) {
  const dLat = nm / 60;
  const dLon = nm / (60 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  const url = "https://opensky-network.org/api/states/all"
    + `?lamin=${(lat - dLat).toFixed(4)}&lomin=${(lon - dLon).toFixed(4)}`
    + `&lamax=${(lat + dLat).toFixed(4)}&lomax=${(lon + dLon).toFixed(4)}`;
  const r = await fetch(url, { headers: { "user-agent": UA, "accept": "application/json" } });
  if (!r.ok) return { status: r.status };
  const data = await r.json();
  if (!Array.isArray(data.states)) return { status: "bad-shape" };
  const ac = data.states
    .filter(s => s[5] != null && s[6] != null)
    .map(s => ({
      hex: s[0],
      flight: (s[1] || "").trim() || undefined,
      lat: s[6], lon: s[5],
      alt_baro: s[8] ? "ground" : (s[7] != null ? Math.round(s[7] * 3.28084) : undefined),
      gs: s[9] != null ? s[9] * 1.94384 : undefined,
      track: s[10] != null ? s[10] : undefined,
      baro_rate: s[11] != null ? Math.round(s[11] * 196.85) : undefined,
      squawk: s[14] || undefined,
      seen_pos: s[3] != null ? Math.max(0, Math.round(Date.now() / 1000 - s[3])) : undefined,
    }));
  return { status: 200, data: { ac, source: "opensky" } };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const { pathname } = new URL(request.url);
    const m = pathname.match(/^\/v2\/point\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d+)\/?$/);
    if (!m) {
      return new Response(JSON.stringify({ error: "use /v2/point/<lat>/<lon>/<nm>" }),
        { status: 400, headers: CORS });
    }
    const lat = parseFloat(m[1]), lon = parseFloat(m[2]), nm = m[3];

    const cache = caches.default;
    const cacheKey = new Request(`https://relay-cache/v2/point/${lat.toFixed(2)}/${lon.toFixed(2)}/${nm}`);
    const hit = await cache.match(cacheKey);
    if (hit) return hit;

    const attempts = [
      ["fr24", () => tryFR24(lat, lon, parseInt(nm, 10))],
      ["adsb.fi", () => tryJson(`https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${nm}`)],
      ["adsb.lol", () => tryJson(`https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/${nm}`)],
      ["opensky", () => tryOpenSky(lat, lon, parseInt(nm, 10))],
    ];
    const diag = {};
    for (const [name, fn] of attempts) {
      try {
        const res = await fn();
        diag[name] = res.status;
        if (res.data) {
          const body = JSON.stringify(res.data);
          const resp = new Response(body, { status: 200, headers: CORS });
          const cacheResp = new Response(body, {
            status: 200,
            headers: { ...CORS, "cache-control": "public, max-age=8" },
          });
          ctx.waitUntil(cache.put(cacheKey, cacheResp));
          return resp;
        }
      } catch (e) {
        diag[name] = "fetch-error";
      }
    }
    return new Response(JSON.stringify({ error: "all upstreams failed", diag }),
      { status: 502, headers: CORS });
  },
};
