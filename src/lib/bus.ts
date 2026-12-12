// Helpers for the /bus page. No imports and no DOM, so the same code is easy to test in plain Node.
//
// TfL publishes where each bus is going to be (predicted arrival times at its next stops), not GPS
// positions. So we work out where a bus must be: the next stop it will reach, how many seconds away
// that is, and how fast it is moving between stops. The result is an estimate, and the page says so.

export type Dir = 'outbound' | 'inbound';
export interface Stop { id: string; name: string; lat: number; lon: number; letter: string }
export interface DirData { paths: [number, number][][]; seqs: string[][] }
export interface Route { id: string; name: string; mode: string; stops: Record<string, Stop>; dirs: Record<Dir, DirData> }
/** `d` is empty when TfL left the direction out, which it does for some trains. */
export interface Pred { v: string; t: string; d: Dir | ''; s: string; n: number; to: string }
export interface LineInfo { id: string; name: string; mode: string }
export interface Track {
	ids: string[];
	pts: [number, number][];
	cum: number[];
	at: number[];
	index: Map<string, number[]>;
	/** true when the road line could not be matched and stops are joined with straight lines */
	straight: boolean;
}
export interface Bus {
	key: string;
	v: string;
	dir: Dir;
	lat: number;
	lon: number;
	heading: number;
	idle: boolean;
	dest: string;
	next: { id: string; name: string; eta: number } | null;
	/** the branch it is on and how far along it (metres), so we can tell where it is heading */
	track: Track;
	arc: number;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
const M_LAT = 110540;
const M_LON = 111320;
const DEFAULT_SPEED = 4; // metres per second, about 9 mph, used when a bus has no later stop to compare with
const TRAIN_SPEED = 12; // and for a train

// ---------- Shaping what TfL sends ----------

/** "Brixton Underground Station" -> "Brixton". Bus stops and destinations get the same tidy. */
export function cleanName(s: unknown): string {
	return String(s ?? '').replace(/\s+(?:Underground|DLR|Rail|Overground|Tram)?\s*Station$/i, '').replace(/\s+/g, ' ').trim();
}

export function shapeLines(raw: any[]): LineInfo[] {
	return (Array.isArray(raw) ? raw : [])
		.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string')
		.map((l) => ({ id: l.id as string, name: l.name as string, mode: String(l.modeName ?? 'bus') }))
		.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

function parseLines(strings: unknown): [number, number][][] {
	const out: [number, number][][] = [];
	for (const s of Array.isArray(strings) ? strings : []) {
		let data: any;
		try {
			data = typeof s === 'string' ? JSON.parse(s) : s;
		} catch {
			continue;
		}
		if (!Array.isArray(data) || !data.length) continue;
		const lines = typeof data[0]?.[0] === 'number' ? [data] : data; // one line, or several
		for (const line of lines) {
			const pts: [number, number][] = [];
			for (const p of line) {
				if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') continue;
				const pt: [number, number] = [round5(p[1]), round5(p[0])]; // TfL sends [lon, lat]
				const last = pts[pts.length - 1];
				if (!last || last[0] !== pt[0] || last[1] !== pt[1]) pts.push(pt);
			}
			if (pts.length > 1) out.push(pts);
		}
	}
	return out;
}

/** Joins TfL's two direction replies (either can be null, for example on a circular route). */
export function shapeRoute(id: string, rawOut: any, rawIn: any): Route {
	const stops: Record<string, Stop> = {};
	const dirs = {} as Record<Dir, DirData>;
	for (const [dir, raw] of [['outbound', rawOut], ['inbound', rawIn]] as [Dir, any][]) {
		const seqs: string[][] = [];
		for (const seq of raw?.stopPointSequences ?? []) {
			const ids: string[] = [];
			for (const sp of seq.stopPoint ?? []) {
				if (typeof sp?.id !== 'string' || typeof sp.lat !== 'number' || typeof sp.lon !== 'number') continue;
				stops[sp.id] ??= { id: sp.id, name: cleanName(sp.name), lat: round5(sp.lat), lon: round5(sp.lon), letter: String(sp.stopLetter ?? '') };
				ids.push(sp.id);
			}
			if (ids.length > 1) seqs.push(ids);
		}
		dirs[dir] = { seqs, paths: parseLines(raw?.lineStrings) };
	}
	const name = String(rawOut?.lineName ?? rawIn?.lineName ?? id);
	const mode = String(rawOut?.mode ?? rawIn?.mode ?? 'bus');
	return { id, name, mode, stops, dirs };
}

/** TfL's arrivals reply, boiled down. `at` is when TfL made the predictions (ms since 1970). */
export function shapePreds(raw: any[]): { preds: Pred[]; at: number } {
	const preds: Pred[] = [];
	let at = 0;
	for (const p of Array.isArray(raw) ? raw : []) {
		if (!p?.vehicleId || typeof p.timeToStation !== 'number') continue;
		const d: Dir | '' = p.direction === 'inbound' || p.direction === 'outbound' ? (p.direction as Dir) : '';
		preds.push({ v: String(p.vehicleId), t: String(p.tripId ?? ''), d, s: String(p.naptanId), n: p.timeToStation, to: cleanName(p.destinationName) });
		const ts = Date.parse(p.timestamp);
		if (ts > at) at = ts;
	}
	return { preds, at };
}

// ---------- Geometry ----------

function dist(aLat: number, aLon: number, bLat: number, bLon: number, cos: number) {
	return Math.hypot((bLon - aLon) * M_LON * cos, (bLat - aLat) * M_LAT);
}

function bearing(a: [number, number], b: [number, number]) {
	const dy = (b[0] - a[0]) * M_LAT;
	const dx = (b[1] - a[1]) * M_LON * Math.cos((a[0] * Math.PI) / 180);
	return (Math.atan2(dx, dy) * 180) / Math.PI;
}

/**
 * For each stop (in order) pick the vertex of the road line closest to it, never going backwards.
 * Dynamic programming, so a route that doubles back past the same corner still lines up correctly.
 */
function project(stops: Stop[], line: [number, number][], cos: number): number[] {
	const S = stops.length;
	const V = line.length;
	const arg: Int32Array[] = [];
	let dp = new Float64Array(V);
	for (let j = 0; j < V; j++) dp[j] = dist(stops[0].lat, stops[0].lon, line[j][0], line[j][1], cos);
	for (let i = 1; i < S; i++) {
		const pm = new Float64Array(V);
		const pa = new Int32Array(V);
		let m = Infinity;
		let a = 0;
		for (let j = 0; j < V; j++) {
			if (dp[j] < m) {
				m = dp[j];
				a = j;
			}
			pm[j] = m;
			pa[j] = a;
		}
		const nd = new Float64Array(V);
		for (let j = 0; j < V; j++) nd[j] = pm[j] + dist(stops[i].lat, stops[i].lon, line[j][0], line[j][1], cos);
		arg.push(pa);
		dp = nd;
	}
	let j = 0;
	let m = Infinity;
	for (let k = 0; k < V; k++) if (dp[k] < m) ((m = dp[k]), (j = k));
	const out = new Array<number>(S);
	out[S - 1] = j;
	for (let i = S - 1; i > 0; i--) {
		j = arg[i - 1][j];
		out[i - 1] = j;
	}
	return out;
}

function median(xs: number[]) {
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
}

function cumulative(pts: [number, number][], cos: number) {
	const cum = [0];
	for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], cos));
	return cum;
}

