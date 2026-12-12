// Live London bus map. The browser asks TfL's open data API directly, so each visitor has their own
// request allowance. Nothing is stored on a server.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
	buildTracks, minutes, placeBuses, shapeLines, shapePreds, shapeRoute, shapeStopPreds, stopBoard,
	type Bus, type LineInfo, type Pred, type Route, type StopPred, type Track, type Dir,
} from '../lib/bus';

const API = 'https://api.tfl.gov.uk';
const POLL_MS = 15000;
const QUICK = ['11', '15', '24', '25', '38', '73', '159', '205'];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

class Busy extends Error {}
class NotFound extends Error {}

async function tfl(path: string, signal?: AbortSignal): Promise<any> {
	const res = await fetch(API + path, { signal });
	if (res.status === 429) throw new Busy('TfL is busy');
	if (res.status === 404) throw new NotFound('Not found');
	if (!res.ok) throw new Error(`TfL said ${res.status}`);
	return res.json();
}

// ---------- Map ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true, minZoom: 9 }).setView([51.5074, -0.1278], 11);
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);
// OpenStreetMap's own tiles, darkened in CSS (see .leaflet-tile-pane in bus.css). Light use on a personal site is fine
// under the OSM tile policy as long as the credit stays visible.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
	maxZoom: 19,
	attribution:
		'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Powered by <a href="https://tfl.gov.uk/info-for/open-data-users/">TfL Open Data</a>',
}).addTo(map);
const roadLayer = L.layerGroup().addTo(map);
const stopLayer = L.layerGroup().addTo(map);
const busLayer = L.layerGroup().addTo(map);

// ---------- State ----------
let lines: LineInfo[] = [];
let route: Route | null = null;
let tracks: Record<Dir, Track[]> | null = null;
let live: { preds: Pred[]; age0: number; got: number } | null = null;
let problem = ''; // shown beside the status while TfL is not answering
let token = 0;
let pollTimer = 0;
let tickTimer = 0;
const markers = new Map<string, { m: L.Marker; bus: Bus }>();
// The stop whose popup is open: what is due there on every route, kept fresh while it stays open.
let openStop: { stopId: string; popup: L.Popup; preds: StopPred[] | null; age0: number; got: number; failed: boolean; html: string; timer: number; fitted?: boolean } | null = null;

const status = $('bus-status');
const say = (html: string, warn = false) => {
	status.innerHTML = html;
	status.classList.toggle('warn', warn);
};
const lineName = (id: string) => lines.find((l) => l.id === id)?.name ?? id.toUpperCase();
const current = () => route;
const elapsed = () => (live ? live.age0 + (performance.now() - live.got) / 1000 : 0);

// ---------- Route picker ----------
const q = $<HTMLInputElement>('bus-q');
const list = $('bus-list');
let shown: LineInfo[] = [];
let active = -1;

function closeList() {
	list.hidden = true;
	q.setAttribute('aria-expanded', 'false');
	q.removeAttribute('aria-activedescendant');
	active = -1;
}
function paintList() {
	[...list.children].forEach((li, i) => {
		li.setAttribute('aria-selected', String(i === active));
		if (i === active) q.setAttribute('aria-activedescendant', li.id);
	});
}
function openList() {
	const text = q.value.trim().toLowerCase();
	if (!text || !lines.length) return closeList();
	const starts = lines.filter((l) => l.name.toLowerCase().startsWith(text) || l.id.startsWith(text));
	const has = lines.filter((l) => !starts.includes(l) && (l.name.toLowerCase().includes(text) || l.id.includes(text)));
	shown = [...starts, ...has].slice(0, 8);
	list.replaceChildren(
		...shown.map((l, i) => {
			const li = document.createElement('li');
			li.id = `bus-opt-${i}`;
			li.setAttribute('role', 'option');
			li.innerHTML = `<b>${esc(l.name)}</b><span>${l.mode === 'river-bus' ? 'River bus' : 'Bus'}</span>`;
			li.addEventListener('mousedown', (e) => {
				e.preventDefault();
				choose(l.id);
			});
			return li;
		}),
	);
	list.hidden = !shown.length;
	q.setAttribute('aria-expanded', String(!!shown.length));
	active = shown.length ? 0 : -1;
	paintList();
}
function choose(id: string) {
	closeList();
	q.blur();
	select(id);
}
q.addEventListener('input', openList);
q.addEventListener('focus', () => {
	q.select();
	openList();
});
q.addEventListener('blur', () => setTimeout(closeList, 100));
q.addEventListener('keydown', (e) => {
	if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
		if (list.hidden) openList();
		if (!shown.length) return;
		e.preventDefault();
		active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
		paintList();
	} else if (e.key === 'Enter') {
		e.preventDefault();
		const typed = q.value.trim().toLowerCase();
		const exact = lines.find((l) => l.name.toLowerCase() === typed);
		const pick = exact ?? (active >= 0 ? shown[active] : undefined);
		if (pick) choose(pick.id);
		else if (typed) choose(typed.replace(/\s+/g, ''));
	} else if (e.key === 'Escape') {
		closeList();
	}
});

