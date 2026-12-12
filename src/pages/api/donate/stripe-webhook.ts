import type { APIRoute } from "astro";
import { donationEnv, ensureTable, stripeSignatureOk } from "../../../lib/donations";

export const prerender = false;

// Stripe calls this when a donation is paid. Only then does it join the stream read-out queue.
// Bank payments can take a moment, so "completed but not yet paid" waits for async_payment_succeeded.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	const body = await request.text();
	if (!(await stripeSignatureOk(env, request.headers.get("stripe-signature"), body))) return new Response("Bad signature", { status: 400 });

	const event: any = JSON.parse(body);
	const session = event?.data?.object;
	const paid =
		(event.type === "checkout.session.completed" && session?.payment_status === "paid") ||
		event.type === "checkout.session.async_payment_succeeded";
	if (paid && session?.id) {
		await ensureTable(env.DB);
		const amount = typeof session.amount_total === "number" ? (session.amount_total / 100).toFixed(2) : null;
		await env.DB.prepare(
			"UPDATE donations SET status = 'paid', paid_at = ?, amount = COALESCE(?, amount), currency = COALESCE(?, currency) WHERE id = ? AND status = 'pending'",
		)
			.bind(Date.now(), amount, session.currency ? String(session.currency).toUpperCase() : null, session.id)
			.run();
	}
	return new Response("ok");
};
