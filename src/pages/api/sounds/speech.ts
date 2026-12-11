import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv, keyOk } from "../../../lib/donations";
import { VOICE_IDS } from "../../../lib/sounds";

export const prerender = false;

// Turns one visitor message into an MP3 for the overlay (needs the alert key, so only the overlay can use it).
export const GET: APIRoute = async ({ url, locals }) => {
	const env = donationEnv(locals);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);
	if (!env.AI) return json({ error: "Workers AI is not connected." }, 503);
	const row: any = await env.DB.prepare("SELECT text, voice FROM sound_events WHERE id = ? AND sound = 'tts'")
		.bind(String(url.searchParams.get("id") || ""))
		.first();
	if (!row?.text) return json({ error: "Not found." }, 404);
	const voice = VOICE_IDS.includes(row.voice) ? row.voice : "helios";
	try {
		const res: Response = await env.AI.run("@cf/deepgram/aura-1", { text: row.text, speaker: voice, encoding: "mp3" }, { returnRawResponse: true });
		if (!res.ok) throw new Error(`TTS ${res.status}`);
		return new Response(res.body, { headers: { "content-type": "audio/mpeg", "cache-control": "private, max-age=3600" } });
	} catch (err) {
		console.error("sounds/speech", err);
		return json({ error: "Voice failed." }, 502);
	}
};
