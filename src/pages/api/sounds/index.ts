import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv } from "../../../lib/donations";
import { queueSound } from "../../../lib/sounds";

export const prerender = false;

// Public: a visitor presses a button or sends a message on /sounds.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	const body: any = await request.json().catch(() => ({}));
	const ip = request.headers.get("cf-connecting-ip") || "unknown";
	const res = await queueSound(env.DB, body, ip, env.ALERT_KEY || "salt");
	if (!res.ok) return json({ error: res.error, wait: res.wait }, res.status);
	return json({ ok: true, wait: res.wait });
};