// ---------- Full route list ----------
const routesBox = $<HTMLDetailsElement>('bus-routes');
function markCurrent(id: string) {
	routesBox.querySelectorAll<HTMLElement>('button[data-id]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === id)));
}
function buildRouteList() {
	const groups: [string, LineInfo[]][] = [
		['Day buses', lines.filter((l) => l.mode !== 'river-bus' && !/^n\d/i.test(l.name))],
		['Night buses', lines.filter((l) => l.mode !== 'river-bus' && /^n\d/i.test(l.name))],
		['River buses', lines.filter((l) => l.mode === 'river-bus')],
	];
	const body = $('bus-routes-body');
	body.replaceChildren();
	for (const [title, items] of groups) {
		if (!items.length) continue;
		const h = document.createElement('h3');
		h.textContent = `${title} (${items.length})`;
		const ul = document.createElement('ul');
		for (const l of items) {
			const li = document.createElement('li');
			const b = document.createElement('button');
			b.type = 'button';
			b.dataset.id = l.id;
			b.textContent = l.name;
			b.setAttribute('aria-label', `Route ${l.name}`);
			li.appendChild(b);
			ul.appendChild(li);
		}
		body.appendChild(h);
		body.appendChild(ul);
	}
	$('bus-routes-n').textContent = `(${lines.length})`;
	routesBox.hidden = false;
	const now = current();
	if (now) markCurrent(now.id);
}
$('bus-routes-body').addEventListener('click', (e) => {
	const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-id]');
	if (!b) return;
	routesBox.open = false;
	select(b.dataset.id!);
});

// ---------- Drawing ----------
function clearRoute() {
	clearInterval(pollTimer);
	clearInterval(tickTimer);
	roadLayer.clearLayers();
	stopLayer.clearLayers();
	busLayer.clearLayers();
	markers.clear();
	closeStop();
	route = null;
	tracks = null;
	live = null;
}

function drawRoute(r: Route) {
	for (const dir of ['outbound', 'inbound'] as Dir[]) {
		for (const path of r.dirs[dir].paths) {
			L.polyline(path, { color: '#f3f1ea', weight: 3, opacity: 0.5, interactive: false }).addTo(roadLayer);
		}
	}
	const bounds = L.latLngBounds([]);
	for (const s of Object.values(r.stops)) {
		bounds.extend([s.lat, s.lon]);
		const dot = L.circleMarker([s.lat, s.lon], { radius: 4, color: '#1a1400', weight: 1, fillColor: '#f2b632', fillOpacity: 1 });
		dot.bindPopup('', { closeButton: false, minWidth: 230, maxWidth: 320, className: 'stop-pop', autoPan: false });
		dot.on('popupopen', (e) => beginStop(s.id, e.popup));
		dot.on('popupclose', closeStop);
		dot.addTo(stopLayer);
	}
	if (bounds.isValid()) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
}

function stopHtml(stopId: string) {
	const s = route?.stops[stopId];
	if (!s) return '';
	const head = `<b>${esc(s.name)}</b>${s.letter ? ` <span class="pop-sub">Stop ${esc(s.letter)}</span>` : ''}`;
	if (!openStop || openStop.stopId !== stopId) return head;
	if (!openStop.preds) return `${head}<div class="pop-sub">${openStop.failed ? 'Could not load this stop. Trying again…' : 'Loading…'}</div>`;
	const board = stopBoard(openStop.preds, openStop.age0 + (performance.now() - openStop.got) / 1000);
	if (!board.length) return `${head}<div class="pop-sub">No buses due soon</div>`;
	const rows = board
		.map(
			(d) =>
				`<li><button type="button" data-line="${esc(d.line)}"${d.line === route?.id ? ' class="here"' : ''} aria-label="Show route ${esc(d.name)} to ${esc(d.to || 'unknown')}"><span class="pill">${esc(d.name)}</span><span class="to">${esc(d.to || '…')}</span><span class="eta">${minutes(d.eta)}</span></button></li>`,
		)
		.join('');
	return `${head}<ul class="stop-board">${rows}</ul><div class="pop-sub">Tap a bus to follow its route</div>`;
}