function buildTrack(ids: string[], stops: Record<string, Stop>, paths: [number, number][][]): Track | null {
	ids = ids.filter((id) => stops[id]);
	if (ids.length < 2) return null;
	const list = ids.map((id) => stops[id]);
	const cos = Math.cos((list[0].lat * Math.PI) / 180);
	const step = Math.max(1, Math.ceil(list.length / 14));
	const sample = list.filter((_, i) => i % step === 0);

	const candidates = paths.length > 1 ? [...paths, paths.flat()] : paths;
	let best: [number, number][] | null = null;
	let bestScore = Infinity;
	for (const p of candidates) {
		if (p.length < 2) continue;
		const score = median(sample.map((s) => Math.min(...p.map((v) => dist(s.lat, s.lon, v[0], v[1], cos)))));
		if (score < bestScore) ((bestScore = score), (best = p));
	}

	const index = new Map<string, number[]>();
	ids.forEach((id, i) => index.set(id, [...(index.get(id) ?? []), i]));

	if (best && bestScore < 120) {
		const at0 = project(list, best, cos);
		const cum = cumulative(best, cos);
		return { ids, pts: best, cum, at: at0.map((j) => cum[j]), index, straight: false };
	}
	const pts = list.map((s) => [s.lat, s.lon] as [number, number]);
	const cum = cumulative(pts, cos);
	return { ids, pts, cum, at: cum.slice(), index, straight: true };
}

