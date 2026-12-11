import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { donationEnv, ensureTable, keyOk, money } from "../../../lib/donations";

export const prerender = false;

const TEST_NAMES = ["Test Donor", "Sam", "Jess", "Big Dave"];
const TEST_MESSAGES = ["This is a test alert. Looking good!", "Love the photos, keep it up!", "", "Play some jungle!"];

const shape = (d: any) => ({
	id: d.id,
	name: d.name,
	amount: d.amount,
	currency: d.currency,
	message: d.message,
	display: money(d.amount, d.currency),
});

// The OBS overlay asks for the next donation that has not been read out yet.
export const GET: APIRoute = async ({ url, locals }) => {
	const env = donationEnv(locals);
	if (!env.ALERT_KEY) return json({ error: "Set the ALERT_KEY secret in Cloudflare first." }, 503);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);

	await ensureTable(env.DB);
	const next = await env.DB.prepare(
		"SELECT * FROM donations WHERE status IN ('paid', 'test') AND shown_at IS NULL ORDER BY paid_at ASC LIMIT 1",
	).first();
	return json({ next: next ? shape(next) : null });
};

// done: mark one as read out. test: queue a fake donation. replay: read the last real one again.
export const POST: APIRoute = async ({ url, request, locals }) => {
	const env = donationEnv(locals);
	if (!env.ALERT_KEY) return json({ error: "Set the ALERT_KEY secret in Cloudflare first." }, 503);
	if (!keyOk(env, url.searchParams.get("key"))) return json({ error: "Wrong key." }, 403);

	await ensureTable(env.DB);
	const body: any = await request.json().catch(() => ({}));
	const now = Date.now();

	if (body.action === "done") {
		await env.DB.prepare("UPDATE donations SET shown_at = ? WHERE id = ?").bind(now, String(body.id || "")).run();
		// Test alerts are not kept, but wait a few minutes so the voice can still be made for this one
		await env.DB.prepare("DELETE FROM donations WHERE status = 'test' AND shown_at IS NOT NULL AND shown_at < ?").bind(now - 5 * 60_000).run();
		return json({ ok: true });
	}

	if (body.action === "test") {
		const i = Math.floor(Math.random() * TEST_NAMES.length);
		const amount = [3, 5, 10, 20, 2.5][Math.floor(Math.random() * 5)].toFixed(2);
		await env.DB.prepare(
			"INSERT INTO donations (id, name, message, amount, currency, status, created_at, paid_at) VALUES (?, ?, ?, ?, 'GBP', 'test', ?, ?)",
		)
			.bind(`test-${crypto.randomUUID()}`, TEST_NAMES[i], TEST_MESSAGES[i], amount, now, now)
			.run();
		return json({ ok: true });
	}

	if (body.action === "replay") {
		const last: any = await env.DB.prepare("SELECT id FROM donations WHERE status = 'paid' AND shown_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1").first();
		if (!last) return json({ error: "No donations yet." }, 404);
		await env.DB.prepare("UPDATE donations SET shown_at = NULL WHERE id = ?").bind(last.id).run();
		return json({ ok: true });
	}

	return json({ error: "Unknown action." }, 400);
};
