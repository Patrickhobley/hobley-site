import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv, keyOk } from "../../../lib/donations";
import { ensureSoundTable } from "../../../lib/sounds";

export const prerender = false;

// The overlay (needs the alert key) asks for the next sound or message that has not been played.
export const GET: APIRoute = async ({ url, locals }) => {
	const env = donationEnv(locals);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);
	await ensureSoundTable(env.DB);
	const next: any = await env.DB.prepare(
		"SELECT id, sound, text, voice, fx FROM sound_events WHERE played_at IS NULL ORDER BY created_at ASC LIMIT 1",
	).first();
	if (next) await env.DB.prepare("UPDATE sound_events SET played_at = ? WHERE id = ?").bind(Date.now(), next.id).run();
	return json({ next: next ? { id: next.id, sound: next.sound, text: next.text, fx: next.fx || "normal" } : null });
};
