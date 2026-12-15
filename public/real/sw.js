// Lets /real open with no signal once it has loaded. Live times always come from the network.
// Pages and scripts: network first, so a new version is never held back; the saved copy is only the fallback.
const CACHE = 'real-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
	);
});

self.addEventListener('fetch', (e) => {
	const req = e.request;
	const url = new URL(req.url);
	if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
	e.respondWith(
		fetch(req)
			.then((res) => {
				if (res.ok && res.type === 'basic') {
					const copy = res.clone();
					caches.open(CACHE).then((c) => c.put(req, copy));
				}
				return res;
			})
			.catch(async () => (await caches.match(req)) || (req.mode === 'navigate' ? await caches.match('/real/') : undefined) || Response.error()),
	);
});
