// Helpers for /trains. The bus map code (lib/bus.ts) does the placing; this fills the gaps in TfL's rail data first.
import type { Dir, Route } from './bus';

// TfL line colours, and short names for the round markers.
export const LINE_STYLE: Record<string, { c: string; t: string; short: string }> = {
	bakerloo: { c: '#B36305', t: '#fff', short: 'Bak' },
	central: { c: '#E32017', t: '#fff', short: 'Cen' },
	circle: { c: '#FFD300', t: '#111', short: 'Cir' },
	district: { c: '#00782A', t: '#fff', short: 'Dis' },
	'hammersmith-city': { c: '#F3A9BB', t: '#111', short: 'H&C' },
	jubilee: { c: '#A0A5A9', t: '#111', short: 'Jub' },
	metropolitan: { c: '#9B0056', t: '#fff', short: 'Met' },
	northern: { c: '#000000', t: '#fff', short: 'Nor' },
	piccadilly: { c: '#003688', t: '#fff', short: 'Pic' },
	victoria: { c: '#0098D4', t: '#fff', short: 'Vic' },
	'waterloo-city': { c: '#95CDBA', t: '#111', short: 'W&C' },
	dlr: { c: '#00A4A7', t: '#fff', short: 'DLR' },
	elizabeth: { c: '#6950A1', t: '#fff', short: 'Eliz' },
	tram: { c: '#5FB526', t: '#111', short: 'Tram' },
	liberty: { c: '#61686B', t: '#fff', short: 'Lib' },
	lioness: { c: '#F1B41C', t: '#111', short: 'Lio' },
	mildmay: { c: '#437EC1', t: '#fff', short: 'Mil' },
	suffragette: { c: '#39B97A', t: '#111', short: 'Suf' },
	weaver: { c: '#972861', t: '#fff', short: 'Wea' },
	windrush: { c: '#EF4D5E', t: '#fff', short: 'Win' },
};
export const lineStyle = (id: string) => LINE_STYLE[id] ?? { c: '#3a6ad6', t: '#fff', short: id.slice(0, 3) };

const DIRS: Dir[] = ['outbound', 'inbound'];

/**
 * TfL leaves out the direction on some tube predictions, and DLR trains have no train number at all.
 * Work the direction out from where the train is going, and for unnumbered trains keep only the
 * prediction for the station each one reaches next, so every train shows once.
 */
export function prepTrainArrivals(raw: any[], route: Route): any[] {
	const seqs = (d: Dir) => route.dirs[d]?.seqs ?? [];
	const guess = (stop: string, dest: string): Dir | null => {
		for (const d of DIRS)
			for (const seq of seqs(d)) {
				const i = seq.indexOf(stop);
				if (i >= 0 && dest && seq.indexOf(dest) >= i) return d;
			}
		const has = DIRS.filter((d) => seqs(d).some((seq) => seq.includes(stop)));
		return has.length === 1 ? has[0] : null;
	};
	const list = (Array.isArray(raw) ? raw : []).map((p) => ({
		...p,
		direction: p?.direction === 'inbound' || p?.direction === 'outbound' ? p.direction : guess(String(p?.naptanId ?? ''), String(p?.destinationNaptanId ?? '')),
	}));

	const group = (p: any) => `${p.direction}|${p.destinationNaptanId || p.destinationName || ''}`;
	const blank = list.filter((p) => !p.vehicleId && p.direction && typeof p.timeToStation === 'number');
	const due = new Map<string, number[]>();
	for (const p of blank) (due.get(`${group(p)}|${p.naptanId}`) ?? due.set(`${group(p)}|${p.naptanId}`, []).get(`${group(p)}|${p.naptanId}`)!).push(p.timeToStation);
	for (const p of blank) {
		const before = new Set<string>();
		for (const seq of seqs(p.direction)) {
			const i = seq.indexOf(p.naptanId);
			if (i > 0) before.add(seq[i - 1]);
		}
		// Another train with the same destination reaches the station before this one sooner, so this
		// prediction belongs to a train that is further back: it is shown at that earlier station instead.
		const behind = [...before].some((s) => (due.get(`${group(p)}|${s}`) ?? []).some((n) => n < p.timeToStation));
		if (!behind) p.vehicleId = `x-${group(p)}-${p.naptanId}-${Math.round(p.timeToStation / 30)}`;
	}
	return list.filter((p) => p.vehicleId);
}