export function buildTracks(route: Route): Record<Dir, Track[]> {
	const out: Record<Dir, Track[]> = { outbound: [], inbound: [] };
	for (const dir of ['outbound', 'inbound'] as Dir[]) {
		for (const ids of route.dirs[dir].seqs) {
			const t = buildTrack(ids, route.stops, route.dirs[dir].paths);
			if (t) out[dir].push(t);
		}
	}
	return out;
}

function pointAt(t: Track, arc: number) {
	const { pts, cum } = t;
	const a = Math.min(Math.max(arc, 0), cum[cum.length - 1]);
	let lo = 0;
	let hi = cum.length - 2;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (cum[mid] <= a) lo = mid;
		else hi = mid - 1;
	}
	const len = cum[lo + 1] - cum[lo];
	const f = len > 0 ? (a - cum[lo]) / len : 0;
	return {
		lat: pts[lo][0] + f * (pts[lo + 1][0] - pts[lo][0]),
		lon: pts[lo][1] + f * (pts[lo + 1][1] - pts[lo][1]),
		heading: bearing(pts[lo], pts[lo + 1]),
	};
}

// ---------- Where is each bus? ----------

/** `elapsed` is how many seconds have passed since TfL made these predictions. */
export function placeBuses(route: Route, tracks: Record<Dir, Track[]>, preds: Pred[], elapsed: number, defaultSpeed?: number): Bus[] {
	const byVehicle = new Map<string, Pred[]>();
	for (const p of preds) (byVehicle.get(p.v) ?? byVehicle.set(p.v, []).get(p.v)!).push(p);

	const buses: Bus[] = [];
	for (const [v, all] of byVehicle) {
		// A bus can have predictions for its next trip too. Use the trip it is on now.
		const trips = new Map<string, Pred[]>();
		for (const p of all) (trips.get(p.t) ?? trips.set(p.t, []).get(p.t)!).push(p);
		let ps: Pred[] = [];
		let soonest = Infinity;
		for (const list of trips.values()) {
			const m = Math.min(...list.map((p) => p.n));
			if (m < soonest) ((soonest = m), (ps = list));
		}
		ps = ps.map((p) => ({ ...p, n: p.n - elapsed })).sort((a, b) => a.n - b.n);
		// Some trains come without a direction: then try both ways round and keep the better fit.
		const known = ps.find((p) => p.d)?.d || '';
		const tryDirs: Dir[] = known ? [known] : ['outbound', 'inbound'];

		// Which branch of the route is it on? The one that contains most of its upcoming stops, in order.
		let track: Track | null = null;
		let dir: Dir = tryDirs[0];
		let matched: { k: number; n: number }[] = [];
		for (const d of tryDirs) {
			for (const t of tracks[d]) {
				const m: { k: number; n: number }[] = [];
				let prev = -1;
				for (const p of ps) {
					const k = t.index.get(p.s)?.find((i) => i > prev);
					if (k === undefined) continue;
					m.push({ k, n: p.n });
					prev = k;
				}
				if (m.length > matched.length) ((matched = m), (track = t), (dir = d));
			}
		}
		if (!track || !matched.length) continue;

		const upcoming = matched.findIndex((m) => m.n > 0);
		let arc: number;
		let idle = false;
		let next: Bus['next'] = null;
		if (upcoming === -1) {
			arc = track.at[matched[matched.length - 1].k]; // has just reached the last stop we know about
		} else {
			const cur = matched[upcoming];
			const stop = route.stops[track.ids[cur.k]];
			next = { id: stop.id, name: stop.name, eta: cur.n };
			if (cur.k === 0) {
				arc = track.at[0]; // waiting at the start of the route
				idle = cur.n > 300;
			} else {
				const prevArc = track.at[cur.k - 1];
				const nextArc = track.at[cur.k];
				let speed = defaultSpeed ?? (isTrain(route.mode) ? TRAIN_SPEED : DEFAULT_SPEED);
				const after = matched[upcoming + 1];
				if (after && after.k > cur.k && after.n > cur.n) {
					const sp = (track.at[after.k] - nextArc) / (after.n - cur.n);
					if (sp > 0.5 && sp < 45) speed = sp;
				}
				const wanted = nextArc - cur.n * speed;
				arc = Math.max(prevArc, wanted);
				idle = wanted < prevArc && cur.n > 300; // further away than one stop gap: probably standing at a terminus
			}
		}
		const pt = pointAt(track, arc);
		buses.push({ key: v, v, dir, lat: pt.lat, lon: pt.lon, heading: pt.heading, idle, dest: ps[0].to, next, track, arc });
	}
	return buses;
}

