// Small helpers shared by every part of the /real page.

export type Station = [crs: string, name: string, lat: number, lon: number];

export const esc = (s: unknown) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

const TZ = 'Europe/London';
const f = (o: Intl.DateTimeFormatOptions, loc = 'en-GB') => new Intl.DateTimeFormat(loc, { timeZone: TZ, ...o });
const fHMS = f({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const fHM = f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fDay = f({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fDayShort = f({ day: 'numeric', month: 'short' });
const fISO = f({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA');

/** Everything on this page is shown in UK time, wherever the phone thinks it is. */
export const hms = (t: number) => fHMS.format(t);
export const hm = (t: number) => fHM.format(t);
export const day = (t: number) => fDay.format(t);
export const dayShort = (t: number) => fDayShort.format(t);
export const isoDay = (t = Date.now()) => fISO.format(t);
export const dateTime = (t: number) => `${day(t)} ${hms(t)}`;

/** The moment (epoch ms) when UK clocks read `time` ("HH:MM" or "HH:MM:SS") on UK date `iso`. */
export const londonEpoch = (iso: string, time: string) => {
	const t = time.length === 5 ? `${time}:00` : time;
	const guess = Date.parse(`${iso}T${t}Z`);
	const [h, m, s] = hms(guess).split(':').map(Number);
	const [gh, gm, gs] = t.split(':').map(Number);
	let diff = h * 3600 + m * 60 + s - (gh * 3600 + gm * 60 + gs);
	if (diff < -43200) diff += 86400;
	if (diff > 43200) diff -= 86400;
	return guess - diff * 1000;
};

/** "2026-12-15" -> "Tue 15 Dec 2026" */
export const niceDate = (iso: string) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
	return day(Date.parse(`${iso}T12:00:00Z`));
};

export const daysUntil = (iso: string) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
	return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${isoDay()}T00:00:00Z`)) / 864e5);
};

/** "HH:MM" (or "HH:MM:SS") -> minutes after midnight, or null when it is not a time ("On time", "Delayed"). */
export const mins = (s: string | undefined | null) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(s ?? '');
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const nowMins = () => {
	const [h, m] = hm(Date.now()).split(':').map(Number);
	return h * 60 + m;
};

/** Minutes late (positive) or early (negative) of `real` against `plan`, coping with midnight. */
export const delayOf = (plan: string | undefined, real: string | undefined) => {
	const a = mins(plan);
	const b = mins(real);
	if (a == null || b == null) return null;
	let d = b - a;
	if (d < -720) d += 1440;
	if (d > 720) d -= 1440;
	return d;
};

export const dur = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = s % 60;
	return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

export const money = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? '' : `£${n.toFixed(2)}`);
export const num = (v: string) => {
	const n = Number.parseFloat(v.replace(/[£,\s]/g, ''));
	return Number.isFinite(n) ? n : null;
};

export const ago = (t: number) => {
	const s = Math.round((Date.now() - t) / 1000);
	return s < 5 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

// ---------- Station list (shared by every picker) ----------
let stationsP: Promise<Station[]> | null = null;
export const loadStations = () => (stationsP ??= fetch('/data/rail-stations.json').then((r) => r.json()).catch(() => ((stationsP = null), [] as Station[])));
let cache: Station[] = [];
loadStations().then((s) => (cache = s));
export const stationList = () => cache;
export const stationByCrs = (crs: string) => cache.find((s) => s[0] === crs);
export const stationName = (crs: string) => stationByCrs(crs)?.[1] ?? crs;

export const POPULAR = ['VIC', 'LBG', 'ECR', 'CLJ', 'BTN', 'GTW', 'KGX', 'WAT', 'EUS', 'PAD', 'LST', 'STP', 'MAN', 'BHM', 'LDS', 'EDB', 'GLC'];

export const download = (name: string, data: BlobPart, type: string) => {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([data], { type }));
	a.download = name;
	document.body.append(a);
	a.click();
	setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
};

export const copyText = async (s: string) => {
	try {
		await navigator.clipboard.writeText(s);
		return true;
	} catch {
		const t = document.createElement('textarea');
		t.value = s;
		t.style.position = 'fixed';
		t.style.opacity = '0';
		document.body.append(t);
		t.select();
		let ok = false;
		try {
			ok = document.execCommand('copy');
		} catch {}
		t.remove();
		return ok;
	}
};
