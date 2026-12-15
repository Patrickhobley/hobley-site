// Everything a shop holds lives in this browser: text in localStorage, photos in IndexedDB.
// Nothing about a shop is ever sent to the server.
import { isoDay, uid } from './util';

export type Kind = 'train' | 'station' | 'ticket' | 'onboard' | 'other';
export type Status = 'planned' | 'progress' | 'done' | 'submitted' | 'paid';

export interface Call {
	name: string;
	crs: string;
	st: string;
	et: string;
	at: string;
	x: boolean;
	len: number;
	g: number;
}
/** What the National Rail feed said about one train at one moment, kept as evidence. */
export interface Snap {
	at: number; // when it was captured
	station: string; // board it came from (CRS)
	mode: 'dep' | 'arr';
	t: string;
	e: string;
	platform: string;
	length: number;
	cancelled: boolean;
	reason: string;
	prev: Call[];
	next: Call[];
}
export interface Tracked {
	id: string;
	key: string;
	date: string;
	crs: string; // station whose board it was seen on
	mode: 'dep' | 'arr';
	t: string; // booked time at that station
	to: string;
	toCrs: string;
	from: string;
	operator: string;
	snaps: Snap[];
}
export interface LogEntry {
	id: string;
	at: number;
	label: string;
	note: string;
	timer?: string;
	role?: 'start' | 'stop';
	ms?: number; // set on a "stop" entry: how long since its "start"
}
export interface Check {
	id: string;
	text: string;
	res: '' | 'pass' | 'fail' | 'na';
	note: string;
}
export interface Section {
	id: string;
	title: string;
	items: Check[];
}
export interface Expense {
	id: string;
	label: string;
	amount: number;
	note: string;
	refund: boolean;
}
export interface Shop {
	id: string;
	created: number;
	updated: number;
	title: string;
	client: string;
	ref: string;
	kind: Kind;
	status: Status;
	date: string;
	deadline: string;
	fee: number | null;
	budget: number | null;
	stations: string[];
	brief: string;
	services: Tracked[];
	log: LogEntry[];
	checks: Section[];
	expenses: Expense[];
	rating: number;
	notes: string;
	photos: number;
}
export interface State {
	v: 1;
	shops: Shop[];
	active: string;
	recent: string[];
}
export interface Photo {
	id: string;
	shop: string;
	at: number;
	tag: string;
	caption: string;
	blob: Blob;
	w: number;
	h: number;
}

const KEY = 'real.v1';
const blank = (): State => ({ v: 1, shops: [], active: '', recent: [] });

function read(): State {
	try {
		const s = JSON.parse(localStorage.getItem(KEY) || 'null');
		if (s && Array.isArray(s.shops)) return { ...blank(), ...s };
	} catch {}
	return blank();
}

let state = read();
export const get = () => state;
export const shopById = (id: string) => state.shops.find((s) => s.id === id);
export const activeShop = () => shopById(state.active);

let warned = false;
export function save(shop?: Shop) {
	if (shop) shop.updated = Date.now();
	try {
		localStorage.setItem(KEY, JSON.stringify(state));
	} catch {
		if (!warned) {
			warned = true;
			alert('This browser could not save your shop (storage is full). Make a backup from the Tools tab and clear some space.');
		}
	}
}
export function replaceState(next: State) {
	state = { ...blank(), ...next };
	save();
}

export function rememberStation(crs: string) {
	state.recent = [crs, ...state.recent.filter((c) => c !== crs)].slice(0, 8);
	save();
}

export function newShop(p: Partial<Shop> = {}): Shop {
	const now = Date.now();
	const shop: Shop = {
		id: uid(),
		created: now,
		updated: now,
		title: 'New shop',
		client: '',
		ref: '',
		kind: 'train',
		status: 'planned',
		date: isoDay(),
		deadline: '',
		fee: null,
		budget: null,
		stations: [],
		brief: '',
		services: [],
		log: [],
		checks: [],
		expenses: [],
		rating: 0,
		notes: '',
		photos: 0,
		...p,
	};
	if (!shop.checks.length) shop.checks = template(shop.kind);
	state.shops.unshift(shop);
	state.active = shop.id;
	save();
	return shop;
}

