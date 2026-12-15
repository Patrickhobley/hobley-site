import type { APIRoute } from 'astro';
import { getRealBoard, RailError, type BoardQuery, type RealEnv } from '../../../lib/real-rail';

export const prerender = false;

const json = (data: unknown, status = 200, cache = 'no-store') =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

const crsOf = (v: string | null) => (v ?? '').toUpperCase();
const intIn = (v: string | null, min: number, max: number, fallback: number) => {
	const n = Number.parseInt(v ?? '', 10);
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// One station board, departures or arrivals, optionally only trains calling at a second station.
// Only station codes and times go upstream; nothing about a shop ever reaches the server.
export const GET: APIRoute = async ({ url, locals }) => {
	const env = (locals as any).runtime.env as RealEnv;
	const p = url.searchParams;
	const crs = crsOf(p.get('crs'));
	const filterCrs = crsOf(p.get('to') || p.get('from'));
	if (!/^[A-Z]{3}$/.test(crs)) return json({ error: 'Station codes are three letters, like BTN.' }, 400);
	if (filterCrs && !/^[A-Z]{3}$/.test(filterCrs)) return json({ error: 'The "calling at" station code is not valid.' }, 400);
	if (!env.RAIL_API_KEY) return json({ error: 'Live train times are not switched on yet.' }, 503);

	const q: BoardQuery = {
		crs,
		type: p.get('type') === 'arr' ? 'arr' : 'dep',
		filterCrs: filterCrs || undefined,
		filterType: p.get('from') ? 'from' : 'to',
		offset: intIn(p.get('offset'), -120, 120, 0),
		window: intIn(p.get('window'), 10, 120, 120),
		rows: intIn(p.get('rows'), 1, 30, 20),
	};

	// Share each answer for 15 seconds so busy pages do not use up the key.
	const cache: Cache | undefined = typeof caches === 'undefined' ? undefined : (caches as any).default;
	const key = new Request(new URL(`/api/real/board?${[...Object.entries(q)].sort().map(([k, v]) => `${k}=${v ?? ''}`).join('&')}`, url).href);
	const hit = await cache?.match(key);
	if (hit) return hit;

	try {
		const res = json(await getRealBoard(env, q), 200, 'public, max-age=15');
		if (cache) (locals as any).runtime.ctx.waitUntil(cache.put(key, res.clone()));
		return res;
	} catch (e: any) {
		console.error('real board', e);
		const code = e instanceof RailError ? e.code : 'down';
		const msg =
			code === 'key'
				? 'The National Rail key was turned down. Check RAIL_API_KEY.'
				: code === 'arr'
					? 'Arrival boards need the Live Arrival Board product on Rail Data Marketplace (set RAIL_ARR_API_KEY, and RAIL_ARR_URL if its address differs). Departures still work.'
					: code === 'bad'
						? 'National Rail did not recognise that station or filter.'
						: 'National Rail is not answering. Trying again shortly.';
		return json({ error: msg }, code === 'bad' ? 400 : 502);
	}
};
