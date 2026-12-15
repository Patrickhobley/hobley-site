// Live boards for the /real page: departures or arrivals, with the calling points before and after, from Darwin
// via the Rail Data Marketplace. It uses the same RAIL_API_KEY as the /mainline page.
//
// Secrets (Cloudflare dashboard > Workers > hobley-site > Settings > Variables and secrets):
//   RAIL_API_KEY      - the "Live Departure Board" consumer key (already used by /mainline)
//   RAIL_BOARD_URL    - optional: the departures address if it differs from the default (put {crs} where the code goes)
//   RAIL_ARR_API_KEY  - optional: consumer key for an arrivals product (falls back to RAIL_API_KEY)
//   RAIL_ARR_URL      - optional: arrivals address, ending GetArrBoardWithDetails/{crs}

const DEP_URL = 'https://api1.raildata.org.uk/1010-live-departure-board-dep/LDBWS/api/20220120/GetDepBoardWithDetails/{crs}';
const ARR_URL = 'https://api1.raildata.org.uk/1010-live-arrival-board-arr/LDBWS/api/20220120/GetArrBoardWithDetails/{crs}';

export interface RealEnv {
	RAIL_API_KEY?: string;
	RAIL_BOARD_URL?: string;
	RAIL_ARR_API_KEY?: string;
	RAIL_ARR_URL?: string;
}

export interface BoardQuery {
	crs: string;
	type: 'dep' | 'arr';
	filterCrs?: string;
	filterType?: 'to' | 'from';
	offset: number;
	window: number;
	rows: number;
}

const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const list = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);
const strip = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

const places = (v: any) =>
	list(v)
		.map((p) => ({ name: text(p?.locationName), crs: text(p?.crs), via: text(p?.via) }))
		.filter((p) => p.name);
const joined = (p: ReturnType<typeof places>) => p.map((x) => x.name + (x.via ? ` ${x.via}` : '')).join(' & ');

// Darwin's JSON wraps calling points one level deeper ({ callingPoint: [...] }), once per portion of the train.
const calls = (v: any) =>
	list(v).flatMap((g, gi) =>
		list(g?.callingPoint ?? g)
			.map((c) => ({
				name: text(c?.locationName),
				crs: text(c?.crs),
				st: text(c?.st),
				et: text(c?.et),
				at: text(c?.at),
				x: !!c?.isCancelled,
				len: Number(c?.length) || 0,
				g: gi,
			}))
			.filter((c) => c.name),
	);

export class RailError extends Error {
	constructor(message: string, public code: 'key' | 'arr' | 'bad' | 'down') {
		super(message);
	}
}

export async function getRealBoard(env: RealEnv, q: BoardQuery) {
	const arr = q.type === 'arr';
	const base = arr ? env.RAIL_ARR_URL || ARR_URL : env.RAIL_BOARD_URL || DEP_URL;
	const key = arr ? env.RAIL_ARR_API_KEY || env.RAIL_API_KEY : env.RAIL_API_KEY;
	const params = new URLSearchParams({ numRows: String(q.rows), timeWindow: String(q.window), timeOffset: String(q.offset) });
	if (q.filterCrs) {
		params.set('filterCrs', q.filterCrs);
		params.set('filterType', q.filterType || 'to');
	}
	const res = await fetch(`${base.replace('{crs}', q.crs)}?${params}`, { headers: { 'x-apikey': key ?? '', accept: 'application/json' } });
	if (res.status === 401 || res.status === 403) throw new RailError('bad key', arr ? 'arr' : 'key');
	if (arr && (res.status === 404 || res.status === 500)) throw new RailError('no arrivals product', 'arr');
	if (res.status === 400) throw new RailError('bad request', 'bad');
	if (!res.ok) throw new RailError(`Darwin said ${res.status}`, 'down');
	const b: any = await res.json();

	const trains = list(b.trainServices ?? b.trainServices?.service).map((t) => {
		const origin = places(t.origin);
		const dest = places(t.destination);
		return {
			id: text(t.serviceID),
			t: text(arr ? t.sta : t.std),
			e: text(arr ? t.eta : t.etd),
			platform: text(t.platform),
			operator: text(t.operator),
			op: text(t.operatorCode),
			to: joined(dest),
			toCrs: dest[0]?.crs ?? '',
			from: joined(origin),
			fromCrs: origin[0]?.crs ?? '',
			cancelled: !!t.isCancelled,
			reason: strip(text(t.cancelReason) || text(t.delayReason)),
			length: Number(t.length) || 0,
			prev: calls(t.previousCallingPoints),
			next: calls(t.subsequentCallingPoints),
		};
	});

	return {
		name: text(b.locationName),
		crs: text(b.crs) || q.crs,
		at: text(b.generatedAt),
		type: q.type,
		filter: q.filterCrs ? { crs: q.filterCrs, type: q.filterType || 'to', name: text(b.filterLocationName) } : null,
		notes: list(b.nrccMessages)
			.map((m) => strip(text(m?.Value ?? m?.value ?? m)))
			.filter(Boolean),
		trains,
		busOnly: list(b.busServices).length > 0 && !trains.length,
	};
}