/** One bus due at a stop, on any route. */
export interface StopPred { line: string; name: string; to: string; n: number; v: string }

/** TfL's reply for one stop: every route that calls there. `at` is when TfL made the predictions. */
export function shapeStopPreds(raw: any[]): { preds: StopPred[]; at: number } {
	const preds: StopPred[] = [];
	let at = 0;
	for (const p of Array.isArray(raw) ? raw : []) {
		if (typeof p?.lineId !== 'string' || typeof p.timeToStation !== 'number') continue;
		preds.push({ line: p.lineId, name: String(p.lineName ?? p.lineId), to: cleanName(p.destinationName || p.towards), n: p.timeToStation, v: String(p.vehicleId ?? '') });
		const ts = Date.parse(p.timestamp);
		if (ts > at) at = ts;
	}
	return { preds, at };
}

/** The board for one stop: soonest first, with the countdown moved on by `elapsed` seconds. */
export function stopBoard(preds: StopPred[], elapsed: number, limit = 8) {
	return preds
		.map((p) => ({ ...p, eta: p.n - elapsed }))
		.filter((p) => p.eta > -20)
		.map((p) => ({ ...p, eta: Math.max(0, p.eta) }))
		.sort((a, b) => a.eta - b.eta)
		.slice(0, limit);
}

// ---------- What is running now? ----------

export const TRAIN_MODES = ['tube', 'overground', 'dlr', 'elizabeth-line'];
export const isTrain = (mode: string) => TRAIN_MODES.includes(mode);
/** Night buses are the N routes: N25, N205 and so on. */
export const isNightBus = (name: string) => /^n\d/i.test(name);

/** How far through the day it is in London, 0 to 24, whatever the visitor's own clock says. */
export function londonHour(ms: number): number {
	const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
	const get = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
	return get('hour') + get('minute') / 60;
}

/** day: the usual day routes. dusk: day and night routes overlap. night: only some routes run, so ask TfL which. */
export type Phase = 'day' | 'dusk' | 'night';
export function phaseOf(hour: number): Phase {
	if (hour < 5.5) return 'night';
	if (hour >= 23) return 'dusk';
	return 'day';
}

export interface Service {
	phase: Phase;
	/** train lines that are not closed right now, or null before TfL has said */
	trains: Set<string> | null;
	/** bus routes with a bus on the road right now (only asked for at night), or null */
	buses: Set<string> | null;
}

