// Donations: PayPal checkout on /donate, and a queue that the /alerts stream overlay reads out loud.
//
// Secrets (Cloudflare dashboard > Workers > hobley-site > Settings > Variables and secrets):
//   PAYPAL_CLIENT_ID  - from your PayPal developer app (Live)
//   PAYPAL_SECRET     - from the same app
//   ALERT_KEY         - any long random password; it goes on the end of the OBS overlay link
//   PAYPAL_ENV        - optional: "sandbox" to test with fake money (leave unset for live)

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
}

export const donationEnv = (locals: any) => locals.runtime.env as DonationEnv;

export const paypalReady = (env: DonationEnv) => !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_SECRET);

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
