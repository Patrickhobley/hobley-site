// Donations: PayPal checkout on /donate, and a queue that the /alerts stream overlay reads out loud.
//
// Secrets (Cloudflare dashboard > Workers > hobley-site > Settings > Variables and secrets):
//   PAYPAL_CLIENT_ID  - from your PayPal developer app (Live)
//   PAYPAL_SECRET     - from the same app
//   ALERT_KEY         - any long random password; it goes on the end of the OBS overlay link
//   PAYPAL_ENV        - optional: "sandbox" to test with fake money (leave unset for live)
//
// Stripe (used instead of PayPal when set; Stripe pays out to your bank account):
//   STRIPE_SECRET_KEY     - Stripe dashboard > Developers > API keys > Secret key (sk_live_...)
//   STRIPE_WEBHOOK_SECRET - Stripe dashboard > Developers > Webhooks > your hobley.me endpoint > Signing secret (whsec_...)
//   Webhook URL: https://hobley.me/api/donate/stripe-webhook
//   Events: checkout.session.completed, checkout.session.async_payment_succeeded

export const CURRENCY = "GBP";
export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 1000;
export const MAX_MESSAGE = 200;
export const MAX_NAME = 40;

export interface DonationEnv {
	DB: any;
	AI?: any;
	PAYPAL_CLIENT_ID?: string;
	PAYPAL_SECRET?: string;
	PAYPAL_ENV?: string;
	ALERT_KEY?: string;
	STRIPE_SECRET_KEY?: string;
	STRIPE_WEBHOOK_SECRET?: string;
}

export const donationEnv = (locals: any) => locals.runtime.env as DonationEnv;

export const paypalReady = (env: DonationEnv) => !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_SECRET);
export const stripeReady = (env: DonationEnv) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

const apiBase = (env: DonationEnv) =>
	env.PAYPAL_ENV === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";

let tableReady = false;
export async function ensureTable(db: any) {
	if (tableReady) return;
	await db
		.prepare(
			`CREATE TABLE IF NOT EXISTS donations (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				message TEXT NOT NULL DEFAULT '',
				amount TEXT NOT NULL,
				currency TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'pending',
				created_at INTEGER NOT NULL,
				paid_at INTEGER,
				shown_at INTEGER
			)`,
		)
		.run();
	await db.prepare("CREATE INDEX IF NOT EXISTS donations_queue ON donations (status, shown_at, paid_at)").run();
	tableReady = true;
}

// --- Cleaning what donors type -------------------------------------------------------------

// Words that never get read out on stream. Add to this list if anything slips through.
const BLOCKED = [
	"fuck", "shit", "cunt", "bitch", "bastard", "wank", "twat", "dick", "cock", "pussy", "slut", "whore",
	"nigger", "nigga", "faggot", "fag", "retard", "spastic", "paki", "kike", "tranny",
];
const blockedRe = new RegExp(`\\b(?:mother)?(${BLOCKED.join("|")})(?:s|es|ing|in|er|ers|ed|y|head|face|wit)?\\b`, "gi");

export function cleanText(input: unknown, max: number) {
	return String(input ?? "")
		.normalize("NFKC")
		.replace(/[\u0000-\u001f\u007f<>]/g, " ")
		.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "") // no links read out
		.replace(blockedRe, "beep")
		.replace(/(.)\1{5,}/g, "$1$1$1") // "aaaaaaaaaa" -> "aaa"
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, max);
}

export function parseAmount(input: unknown) {
	const n = Math.round(Number(input) * 100) / 100;
	if (!Number.isFinite(n) || n < MIN_AMOUNT || n > MAX_AMOUNT) return null;
	return n.toFixed(2);
}

// --- PayPal --------------------------------------------------------------------------------

async function accessToken(env: DonationEnv) {
	const res = await fetch(`${apiBase(env)}/v1/oauth2/token`, {
		method: "POST",
		headers: {
			authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_SECRET}`)}`,
			"content-type": "application/x-www-form-urlencoded",
		},
		body: "grant_type=client_credentials",
	});
	if (!res.ok) throw new Error(`PayPal sign-in failed (${res.status})`);
	return ((await res.json()) as any).access_token as string;
}

export async function createOrder(env: DonationEnv, amount: string) {
	const token = await accessToken(env);
	const res = await fetch(`${apiBase(env)}/v2/checkout/orders`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify({
			intent: "CAPTURE",
			purchase_units: [
				{
					description: "Donation to Patrick Hobley",
					amount: { currency_code: CURRENCY, value: amount },
				},
			],
			application_context: { brand_name: "hobley.me", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" },
		}),
	});
	const data: any = await res.json();
	if (!res.ok || !data.id) throw new Error(`PayPal order failed (${res.status})`);
	return data.id as string;
}