/** Is this route expected to be running now? Used to leave the ones that are not out of every suggestion. */
export function isRunning(l: { id: string; name: string; mode: string }, svc: Service): boolean {
	if (isTrain(l.mode)) return svc.trains ? svc.trains.has(l.id) : svc.phase === 'day';
	if (svc.phase === 'night' && svc.buses) return svc.buses.has(l.id);
	if (l.mode === 'river-bus') return svc.phase === 'day';
	const night = isNightBus(l.name);
	if (svc.phase === 'day') return !night;
	if (svc.phase === 'dusk') return true;
	return night; // the middle of the night and TfL has not told us which day routes are running
}

/** TfL's line status reply: the train lines that are not closed. Closed lines say "Service Closed" overnight. */
export function shapeTrainStatus(raw: any[]): Set<string> {
	const closed = /^(service closed|closed|not running|suspended)$/i;
	const out = new Set<string>();
	for (const l of Array.isArray(raw) ? raw : []) {
		if (typeof l?.id !== 'string') continue;
		const st: any[] = Array.isArray(l.lineStatuses) ? l.lineStatuses : [];
		if (!st.length || st.some((x) => !closed.test(String(x?.statusSeverityDescription ?? '').trim()))) out.add(l.id);
	}
	return out;
}

/** TfL's every-bus-now reply, reduced to the routes that have at least one bus on the road. */
export function shapeRunning(raw: any[]): Set<string> {
	const out = new Set<string>();
	for (const p of Array.isArray(raw) ? raw : []) if (typeof p?.lineId === 'string' && typeof p.timeToStation === 'number') out.add(p.lineId);
	return out;
}

const TAGS: Record<string, string> = {
	bakerloo: 'BAK', central: 'CEN', circle: 'CIR', district: 'DIS', 'hammersmith-city': 'H&C', jubilee: 'JUB', metropolitan: 'MET',
	northern: 'NOR', piccadilly: 'PIC', victoria: 'VIC', 'waterloo-city': 'W&C', dlr: 'DLR', elizabeth: 'ELZ', lioness: 'LIO',
	mildmay: 'MIL', windrush: 'WIN', weaver: 'WEA', suffragette: 'SUF', liberty: 'LIB',
};
/** What goes on the marker: the number for a bus, a short code for a train line. */
export function pinTag(id: string, name: string, mode: string): string {
	return isTrain(mode) ? (TAGS[id] ?? name.slice(0, 3).toUpperCase()) : name;
}

export function modeLabel(mode: string): string {
	return ({ bus: 'Bus', 'river-bus': 'River bus', tube: 'Tube', overground: 'Overground', dlr: 'DLR', 'elizabeth-line': 'Elizabeth line' } as Record<string, string>)[mode] ?? 'Bus';
}

// ---------- Towards you, or away? ----------

export interface Here { lat: number; lon: number }
export type Approach = 'towards' | 'away';

interface Pass { arc: number; d: number }
const passes = new WeakMap<Track, { lat: number; lon: number; list: Pass[]; min: number }>();

/** Every place along the track that comes close to `me`: the arc position and how near it gets. */
function nearPasses(t: Track, me: Here) {
	const have = passes.get(t);
	if (have && have.lat === me.lat && have.lon === me.lon) return have;
	const cos = Math.cos((me.lat * Math.PI) / 180);
	const all: Pass[] = [];
	let min = Infinity;
	for (let i = 0; i < t.pts.length - 1; i++) {
		const a = t.pts[i];
		const b = t.pts[i + 1];
		const ax = (a[1] - me.lon) * M_LON * cos;
		const ay = (a[0] - me.lat) * M_LAT;
		const bx = (b[1] - me.lon) * M_LON * cos;
		const by = (b[0] - me.lat) * M_LAT;
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		const f = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
		const d = Math.hypot(ax + f * dx, ay + f * dy);
		all.push({ arc: t.cum[i] + f * (t.cum[i + 1] - t.cum[i]), d });
		if (d < min) min = d;
	}
	// Only the passes that are about as close as the closest one count. A loop that goes by twice has two.
	const list = all.filter((p) => p.d <= min + 60);
	const out = { lat: me.lat, lon: me.lon, list, min };
	passes.set(t, out);
	return out;
}