function showStop() {
	if (!openStop) return;
	const html = stopHtml(openStop.stopId);
	if (html !== openStop.html) {
		openStop.html = html;
		openStop.popup.setContent(html); // only when the words change, so a tap never lands on a rebuilt button
	}
}

async function loadStop(id: string) {
	try {
		const { preds, at } = shapeStopPreds(await tfl(`/StopPoint/${id}/Arrivals`));
		if (!openStop || openStop.stopId !== id) return;
		const skew = at ? (Date.now() - at) / 1000 : 0;
		openStop.preds = preds;
		openStop.age0 = skew > -5 && skew < 90 ? Math.max(0, skew) : 0;
		openStop.got = performance.now();
		openStop.failed = false;
	} catch {
		if (!openStop || openStop.stopId !== id) return;
		openStop.failed = true;
	}
	const first = !!openStop && !openStop.fitted;
	showStop();
	if (first && openStop) {
		openStop.fitted = true;
		fitPopup(openStop.popup); // the board is taller than "Loading…", so fit again once it's in
	}
}

function beginStop(id: string, popup: L.Popup) {
	closeStop();
	openStop = { stopId: id, popup, preds: null, age0: 0, got: 0, failed: false, html: '', timer: 0 };
	showStop();
	fitPopup(popup);
	loadStop(id);
	openStop.timer = window.setInterval(() => !document.hidden && loadStop(id), POLL_MS);
	// Tapping a bus on the board switches the map to that bus's route.
	const el = popup.getElement();
	if (el && !el.dataset.bound) {
		el.dataset.bound = '1'; // Leaflet reuses the popup element, so only listen once
		el.addEventListener('click', (e) => {
			const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-line]');
			if (!b) return;
			map.closePopup();
			select(b.dataset.line!);
		});
	}
}

// Nudge the map so the stop board sits fully on screen and clear of the search panel.
function fitPopup(popup: L.Popup) {
	const el = popup.getElement();
	if (!el) return;
	const c = map.getContainer().getBoundingClientRect();
	const r = el.getBoundingClientRect();
	const gap = 10;
	let top = c.top + gap;
	for (const k of Array.from(document.querySelectorAll<HTMLElement>('.bus-ui > *'))) {
		const b = k.getBoundingClientRect();
		if (b.width && b.height && b.right > r.left && b.left < r.right) top = Math.max(top, b.bottom + gap);
	}
	if (top + r.height > c.bottom - gap) top = c.top + gap; // no room under the panel, just keep it on screen
	let dx = 0, dy = 0;
	if (r.top < top) dy = r.top - top;
	else if (r.bottom > c.bottom - gap) dy = Math.min(r.bottom - c.bottom + gap, r.top - top);
	if (r.left < c.left + gap) dx = r.left - c.left - gap;
	else if (r.right > c.right - gap) dx = r.right - c.right + gap;
	if (dx || dy) map.panBy([dx, dy]);
}

function closeStop() {
	if (openStop) clearInterval(openStop.timer);
	openStop = null;
}

function busHtml(b: Bus) {
	const nxt = b.next ? `<div class="pop-sub">Next: ${esc(b.next.name)}, ${minutes(Math.max(0, b.next.eta))}</div>` : '';
	return `<b>${esc(route ? lineName(route.id) : '')}</b> to ${esc(b.dest || 'unknown')}${nxt}<div class="pop-sub">${esc(b.v)}${b.idle ? ' · standing' : ''}</div>`;
}

function icon(b: Bus) {
	const name = route ? lineName(route.id) : '';
	return L.divIcon({
		className: `bus-pin${name.length > 3 ? ' long' : ''}${b.idle ? ' idle' : ''}`,
		html: `<i></i><b>${esc(name)}</b>`,
		iconSize: [26, 26],
		iconAnchor: [13, 13],
	});
}

