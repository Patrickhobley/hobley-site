// National Rail live departure boards, from Darwin via the Rail Data Marketplace (free, needs a key).
//
// Secrets (Cloudflare dashboard > Workers > hobley-site > Settings > Variables and secrets):
//   RAIL_API_KEY   - Rail Data Marketplace > "Live Departure Board" product > Consumer key
//   RAIL_BOARD_URL - optional: the product's GetDepBoardWithDetails address if it differs from the one below
//                    (put {crs} where the station code goes)

const DEFAULT_URL = 'https://api1.raildata.org.uk/1010-live-departure-board-dep/LDBWS/api/20220120/GetDepBoardWithDetails/{crs}';

export interface RailEnv { RAIL_API_KEY?: string; RAIL_BOARD_URL?: string }

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);
const places = (v: any) => list(v).map((p) => text(p?.locationName) + (p?.via ? ` ${text(p.via)}` : '')).filter(Boolean).join(' & ');
// Darwin's JSON sometimes wraps arrays one level deeper ({ callingPoint: [...] }).
const calls = (v: any) =>
	list(v)
		.flatMap((g) => list(g?.callingPoint ?? g))
		.map((c) => ({ name: text(c?.locationName), crs: text(c?.crs), st: text(c?.st), et: text(c?.et) || text(c?.at) }))
		.filter((c) => c.name);

export async function getBoard(env: RailEnv, crs: string, rows = 20) {
	const url = (env.RAIL_BOARD_URL || DEFAULT_URL).replace('{crs}', crs) + `?numRows=${rows}&timeWindow=120`;
	const res = await fetch(url, { headers: { 'x-apikey': env.RAIL_API_KEY ?? '', accept: 'application/json' } });
	if (res.status === 401 || res.status === 403) throw Object.assign(new Error('bad key'), { code: 'key' });
	if (!res.ok) throw new Error(`Darwin said ${res.status}`);
	const b: any = await res.json();
	return {
		name: text(b.locationName),
		crs: text(b.crs) || crs,
		at: text(b.generatedAt),
		notes: list(b.nrccMessages).map((m) => text(m?.Value ?? m?.value ?? m).replace(/<[^>]*>/g, '').trim()).filter(Boolean),
		trains: list(b.trainServices ?? b.trainServices?.service).map((t) => ({
			id: text(t.serviceID),
			std: text(t.std),
			etd: text(t.etd),
			platform: text(t.platform),
			operator: text(t.operator),
			to: places(t.destination),
			from: places(t.origin),
			cancelled: !!t.isCancelled,
			reason: text(t.cancelReason) || text(t.delayReason),
			length: Number(t.length) || 0,
			stops: calls(t.subsequentCallingPoints),
		})),
		busOnly: list(b.busServices).length > 0 && !list(b.trainServices).length,
	};
}
