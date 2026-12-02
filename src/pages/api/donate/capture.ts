import type { APIRoute } from "astro";
import { json } from "../../../lib/auth";
import { captureOrder, donationEnv, ensureTable, paypalReady } from "../../../lib/donations";

export const prerender = false;

// Step 2: the donor approved in PayPal, so take the payment. Only a completed payment joins the alert queue.
export const POST: APIRoute = async ({ request, locals }) => {
	const env = donationEnv(locals);
	if (!paypalReady(env)) return json({ error: "Donations are not switched on yet." }, 503);

	const origin = request.headers.get("origin");
	if (!origin || new URL(origin).host !== new URL(request.url).host) return json({ error: "Request not allowed." }, 403);

	const body: any = await request.json().catch(() => ({}));
	const id = String(body.id || "").replace(/[^A-Z0-9-]/gi, "").slice(0, 64);
	if (!id) return json({ error: "Missing order." }, 400);

	await ensureTable(env.DB);
	const row: any = await env.DB.prepare("SELECT status FROM donations WHERE id = ?").bind(id).first();
	if (!row) return json({ error: "That order was not started on this site." }, 404);
	if (row.status === "paid") return json({ ok: true });

	try {
		const result = await captureOrder(env, id);
		if (!result.ok) {
			// INSTRUMENT_DECLINED means the donor can pick another card/funding source and try again
			return json({ error: "The payment did not go through.", issue: result.issue }, 402);
		}
		await env.DB.prepare("UPDATE donations SET status = 'paid', amount = ?, currency = ?, paid_at = ? WHERE id = ? AND status = 'pending'")
			.bind(result.amount, result.currency, Date.now(), id)
			.run();
		return json({ ok: true });
	} catch (err) {
		console.error("donate/capture", err);
		return json({ error: "PayPal is not responding. If money left your account, email patrick@hobley.me and it will be sorted." }, 502);
	}
};
