import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv, keyOk } from "../../../lib/donations";
import { MAX_NOTE_BYTES, queueSound } from "../../../lib/sounds";

export const prerender = false;

// Voice notes live in the site's KV store for at most 10 minutes, and are deleted as soon as the overlay plays them.
const TTL_SECONDS = 600;
const kv = (locals: any) => locals.runtime.env.MEDIA;

// Public: a visitor sends a short recording from /sounds.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	const type = (request.headers.get("content-type") || "").split(";")[0];
	if (!/^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a)$/.test(type)) return json({ error: "That isn't a voice recording." }, 400);
	const buf = await request.arrayBuffer();
	if (buf.byteLength < 500) return json({ error: "That recording is empty." }, 400);
	if (buf.byteLength > MAX_NOTE_BYTES) return json({ error: "Keep it under 15 seconds." }, 413);

	const ip = request.headers.get("cf-connecting-ip") || "unknown";
	const res = await queueSound(env.DB, { voiceNote: true }, ip, env.ALERT_KEY || "salt");
	if (!res.ok) return json({ error: res.error, wait: res.wait }, res.status);
	await kv(locals).put(`vn:${res.id}`, buf, { expirationTtl: TTL_SECONDS, metadata: { type } });
	return json({ ok: true });
};

// Overlay only (needs the alert key): fetch a note once, then it is deleted.
export const GET: APIRoute = async ({ url, locals }) => {
	const env = donationEnv(locals);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);
	const key = `vn:${String(url.searchParams.get("id") || "")}`;
	const { value, metadata } = await kv(locals).getWithMetadata(key, "arrayBuffer");
	if (!value) return json({ error: "Gone." }, 404);
	await kv(locals).delete(key);
	return new Response(value, { headers: { "content-type": (metadata as any)?.type || "audio/webm", "cache-control": "no-store" } });
};