export async function removeShop(id: string) {
	state.shops = state.shops.filter((s) => s.id !== id);
	if (state.active === id) state.active = '';
	save();
	for (const p of await listPhotos(id)) await deletePhoto(p.id);
}

// ---------- Checklist templates ----------
const sec = (title: string, items: string[]): Section => ({ id: uid(), title, items: items.map((text) => ({ id: uid(), text, res: '', note: '' })) });

const STATION = () =>
	sec('Station and ticketing', [
		'Entrance and forecourt clean and tidy',
		'Ticket office open and staffed as advertised',
		'Time waited at ticket office or machine (note the minutes)',
		'Staff greeted me and were courteous',
		'Staff gave correct, helpful advice (cheapest fare, railcard, route)',
		'Ticket machine working and easy to use',
		'Correct ticket issued and receipt offered',
		'Information screens showed the right platform and times',
		'Platform announcements clear and accurate',
		'Waiting room and toilets clean (if available)',
		'Step-free access, help point and assistance obvious',
		'Felt safe: lighting, CCTV, staff visible',
	]);
const TRAIN = () =>
	sec('On the train', [
		'Train left on time (check against the logged time)',
		'Platform matched the booked and announced platform',
		'Train length as expected (number of coaches)',
		'Seat availability and crowding',
		'Interior clean: floor, tables, seats',
		'Toilet clean and working',
		'Wi-Fi and power sockets working',
		'On-board announcements made (next stop, delays, safety)',
		'Ticket inspected by staff',
		'On-board staff visible and helpful',
		'Passenger information screens working',
	]);
const ARRIVE = () => sec('Arrival', ['Train arrived on time (check against the logged time)', 'Destination station clean and well signed', 'Ticket gates working', 'Help and information available on arrival']);

export function template(kind: Kind): Section[] {
	switch (kind) {
		case 'train':
			return [STATION(), TRAIN(), ARRIVE()];
		case 'station':
			return [STATION()];
		case 'ticket':
			return [sec('Ticket office', STATION().items.slice(1, 8).map((i) => i.text))];
		case 'onboard':
			return [TRAIN(), ARRIVE()];
		default:
			return [sec('Checks', [])];
	}
}

export const KINDS: Record<Kind, string> = {
	train: 'Train journey',
	station: 'Station visit',
	ticket: 'Ticket office',
	onboard: 'On board',
	other: 'Other',
};
export const STATUSES: Record<Status, string> = {
	planned: 'Planned',
	progress: 'In progress',
	done: 'Done',
	submitted: 'Submitted',
	paid: 'Paid',
};

// ---------- Quick log buttons ----------
export interface Quick {
	label: string;
	timer?: string;
	role?: 'start' | 'stop';
}
export const QUICK: Quick[] = [
	{ label: 'Arrived at station' },
	{ label: 'Joined ticket queue', timer: 'Queue', role: 'start' },
	{ label: 'Served at ticket office', timer: 'Queue', role: 'stop' },
	{ label: 'Ticket bought' },
	{ label: 'Checked platform screen' },
	{ label: 'Train at platform' },
	{ label: 'Boarded', timer: 'On board', role: 'start' },
	{ label: 'Doors closed' },
	{ label: 'Train departed' },
	{ label: 'Announcement heard' },
	{ label: 'Ticket inspected' },
	{ label: 'Staff seen' },
	{ label: 'Train arrived' },
	{ label: 'Alighted', timer: 'On board', role: 'stop' },
];

/** Add a log entry; a "stop" entry works out how long it has been since the matching "start". */
export function addLog(shop: Shop, label: string, opts: { at?: number; note?: string; timer?: string; role?: 'start' | 'stop' } = {}) {
	const at = opts.at ?? Date.now();
	const e: LogEntry = { id: uid(), at, label, note: opts.note ?? '' };
	if (opts.timer) {
		e.timer = opts.timer;
		e.role = opts.role;
		if (opts.role === 'stop') {
			const start = running(shop).find((r) => r.timer === opts.timer);
			if (start) e.ms = Math.max(0, at - start.at);
		}
	}
	shop.log.push(e);
	shop.log.sort((a, b) => a.at - b.at);
	save(shop);
	return e;
}

