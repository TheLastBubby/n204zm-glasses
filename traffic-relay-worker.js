// N204ZM Traffic relay — Cloudflare Worker (free tier is plenty).
//
// Why: adsb.fi / adsb.lol don't send CORS headers, so the glasses web app
// can't read them directly from GitHub Pages. This worker fetches server-side
// and re-serves with CORS. Until it's deployed, traffic.html falls back to
// public relays (allorigins / codetabs), which are slow and flaky.
//
// Deploy (2 minutes):
//   1. dash.cloudflare.com -> Workers & Pages -> Create -> Worker
//   2. Replace the template code with this file, Deploy
//   3. Copy the *.workers.dev URL, put it in WORKER_URL at the top of
//      traffic.html, push. The app then uses this as primary source.
//
// App calls:  GET /v2/point/<lat>/<lon>/<radius_nm>

const UPSTREAMS = [
  (lat, lon, nm) => `https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${nm}`,
  (lat, lon, nm) => `https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/${nm}`,
];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "content-type": "application/json",
  "cache-control": "no-store",
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const { pathname } = new URL(request.url);
    const m = pathname.match(/^\/v2\/point\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(\d+)\/?$/);
    if (!m) {
      return new Response(JSON.stringify({ error: "use /v2/point/<lat>/<lon>/<nm>" }),
        { status: 400, headers: CORS });
    }
    const [, lat, lon, nm] = m;
    for (const build of UPSTREAMS) {
      try {
        const r = await fetch(build(lat, lon, nm), {
          headers: { "user-agent": "N204ZM-Traffic/1.0 (personal glasses app)" },
        });
        if (!r.ok) continue;
        const data = await r.json();
        if (Array.isArray(data.aircraft) || Array.isArray(data.ac)) {
          return new Response(JSON.stringify(data), { status: 200, headers: CORS });
        }
      } catch (e) { /* try next upstream */ }
    }
    return new Response(JSON.stringify({ error: "all upstreams failed" }),
      { status: 502, headers: CORS });
  },
};
