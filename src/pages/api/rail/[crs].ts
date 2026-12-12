import type { APIRoute } from 'astro';
import { getBoard, type RailEnv } from '../../../lib/rail';

export const prerender = false;

const json = (data: unknown, status = 200, cache = 'no-store') =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

// Live departures for one station. Answers are shared for 20 seconds so busy pages don't use up the key.
export const GET: APIRoute = async ({ params, locals, request }) => {
	const env = (locals as any).runtime.env as RailEnv;
	const crs = String(params.crs ?? '').toUpperCase();
	if (!/^[A-Z]{3}$/.test(crs)) return json({ error: 'Station codes are three letters, like UCK.' }, 400);
	if (!env.RAIL_API_KEY) return json({ error: 'Live train times are not switched on yet.' }, 503);

	const cache = (caches as any).default as Cache;
	const key = new Request(new URL(`/api/rail/${crs}`, request.url).href);
	const hit = await cache.match(key);
	if (hit) return hit;
	try {
		const res = json(await getBoard(env, crs), 200, 'public, max-age=20');
		(locals as any).runtime.ctx.waitUntil(cache.put(key, res.clone()));
		return res;
	} catch (e: any) {
		console.error('rail', e);
		return json({ error: e?.code === 'key' ? 'The National Rail key was turned down. Check RAIL_API_KEY.' : 'National Rail is not answering. Trying again shortly.' }, 502);
	}
};
