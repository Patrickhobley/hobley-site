import type { APIRoute } from "astro";
import { json, sha256Hex } from "../../../lib/auth";
import { cleanText, donationEnv } from "../../../lib/donations";
import { MAX_TTS, VOICE_IDS } from "../../../lib/sounds";

export const prerender = false;

const PREVIEWS_PER_HOUR = 60; // per visitor, to keep the voice bill down

let ready = false;

// Public: lets a visitor hear their message on /sounds before sending it. Nothing goes to the stream.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	if (!env.AI) return json({ error: "Voices are not connected." }, 503);
	const body: any = await request.json().catch(() => ({}));
	const text = cleanText(body.text, MAX_TTS);
	if (!text) return json({ error: "Type something to say." }, 400);
	const voice = VOICE_IDS.includes(body.voice) ? body.voice : "helios";

	if (!ready) {
		await env.DB.prepare("CREATE TABLE IF NOT EXISTS tts_previews (who TEXT NOT NULL, created_at INTEGER NOT NULL)").run();
		await env.DB.prepare("CREATE INDEX IF NOT EXISTS tts_previews_who ON tts_previews (who, created_at)").run();
		ready = true;
	}
	const now = Date.now();
	const who = (await sha256Hex(`${env.ALERT_KEY || "salt"}:${request.headers.get("cf-connecting-ip") || "unknown"}`)).slice(0, 24);
	await env.DB.prepare("DELETE FROM tts_previews WHERE created_at < ?").bind(now - 3600_000).run();
	const n: any = await env.DB.prepare("SELECT COUNT(*) AS n FROM tts_previews WHERE who = ?").bind(who).first();
	if ((n?.n ?? 0) >= PREVIEWS_PER_HOUR) return json({ error: "That's a lot of previews. Try again later." }, 429);
	await env.DB.prepare("INSERT INTO tts_previews (who, created_at) VALUES (?, ?)").bind(who, now).run();

	try {
		const res: Response = await env.AI.run("@cf/deepgram/aura-1", { text, speaker: voice, encoding: "mp3" }, { returnRawResponse: true });
		if (!res.ok) throw new Error(`TTS ${res.status}`);
		return new Response(res.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
	} catch (err) {
		console.error("sounds/preview", err);
		return json({ error: "Voice failed." }, 502);
	}
};
