// Live London train map (tube, DLR, Overground, Elizabeth line and trams), built from the /bus map.
// The browser asks TfL's open data API directly, so each visitor has their own request allowance. Nothing is stored on a server.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
	approach, buildTracks, far, metres, minutes, placeBuses, shapeLines, shapeNearby, shapePreds, shapeRoute, shapeStopPreds, stopBoard,
	type Approach, type Bus, type Here, type LineInfo, type Nearby, type Pred, type Route, type StopPred, type Track, type Dir,
} from '../lib/bus';
import { lineStyle, prepTrainArrivals } from '../lib/trains';

const API = 'https://api.tfl.gov.uk';
const POLL_MS = 15000;
const QUICK = ['victoria', 'central', 'northern', 'jubilee', 'elizabeth', 'district', 'piccadilly', 'dlr'];
const MODES = 'tube,dlr,overground,elizabeth-line,tram';
const TRAIN_SPEED = 12; // metres per second, used when a train has no later station to compare with
const MODE_NAME: Record<string, string> = { tube: 'Underground', dlr: 'DLR', overground: 'Overground', 'elizabeth-line': 'Elizabeth line', tram: 'Tram' };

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
// OpenStreetMap's own tiles, tinted navy and white in CSS (see .leaflet-tile-pane in bus.css). Light use on a personal site is fine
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
const markers = new Map<string, { m: L.Marker; bus: Bus; rel: Approach | null; cls: string }>();
let routeBounds: L.LatLngBounds | null = null;
// The stop whose popup is open: what is due there on every route, kept fresh while it stays open.
let openStop: { stopId: string; popup: L.Popup; preds: StopPred[] | null; age0: number; got: number; failed: boolean; html: string; timer: number; fitted?: boolean } | null = null;

