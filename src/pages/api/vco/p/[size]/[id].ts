import type { APIRoute } from 'astro';
import { groups } from '../../../../../lib/vco';

export const prerender = false;

const allowed = new Set(groups.flatMap((g) => g.ids));
const WIDTH: Record<string, number> = { s: 480, l: 1600 };

// Preview images. Google Drive takes seconds to make each one, so the first copy is kept
// in the site's KV store and every visit after that is served from Cloudflare straight away.
// The full-size originals stay on Drive.
export const GET: APIRoute = async ({ params, locals }) => {
	const { size = '', id = '' } = params;
	if (!allowed.has(id) || !WIDTH[size]) return new Response('Not found', { status: 404 });
	const headers = { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex' };
	const env = (locals as any).runtime.env;
	const key = `vco/${size}/${id}`;
	const kept = await env.MEDIA.get(key, 'arrayBuffer');
	if (kept) return new Response(kept, { headers });

	const res = await fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w${WIDTH[size]}`);
	const type = res.headers.get('content-type') ?? '';
	if (!res.ok || !type.startsWith('image/')) return new Response('Preview not ready', { status: 502 });
	const body = await res.arrayBuffer();
	(locals as any).runtime.ctx.waitUntil(env.MEDIA.put(key, body));
	return new Response(body, { headers: { ...headers, 'content-type': type } });
};
