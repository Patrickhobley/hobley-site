import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { CURRENCY, MAX_MESSAGE, MAX_NAME, cleanText, createStripeSession, donationEnv, ensureTable, parseAmount, stripeReady } from "../../../lib/donations";

export const prerender = false;

// Step 1 of a Stripe donation: make a checkout page and remember the donor's name and message against it.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	if (!stripeReady(env)) return json({ error: "Donations are not switched on yet." }, 503);

	const origin = request.headers.get("origin");
	if (!origin || new URL(origin).host !== new URL(request.url).host) return json({ error: "Request not allowed." }, 403);

	const body: any = await request.json().catch(() => ({}));
	const amount = parseAmount(body.amount);
	if (!amount) return json({ error: "Pick an amount between £1 and £1,000." }, 400);
	const name = cleanText(body.name, MAX_NAME) || "Someone";
	const message = cleanText(body.message, MAX_MESSAGE);

	try {
		await ensureTable(env.DB);
		const session = await createStripeSession(env, amount, new URL(request.url).origin);
		await env.DB.prepare("INSERT INTO donations (id, name, message, amount, currency, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
			.bind(session.id, name, message, amount, CURRENCY, Date.now())
			.run();
		await env.DB.prepare("DELETE FROM donations WHERE status = 'pending' AND created_at < ?").bind(Date.now() - 2 * 86400000).run();
		return json({ url: session.url });
	} catch (err) {
		console.error("donate/stripe", err);
		return json({ error: "Card payments are not responding. Please try again in a minute." }, 502);
	}
};