// Where the visitor is, if they have chosen to share it. It stays in this page: nothing is saved or sent anywhere
// except a rounded position to TfL, to ask which stops are close by.
let me: Here | null = null;
let meAcc = 0;
let watchId: number | null = null;
let locBusy = false;
let locMsg = '';
let nearby: Nearby[] = [];
let nearbyFrom: Here | null = null;
let nearbyBusy = false;
const youLayer = L.layerGroup().addTo(map);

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
let typed = false; // false while the box only holds the name of the route on show
const nearFor = (id: string) => nearby.find((n) => n.id === id);
const byNear = (a: LineInfo, b: LineInfo) => (nearFor(a.id)?.d ?? 1e9) - (nearFor(b.id)?.d ?? 1e9);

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
	const text = typed ? q.value.trim().toLowerCase() : '';
	if (!text) {
		// Nothing typed yet: suggest the routes that stop near you.
		if (!me || !nearby.length) return closeList();
		shown = nearby.slice(0, 8).map((n) => lines.find((l) => l.id === n.id) ?? { id: n.id, name: n.name, mode: 'tube' });
	} else {
		if (!lines.length) return closeList();
		const starts = lines.filter((l) => l.name.toLowerCase().startsWith(text) || l.id.startsWith(text));
		const has = lines.filter((l) => !starts.includes(l) && (l.name.toLowerCase().includes(text) || l.id.includes(text)));
		// Routes that stop near you come first.
		shown = [...starts.sort(byNear), ...has.sort(byNear)].slice(0, 8);
	}
	list.replaceChildren(
		...shown.map((l, i) => {
			const li = document.createElement('li');
			li.id = `bus-opt-${i}`;
			li.setAttribute('role', 'option');
			const near = nearFor(l.id);
			li.innerHTML = `<b>${esc(l.name)}</b><span>${near ? `${far(near.d)} away · ${esc(near.stop)}` : MODE_NAME[l.mode] ?? 'Train'}</span>`;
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
q.addEventListener('input', () => {
	typed = true;
	openList();
});
q.addEventListener('focus', () => {
	typed = false;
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
		['Underground', lines.filter((l) => l.mode === 'tube')],
		['Overground', lines.filter((l) => l.mode === 'overground')],
		['Elizabeth line, DLR and trams', lines.filter((l) => !['tube', 'overground'].includes(l.mode))],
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
			b.style.setProperty('border-left', `6px solid ${lineStyle(l.id).c}`);
			b.setAttribute('aria-label', `${l.name} line`);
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
	paintLoc();
}

function drawRoute(r: Route) {
	for (const dir of ['outbound', 'inbound'] as Dir[]) {
		for (const path of r.dirs[dir].paths) {
			L.polyline(path, { color: '#ffffff', weight: 8, opacity: 0.95, interactive: false }).addTo(roadLayer); // white edge
			L.polyline(path, { color: lineStyle(r.id).c, weight: 5, opacity: 0.95, interactive: false }).addTo(roadLayer);
		}
	}
	const bounds = L.latLngBounds([]);
	for (const s of Object.values(r.stops)) {
		bounds.extend([s.lat, s.lon]);
		const dot = L.circleMarker([s.lat, s.lon], { radius: 4.5, color: '#0b2a6f', weight: 2, fillColor: '#ffffff', fillOpacity: 1 });
		dot.bindPopup('', { closeButton: false, minWidth: 230, maxWidth: 320, className: 'stop-pop', autoPan: false });
		dot.on('popupopen', (e) => beginStop(s.id, e.popup));
		dot.on('popupclose', closeStop);
		dot.addTo(stopLayer);
	}
	routeBounds = bounds.isValid() ? bounds : null;
	if (bounds.isValid()) {
		// Keep you in the picture when the route runs close enough to be useful.
		if (me && Object.values(r.stops).some((s) => metres(me!, s) < 3000)) bounds.extend([me.lat, me.lon]);
		map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
	}
}

function stopHtml(stopId: string) {
	const s = route?.stops[stopId];
	if (!s) return '';
	const head = `<b>${esc(s.name.replace(/ (Underground|DLR|Rail|Tram) Stop$| (Underground|DLR|Rail) Station$/, ''))}</b>`;
	if (!openStop || openStop.stopId !== stopId) return head;
	if (!openStop.preds) return `${head}<div class="pop-sub">${openStop.failed ? 'Could not load this stop. Trying again…' : 'Loading…'}</div>`;
	const board = stopBoard(openStop.preds, openStop.age0 + (performance.now() - openStop.got) / 1000);
	if (!board.length) return `${head}<div class="pop-sub">No trains due soon</div>`;
	const rows = board
		.map(
			(d) =>
				`<li><button type="button" data-line="${esc(d.line)}"${d.line === route?.id ? ' class="here"' : ''} aria-label="Show the ${esc(d.name)} line to ${esc(d.to || 'unknown')}"><span class="pill">${esc(d.name)}</span><span class="to">${esc(d.to || '…')}</span><span class="eta">${minutes(d.eta)}</span></button></li>`,
		)
		.join('');
	return `${head}<ul class="stop-board">${rows}</ul><div class="pop-sub">Tap a train to follow its line</div>`;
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
	// Tapping a train on the board switches the map to that line.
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

function busHtml(b: Bus, rel: Approach | null) {
	const nxt = b.next ? `<div class="pop-sub">Next: ${esc(b.next.name)}, ${minutes(Math.max(0, b.next.eta))}</div>` : '';
	const way = rel ? `<div class="pop-way"><span class="key ${rel}" aria-hidden="true"></span>${rel === 'towards' ? 'Heading towards you' : 'Heading away from you'}</div>` : '';
	return `<b>${esc(route ? lineName(route.id) : '')}</b> to ${esc(b.dest || 'unknown')}${way}${nxt}<div class="pop-sub">${b.v.startsWith('x-') ? '' : `Train ${esc(b.v)}`}${b.idle ? ' · standing' : ''}</div>`;
}

const pinClass = (b: Bus, rel: Approach | null) => {
	const name = route ? lineStyle(route.id).short : '';
	return `bus-pin train-pin ${rel ?? 'unk'}${name.length > 3 ? ' long' : ''}${b.idle ? ' idle' : ''}`;
};
// With your location off, trains take their line's colour; with it on, orange or navy as on the bus map.
const tint = (m: L.Marker, rel: Approach | null) => {
	const el = m.getElement();
	if (!el || !route) return;
	const st = lineStyle(route.id);
	el.style.setProperty('--c', rel ? '' : st.c);
	el.style.setProperty('--t', rel ? '' : st.t);
};

function icon(b: Bus, cls: string) {
	const name = route ? lineStyle(route.id).short : '';
	return L.divIcon({
		className: cls,
		html: `<i></i><b>${esc(name)}</b>`,
		iconSize: [30, 30],
		iconAnchor: [15, 15],
	});
}

function render() {
	if (!route || !tracks || !live) return;
	const buses = placeBuses(route, tracks, live.preds, elapsed(), TRAIN_SPEED);
	const keep = new Set<string>();
	let toward = 0;
	for (const b of buses) {
		keep.add(b.key);
		const rel = me ? approach(b, me).state : null;
		if (rel === 'towards') toward++;
		const cls = pinClass(b, rel);
		const have = markers.get(b.key);
		if (have) {
			have.m.setLatLng([b.lat, b.lon]);
			if (have.cls !== cls) {
				have.m.setIcon(icon(b, cls)); // colour or fade changed: draw it again
				have.cls = cls;
				tint(have.m, rel);
			}
			have.m.getElement()?.style.setProperty('--h', `${b.heading}deg`);
			have.bus = b;
			have.rel = rel;
			if (have.m.isPopupOpen()) have.m.getPopup()!.setContent(busHtml(b, rel));
		} else {
			const m = L.marker([b.lat, b.lon], { icon: icon(b, cls), keyboard: false, riseOnHover: true });
			m.bindPopup(() => {
				const cur = markers.get(b.key);
				return busHtml(cur?.bus ?? b, cur ? cur.rel : rel);
			}, { closeButton: false });
			m.addTo(busLayer);
			m.getElement()?.style.setProperty('--h', `${b.heading}deg`);
			tint(m, rel);
			markers.set(b.key, { m, bus: b, rel, cls });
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
		`<b>${esc(lineName(route.id))}</b> · ${buses.length} ${buses.length === 1 ? 'train' : 'trains'}${me && buses.length ? ` · ${toward} towards you` : ''} · updated ${ago < 3 ? 'just now' : `${ago}s ago`}` +
			(problem ? ` · <span class="warn">${esc(problem)}</span>` : ''),
	);
}

// ---------- Loading ----------
async function refresh(run: number) {
	if (!route) return;
	try {
		const raw = await tfl(`/Line/${route.id}/Arrivals`);
		if (run !== token) return;
		const { preds, at } = shapePreds(prepTrainArrivals(raw, route));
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
		if (!out && !back) throw new NotFound('No such line');
		route = shapeRoute(id, out, back);
		tracks = buildTracks(route);
		const { preds, at } = shapePreds(prepTrainArrivals(arrivals, route));
		const skew = at ? (Date.now() - at) / 1000 : 0;
		live = { preds, age0: skew > -5 && skew < 90 ? Math.max(0, skew) : 0, got: performance.now() };
		q.value = route.name;
		drawRoute(route);
		render();
		paintLoc();
		if (!preds.length) say(`<b>${esc(route.name)}</b> · no live trains right now (it may not be running at this hour)`);
		startPolling(run);
	} catch (e) {
		if (run !== token) return;
		route = null;
		say(
			e instanceof NotFound ? `No line called “${esc(raw.trim())}”. Check the name and try again.` : e instanceof Busy ? 'TfL is busy right now. Try again in a minute.' : 'Could not reach TfL. Check your connection and try again.',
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

// ---------- Suggestions under the search box ----------
function paintChips() {
	const items = me && nearby.length
		? nearby.slice(0, 10).map((n) => ({ id: n.id, name: n.name, sub: far(n.d) }))
		: QUICK.flatMap((id) => {
				const l = lines.find((x) => x.id === id);
				return l ? [{ id: l.id, name: l.name, sub: '' }] : [];
			});
	const label = $('bus-chips-label');
	label.textContent = me && nearby.length ? 'Lines near you' : 'Popular lines';
	label.hidden = !items.length;
	$('bus-chips').replaceChildren(
		...items.map((it) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.innerHTML = `${esc(it.name)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}`;
			b.setAttribute('aria-label', `Show the ${it.name} line${it.sub ? `, ${it.sub} away` : ''}`);
			b.addEventListener('click', () => select(it.id));
			return b;
		}),
	);
}

// ---------- Your location ----------
const locBtn = $<HTMLButtonElement>('bus-locate');
const locOff = $<HTMLButtonElement>('bus-locate-off');
const legend = $('bus-legend');

function paintLoc() {
	$('bus-locate-text').textContent = locBusy ? 'Finding you…' : me ? 'Centre on me' : 'Use my location';
	locBtn.classList.toggle('on', !!me);
	locOff.hidden = watchId === null;
	if (locMsg) {
		legend.className = 'bus-legend warn';
		legend.textContent = locMsg;
	} else if (me && route) {
		legend.className = 'bus-legend';
		legend.innerHTML = '<span class="key towards" aria-hidden="true"></span>Towards you<span class="key away" aria-hidden="true"></span>Away from you';
	} else if (me) {
		legend.className = 'bus-legend';
		legend.textContent = 'Pick a line to see which trains are heading your way.';
	}
	legend.hidden = !(locMsg || me);
}

function drawMe() {
	youLayer.clearLayers();
	if (!me) return;
	if (meAcc > 20 && meAcc < 1500) L.circle([me.lat, me.lon], { radius: meAcc, color: '#0b2a6f', weight: 1, opacity: 0.35, fillColor: '#0b2a6f', fillOpacity: 0.08, interactive: false }).addTo(youLayer);
	L.marker([me.lat, me.lon], {
		icon: L.divIcon({ className: 'you-pin', html: '<b></b><span>You</span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
		interactive: false,
		keyboard: false,
		zIndexOffset: 500,
	}).addTo(youLayer);
}

function onFix(pos: GeolocationPosition) {
	const first = !me;
	me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
	meAcc = pos.coords.accuracy || 0;
	locBusy = false;
	locMsg = '';
	drawMe();
	paintLoc();
	loadNearby();
	if (first) {
		if (!route) map.setView([me.lat, me.lon], 16);
		else if (routeBounds && !map.getBounds().contains([me.lat, me.lon])) {
			const all = L.latLngBounds(routeBounds.getSouthWest(), routeBounds.getNorthEast()).extend([me.lat, me.lon]);
			if (all.getSouthWest().distanceTo(all.getNorthEast()) < 30000) map.fitBounds(all, { padding: [40, 40], maxZoom: 15 });
		}
	}
	render();
}

function onLocErr(e: GeolocationPositionError) {
	stopLocation();
	locMsg = e.code === 1 ? 'Location is blocked for this site. Allow it in your browser to colour trains by direction.' : 'Could not find you just now. Try again.';
	paintLoc();
}

function startLocation() {
	if (!('geolocation' in navigator)) {
		locMsg = 'This browser cannot share your location.';
		paintLoc();
		return;
	}
	if (watchId !== null) {
		if (me) map.setView([me.lat, me.lon], Math.max(map.getZoom(), 16)); // already on: bring me back to the map
		return;
	}
	locMsg = '';
	locBusy = true;
	paintLoc();
	watchId = navigator.geolocation.watchPosition(onFix, onLocErr, { enableHighAccuracy: false, maximumAge: 10000, timeout: 30000 });
}

function stopLocation() {
	if (watchId !== null) navigator.geolocation.clearWatch(watchId);
	watchId = null;
	locBusy = false;
	me = null;
	nearby = [];
	nearbyFrom = null;
	youLayer.clearLayers();
	paintChips();
	paintLoc();
	render();
}

async function loadNearby() {
	if (!me || nearbyBusy || (nearbyFrom && metres(me, nearbyFrom) < 250)) return;
	nearbyBusy = true;
	const here = me;
	try {
		// Rounded to about 100 m before it leaves the page.
		const ask = (radius: number) =>
			tfl(`/StopPoint?lat=${here.lat.toFixed(3)}&lon=${here.lon.toFixed(3)}&stopTypes=NaptanMetroStation,NaptanRailStation,NaptanPublicBusCoachTram&radius=${radius}&modes=${MODES}`);
		const ours = (f: Nearby[]) => f.filter((n) => lines.some((l) => l.id === n.id)); // stations also list their buses
		let found = ours(shapeNearby(await ask(1000), here));
		if (!found.length) found = ours(shapeNearby(await ask(2500), here));
		if (me) {
			nearby = found;
			nearbyFrom = here;
		}
	} catch {
		setTimeout(loadNearby, 20000); // TfL busy or offline: try again shortly
	} finally {
		nearbyBusy = false;
	}
	paintChips();
	if (document.activeElement === q) openList();
}

locBtn.addEventListener('click', startLocation);
locOff.addEventListener('click', () => {
	locMsg = '';
	stopLocation();
});
// If they have already said yes to this site, pick it up straight away without asking again.
navigator.permissions
	?.query({ name: 'geolocation' as PermissionName })
	.then((p) => p.state === 'granted' && startLocation())
	.catch(() => {});

// ---------- Start ----------
(async () => {
	const fromHash = decodeURIComponent(location.hash.slice(1));
	if (fromHash) select(fromHash);
	try {
		lines = shapeLines(await tfl(`/Line/Mode/${MODES}`));
	} catch {
		return;
	}
	buildRouteList();
	paintChips();
	const now = current();
	if (now) q.value = now.name;
	else if (fromHash) q.value = lineName(fromHash.toLowerCase());
})();
