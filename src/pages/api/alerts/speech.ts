import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv, keyOk, spokenLine } from "../../../lib/donations";

export const prerender = false;

// British voices from Deepgram Aura on Workers AI: helios (male) and athena (female).
const VOICES = ["helios", "athena", "angus", "asteria", "orion", "luna", "zeus", "stella"];

// Turns one donation into an MP3 the overlay plays (OBS can't use the browser's built-in voices).
export const GET: APIRoute = async ({ url, locals }) => {
	const env = donationEnv(locals);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);
	if (!env.AI) return json({ error: "Workers AI is not connected." }, 503);

	const d: any = await env.DB.prepare("SELECT name, amount, currency, message FROM donations WHERE id = ?")
		.bind(String(url.searchParams.get("id") || ""))
		.first();
	if (!d) return json({ error: "Not found." }, 404);

	const voice = VOICES.includes(url.searchParams.get("voice") || "") ? url.searchParams.get("voice")! : "helios";
	try {
		const res: Response = await env.AI.run(
			"@cf/deepgram/aura-1",
			{ text: spokenLine(d), speaker: voice, encoding: "mp3" },
			{ returnRawResponse: true },
		);
		if (!res.ok) throw new Error(`TTS ${res.status}`);
		return new Response(res.body, {
			headers: { "content-type": "audio/mpeg", "cache-control": "private, max-age=3600" },
		});
	} catch (err) {
		console.error("alerts/speech", err);
		return json({ error: "Voice failed." }, 502);
	}
};
