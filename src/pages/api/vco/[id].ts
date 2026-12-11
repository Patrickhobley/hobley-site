import type { APIRoute } from 'astro';
import { groups } from '../../../lib/vco';

export const prerender = false;

const allowed = new Set(groups.flatMap((g) => g.ids));

// Passes one listed photo through from Drive as a download, so the visitor stays on this site.
export const GET: APIRoute = async ({ params }) => {
	const id = params.id ?? '';
	if (!allowed.has(id)) return new Response('Not found', { status: 404 });
	const res = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, {
		// Cloudflare keeps a copy near the visitor, so the second download of a photo is much faster.
		cf: { cacheEverything: true, cacheTtl: 60 * 60 * 24 * 30 },
	} as RequestInit);
	const type = res.headers.get('content-type') ?? '';
	if (!res.ok || type.startsWith('text/html'))
		return new Response('This photo could not be downloaded just now. Please try again in a few minutes.', { status: 502 });
	const headers = new Headers({
		'content-type': type || 'image/jpeg',
		'content-disposition': res.headers.get('content-disposition') ?? `attachment; filename="vco-${id}.jpg"`,
		'x-robots-tag': 'noindex',
		'cache-control': 'public, max-age=86400',
	});
	const length = res.headers.get('content-length');
	if (length) headers.set('content-length', length);
	return new Response(res.body, { headers });
};