function render() {
	if (!route || !tracks || !live) return;
	const buses = placeBuses(route, tracks, live.preds, elapsed());
	const keep = new Set<string>();
	for (const b of buses) {
		keep.add(b.key);
		const have = markers.get(b.key);
		if (have) {
			have.m.setLatLng([b.lat, b.lon]);
			const el = have.m.getElement();
			el?.style.setProperty('--h', `${b.heading}deg`);
			if (have.bus.idle !== b.idle) {
				have.m.setIcon(icon(b));
				have.m.getElement()?.style.setProperty('--h', `${b.heading}deg`);
			}
			have.bus = b;
			if (have.m.isPopupOpen()) have.m.getPopup()!.setContent(busHtml(b));
		} else {
			const m = L.marker([b.lat, b.lon], { icon: icon(b), keyboard: false, riseOnHover: true });
			m.bindPopup(() => busHtml(markers.get(b.key)?.bus ?? b), { closeButton: false });
			m.addTo(busLayer);
			m.getElement()?.style.setProperty('--h', `${b.heading}deg`);
			markers.set(b.key, { m, bus: b });
		}
	}
	for (const [key, v] of markers) {
		if (!keep.has(key)) {
			busLayer.removeLayer(v.m);
			markers.delete(key);
		}
	}
	showStop();
	const ago = Math.round((performance.now() - live.got) / 1000);
	say(
		`<b>${esc(lineName(route.id))}</b> · ${buses.length} ${buses.length === 1 ? 'bus' : 'buses'} · updated ${ago < 3 ? 'just now' : `${ago}s ago`}` +
			(problem ? ` · <span class="warn">${esc(problem)}</span>` : ''),
	);
}

// ---------- Loading ----------
async function refresh(run: number) {
	if (!route) return;
	try {
		const raw = await tfl(`/Line/${route.id}/Arrivals`);
		if (run !== token) return;
		const { preds, at } = shapePreds(raw);
		const skew = at ? (Date.now() - at) / 1000 : 0;
		live = { preds, age0: skew > -5 && skew < 90 ? Math.max(0, skew) : 0, got: performance.now() };
		problem = '';
		render();
	} catch (e) {
		if (run !== token) return;
		problem = e instanceof Busy ? 'TfL is busy, retrying' : 'no answer from TfL, retrying';
		render();
	}
}

function startPolling(run: number) {
	clearInterval(pollTimer);
	clearInterval(tickTimer);
	pollTimer = window.setInterval(() => !document.hidden && refresh(run), POLL_MS);
	tickTimer = window.setInterval(() => !document.hidden && render(), 1000);
}

async function select(raw: string) {
	const id = raw.trim().toLowerCase();
	if (!id) return;
	const run = ++token;
	problem = '';
	clearRoute();
	history.replaceState(null, '', `#${encodeURIComponent(id)}`);
	q.value = lineName(id);
	markCurrent(id);
	say(`Loading <b>${esc(q.value)}</b>…`);
	try {
		const side = (dir: string) => tfl(`/Line/${id}/Route/Sequence/${dir}`).catch((e) => (e instanceof NotFound ? null : Promise.reject(e)));
		const [out, back, arrivals] = await Promise.all([side('outbound'), side('inbound'), tfl(`/Line/${id}/Arrivals`)]);
		if (run !== token) return;
		if (!out && !back) throw new NotFound('No such route');
		route = shapeRoute(id, out, back);
		tracks = buildTracks(route);
		const { preds, at } = shapePreds(arrivals);
		const skew = at ? (Date.now() - at) / 1000 : 0;
		live = { preds, age0: skew > -5 && skew < 90 ? Math.max(0, skew) : 0, got: performance.now() };
		q.value = route.name;
		drawRoute(route);
		render();
		if (!preds.length) say(`<b>${esc(route.name)}</b> · no live buses right now (it may not be running at this hour)`);
		startPolling(run);
	} catch (e) {
		if (run !== token) return;
		route = null;
		say(
			e instanceof NotFound ? `No route called “${esc(raw.trim())}”. Check the number and try again.` : e instanceof Busy ? 'TfL is busy right now. Try again in a minute.' : 'Could not reach TfL. Check your connection and try again.',
			true,
		);
	}
}

// ---------- Start ----------
document.addEventListener('visibilitychange', () => {
	if (!document.hidden && route) {
		refresh(token);
		render();
	}
});
addEventListener('hashchange', () => {
	const id = decodeURIComponent(location.hash.slice(1)).toLowerCase();
	if (id && id !== route?.id) select(id);
});

(async () => {
	const fromHash = decodeURIComponent(location.hash.slice(1));
	if (fromHash) select(fromHash);
	try {
		lines = shapeLines(await tfl('/Line/Mode/bus,river-bus'));
	} catch {
		return;
	}
	buildRouteList();
	const chips = $('bus-chips');
	for (const id of QUICK) {
		const l = lines.find((x) => x.id === id);
		if (!l) continue;
		const b = document.createElement('button');
		b.type = 'button';
		b.textContent = l.name;
		b.setAttribute('aria-label', `Show route ${l.name}`);
		b.addEventListener('click', () => select(l.id));
		chips.appendChild(b);
	}
	const now = current();
	if (now) q.value = now.name;
	else if (fromHash) q.value = lineName(fromHash.toLowerCase());
})();