/**
 * Is this bus on its way to the closest point of its route to `me` (towards), or has it gone past (away)?
 * `d` is how close the bus gets to you on that pass, in metres.
 */
export function approach(bus: Pick<Bus, 'track' | 'arc'>, me: Here): { state: Approach; d: number } {
	const { list, min } = nearPasses(bus.track, me);
	if (!list.length) return { state: 'away', d: Infinity };
	const ahead = list.filter((p) => p.arc >= bus.arc - 15);
	if (ahead.length) return { state: 'towards', d: Math.min(...ahead.map((p) => p.d)) };
	return { state: 'away', d: min };
}

// ---------- Routes near you ----------

export interface Nearby { id: string; name: string; d: number; stop: string; mode: string }
/** One stop or station close to you, with the routes that call there. */
export interface NearStop { id: string; name: string; d: number; lines: { id: string; name: string }[] }

/** Straight-line metres between two points (fine for a few kilometres). */
export function metres(a: Here, b: Here) {
	return dist(a.lat, a.lon, b.lat, b.lon, Math.cos((a.lat * Math.PI) / 180));
}

/** TfL's stops-near-a-point reply: the stops, nearest first. `known` leaves out lines we do not draw (national rail). */
export function shapeNearStops(raw: any, me: Here, known: (lineId: string) => boolean = () => true): NearStop[] {
	const out: NearStop[] = [];
	for (const sp of Array.isArray(raw?.stopPoints) ? raw.stopPoints : []) {
		if (typeof sp?.lat !== 'number' || typeof sp.lon !== 'number') continue;
		const lines: NearStop['lines'] = [];
		for (const l of Array.isArray(sp.lines) ? sp.lines : []) {
			if (typeof l?.id === 'string' && known(l.id)) lines.push({ id: l.id, name: String(l.name ?? l.id) });
		}
		if (!lines.length) continue;
		out.push({ id: String(sp.naptanId ?? sp.id ?? ''), name: cleanName(sp.commonName), d: metres(me, { lat: sp.lat, lon: sp.lon }), lines });
	}
	return out.sort((a, b) => a.d - b.d);
}

/**
 * Which stops should we ask for live arrivals, so that every route near you gets checked at least once?
 * Nearest first, keeping a stop only if it serves a route we have not covered yet. At most `max` stops.
 */
export function pickChecks(stops: NearStop[], max = 6): NearStop[] {
	const seen = new Set<string>();
	const picks: NearStop[] = [];
	for (const s of [...stops].sort((a, b) => a.d - b.d)) {
		if (picks.length >= max) break;
		if (!s.lines.some((l) => !seen.has(l.id))) continue;
		picks.push(s);
		for (const l of s.lines) seen.add(l.id);
	}
	return picks;
}

/** One entry per route, with the nearest stop it uses. `keep` decides whether a route at a stop counts. */
export function nearLines(stops: NearStop[], mode: string, keep: (stop: NearStop, lineId: string) => boolean): Nearby[] {
	const best = new Map<string, Nearby>();
	for (const s of stops) {
		for (const l of s.lines) {
			if (!keep(s, l.id)) continue;
			const have = best.get(l.id);
			if (!have || s.d < have.d) best.set(l.id, { id: l.id, name: l.name, d: s.d, stop: s.name, mode });
		}
	}
	return [...best.values()].sort((a, b) => a.d - b.d || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** Plain version: every route that calls at the stops, running or not. */
export function shapeNearby(raw: any, me: Here): Nearby[] {
	return nearLines(shapeNearStops(raw, me), 'bus', () => true);
}

/** "40 m", "350 m", "1.2 km". */
export function far(d: number) {
	if (!isFinite(d)) return '';
	if (d < 1000) return `${Math.max(10, Math.round(d / 10) * 10)} m`;
	return `${(d / 1000).toFixed(1)} km`;
}

export function minutes(seconds: number) {
	if (seconds < 45) return 'due';
	return `${Math.round(seconds / 60)} min`;
}