/** Timers that have been started and not yet stopped. */
export function running(shop: Shop) {
	const open = new Map<string, LogEntry>();
	for (const e of shop.log) {
		if (!e.timer) continue;
		if (e.role === 'start') open.set(e.timer, e);
		else if (e.role === 'stop') open.delete(e.timer);
	}
	return [...open.values()] as (LogEntry & { timer: string })[];
}

// ---------- Tracked services ----------
export interface Svc {
	id: string;
	t: string;
	e: string;
	platform: string;
	operator: string;
	to: string;
	toCrs: string;
	from: string;
	fromCrs: string;
	cancelled: boolean;
	reason: string;
	length: number;
	prev: Call[];
	next: Call[];
}

export function snapOf(svc: Svc, station: string, mode: 'dep' | 'arr', at = Date.now()): Snap {
	return { at, station, mode, t: svc.t, e: svc.e, platform: svc.platform, length: svc.length, cancelled: svc.cancelled, reason: svc.reason, prev: svc.prev, next: svc.next };
}

/** Save what the feed says about this train right now, as evidence in the shop. */
export function trackSnap(shop: Shop, svc: Svc, station: string, mode: 'dep' | 'arr', at = Date.now()) {
	const date = isoDay(at);
	const key = `${date}|${station}|${mode}|${svc.t}|${svc.toCrs || svc.to}`;
	let tr = shop.services.find((t) => t.key === key);
	if (!tr) {
		tr = { id: uid(), key, date, crs: station, mode, t: svc.t, to: svc.to, toCrs: svc.toCrs, from: svc.from, operator: svc.operator, snaps: [] };
		shop.services.push(tr);
	}
	tr.snaps.push(snapOf(svc, station, mode, at));
	if (!shop.stations.includes(station)) shop.stations.push(station);
	save(shop);
	return tr;
}

// ---------- Photos (IndexedDB) ----------
let dbp: Promise<IDBDatabase> | null = null;
const db = () =>
	(dbp ??= new Promise((res, rej) => {
		const r = indexedDB.open('real', 1);
		r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('shop', 'shop');
		r.onsuccess = () => res(r.result);
		r.onerror = () => rej(r.error);
	}));
const done = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));

export async function listPhotos(shop: string): Promise<Photo[]> {
	try {
		const d = await db();
		const all = await done(d.transaction('photos').objectStore('photos').index('shop').getAll(shop));
		return (all as Photo[]).sort((a, b) => a.at - b.at);
	} catch {
		return [];
	}
}
export async function allPhotos(): Promise<Photo[]> {
	try {
		const d = await db();
		return (await done(d.transaction('photos').objectStore('photos').getAll())) as Photo[];
	} catch {
		return [];
	}
}
export async function putPhoto(p: Photo) {
	const d = await db();
	await done(d.transaction('photos', 'readwrite').objectStore('photos').put(p));
}
export async function deletePhoto(id: string) {
	const d = await db();
	await done(d.transaction('photos', 'readwrite').objectStore('photos').delete(id));
}

/** Shrink a phone photo so a day's evidence fits comfortably in the browser's storage. */
export async function shrink(file: Blob, max = 1600): Promise<{ blob: Blob; w: number; h: number }> {
	let bmp: ImageBitmap | HTMLImageElement;
	try {
		bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		bmp = await new Promise<HTMLImageElement>((res, rej) => {
			const img = new Image();
			img.onload = () => res(img);
			img.onerror = () => rej(new Error('That file is not a picture this browser can open.'));
			img.src = URL.createObjectURL(file);
		});
	}
	const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
	const h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
	const k = Math.min(1, max / Math.max(w0, h0));
	const w = Math.round(w0 * k);
	const h = Math.round(h0 * k);
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
	const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not shrink the picture.'))), 'image/jpeg', 0.82));
	return { blob, w, h };
}

export const blobToDataUrl = (b: Blob) =>
	new Promise<string>((res, rej) => {
		const r = new FileReader();
		r.onload = () => res(String(r.result));
		r.onerror = () => rej(r.error);
		r.readAsDataURL(b);
	});
export const dataUrlToBlob = async (u: string) => (await fetch(u)).blob();
