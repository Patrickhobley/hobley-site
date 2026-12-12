import type { APIRoute } from 'astro';

export const prerender = false;

// Live bus positions anywhere in England, from the Department for Transport's Bus Open Data Service (free, needs a key).
// Secret: BODS_API_KEY - data.bus-data.dft.gov.uk > Account settings > API key.

const json = (data: unknown, status = 200, cache = 'no-store') =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

const tag = (xml: string, name: string) => {
	const m = xml.match(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`));
	return m ? m[1].replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : '';
};

/** The SIRI-VM XML, boiled down to one entry per bus. */
export function shapeSiri(xml: string) {
	const buses = [];
	for (const m of xml.matchAll(/<(?:\w+:)?VehicleActivity>([\s\S]*?)<\/(?:\w+:)?VehicleActivity>/g)) {
		const a = m[1];
		const lat = Number(tag(a, 'Latitude'));
		const lon = Number(tag(a, 'Longitude'));
		if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon)) continue;
		buses.push({
			id: `${tag(a, 'OperatorRef')}-${tag(a, 'VehicleRef')}`,
			line: tag(a, 'PublishedLineName') || tag(a, 'LineRef'),
			op: tag(a, 'OperatorRef'),
			to: tag(a, 'DestinationName').replace(/_/g, ' '),
			from: tag(a, 'OriginName').replace(/_/g, ' '),
			dir: tag(a, 'DirectionRef'),
			lat: Math.round(lat * 1e5) / 1e5,
			lon: Math.round(lon * 1e5) / 1e5,
			bearing: Number(tag(a, 'Bearing')) || null,
			at: tag(a, 'RecordedAtTime'),
		});
	}
	// The same bus can appear twice; keep its newest position.
	const best = new Map<string, (typeof buses)[number]>();
	for (const b of buses) if (!best.has(b.id) || best.get(b.id)!.at < b.at) best.set(b.id, b);
	return [...best.values()];
}

export const GET: APIRoute = async ({ url, locals, request }) => {
	const env = (locals as any).runtime.env as { BODS_API_KEY?: string };
	if (!env.BODS_API_KEY) return json({ error: 'Live bus positions are not switched on yet.' }, 503);
	// Snap the box to a 0.05° grid so nearby visitors share one cached answer.
	const box = String(url.searchParams.get('box') ?? '').split(',').map(Number);
	if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) return json({ error: 'Bad area.' }, 400);
	const [w, s, e, n] = [Math.floor(box[0] * 20) / 20, Math.floor(box[1] * 20) / 20, Math.ceil(box[2] * 20) / 20, Math.ceil(box[3] * 20) / 20];
	if (e - w > 0.8 || n - s > 0.6 || w < -6.5 || e > 2 || s < 49.8 || n > 56) return json({ error: 'Zoom in a little to see buses.' }, 400);

	const cache = (caches as any).default as Cache;
	const key = new Request(new URL(`/api/mainbus?box=${w},${s},${e},${n}`, request.url).href);
	const hit = await cache.match(key);
	if (hit) return hit;
	try {
		const res = await fetch(`https://data.bus-data.dft.gov.uk/api/v1/datafeed/?boundingBox=${w},${s},${e},${n}&api_key=${encodeURIComponent(env.BODS_API_KEY)}`);
		if (res.status === 401 || res.status === 403) return json({ error: 'The bus data key was turned down. Check BODS_API_KEY.' }, 502);
		if (!res.ok) throw new Error(`BODS said ${res.status}`);
		const out = json({ buses: shapeSiri(await res.text()), at: Date.now() }, 200, 'public, max-age=15');
		(locals as any).runtime.ctx.waitUntil(cache.put(key, out.clone()));
		return out;
	} catch (err) {
		console.error('mainbus', err);
		return json({ error: 'Bus data is not answering. Trying again shortly.' }, 502);
	}
};