/** Takes the money for an approved order. Returns the captured amount, or null if it did not complete. */
export async function captureOrder(env: DonationEnv, orderId: string) {
	const token = await accessToken(env);
	const res = await fetch(`${apiBase(env)}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "paypal-request-id": `cap-${orderId}` },
	});
	const data: any = await res.json().catch(() => ({}));
	// Already captured earlier (e.g. a double click): look the order up instead.
	const order = res.ok ? data : data?.details?.[0]?.issue === "ORDER_ALREADY_CAPTURED" ? await getOrder(env, token, orderId) : null;
	const capture = order?.purchase_units?.[0]?.payments?.captures?.[0];
	if (!order || order.status !== "COMPLETED" || !capture || capture.status === "DECLINED" || capture.status === "FAILED") {
		return { ok: false as const, issue: data?.details?.[0]?.issue || data?.name || "NOT_COMPLETED" };
	}
	return {
		ok: true as const,
		amount: String(capture.amount?.value ?? ""),
		currency: String(capture.amount?.currency_code ?? CURRENCY),
		payerName: String(order.payer?.name?.given_name ?? ""),
	};
}

async function getOrder(env: DonationEnv, token: string, orderId: string) {
	const res = await fetch(`${apiBase(env)}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
		headers: { authorization: `Bearer ${token}` },
	});
	return res.ok ? res.json() : null;
}

// --- Alerts --------------------------------------------------------------------------------

/** Constant-time check of the overlay key. */
export function keyOk(env: DonationEnv, given: string | null) {
	const want = env.ALERT_KEY || "";
	if (!want || !given || given.length !== want.length) return false;
	let diff = 0;
	for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
	return diff === 0;
}

const SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€" };
export const money = (amount: string, currency: string) => {
	const n = Number(amount);
	const text = Number.isInteger(n) ? String(n) : n.toFixed(2);
	return `${SYMBOLS[currency] ?? ""}${text}${SYMBOLS[currency] ? "" : ` ${currency}`}`;
};

/** What the voice says, e.g. "Sam donated 5 pounds. Love the photos!" */
export function spokenLine(d: { name: string; amount: string; currency: string; message: string }) {
	const n = Number(d.amount);
	const pounds = Math.floor(n);
	const pence = Math.round((n - pounds) * 100);
	let sum: string;
	if (d.currency === "GBP") {
		sum = `${pounds} ${pounds === 1 ? "pound" : "pounds"}${pence ? ` ${pence}` : ""}`;
	} else {
		sum = `${d.amount} ${d.currency}`;
	}
	const msg = d.message ? ` ${/[.!?]$/.test(d.message) ? d.message : `${d.message}.`}` : "";
	return `${d.name} donated ${sum}.${msg}`;
}

// --- Stripe --------------------------------------------------------------------------------

/** Makes a Stripe Checkout page for one donation. Returns its id and the link to send the donor to. */
export async function createStripeSession(env: DonationEnv, amount: string, origin: string) {
	const form = new URLSearchParams({
		mode: "payment",
		submit_type: "donate",
		"line_items[0][quantity]": "1",
		"line_items[0][price_data][currency]": CURRENCY.toLowerCase(),
		"line_items[0][price_data][unit_amount]": String(Math.round(Number(amount) * 100)),
		"line_items[0][price_data][product_data][name]": "Donation to Patrick Hobley",
		success_url: `${origin}/donate?thanks=1`,
		cancel_url: `${origin}/donate?cancelled=1`,
	});
	const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
		method: "POST",
		headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
		body: form,
	});
	const data: any = await res.json().catch(() => ({}));
	if (!res.ok || !data.id || !data.url) throw new Error(`Stripe checkout failed (${res.status}) ${data?.error?.message ?? ""}`);
	return { id: data.id as string, url: data.url as string };
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Checks that a webhook really came from Stripe (Stripe-Signature header, signed within 5 minutes). */
export async function stripeSignatureOk(env: DonationEnv, header: string | null, body: string) {
	if (!header || !env.STRIPE_WEBHOOK_SECRET) return false;
	const parts = header.split(",").map((p) => p.split("="));
	const t = parts.find(([k]) => k === "t")?.[1];
	const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
	if (!t || !sigs.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const want = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)));
	return sigs.some((sig) => {
		if (sig.length !== want.length) return false;
		let diff = 0;
		for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
		return diff === 0;
	});
}
