// Live London bus map. The browser asks TfL's open data API directly, so each visitor has their own
// request allowance. Nothing is stored on a server.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
	approach, buildTracks, far, isNightBus, isRunning, isTrain, londonHour, metres, minutes, modeLabel, nearLines, phaseOf, pickChecks, pinTag,
	placeBuses, shapeLines, shapePreds, shapeNearStops, shapeRoute, shapeRunning, shapeStopPreds, shapeTrainStatus, stopBoard,
	type Approach, type Bus, type Here, type LineInfo, type Nearby, type NearStop, type Pred, type Route, type Service, type StopPred, type Track, type Dir,
} from '../lib/bus';

const API = 'https://api.tfl.gov.uk';
const POLL_MS = 15000;
const QUICK = ['11', '15', '24', '25', '38', '73', '159', '205'];
const QUICK_NIGHT = ['n29', 'n38', 'n73', 'n15', 'n25', 'n205', 'n18', 'n9']; // busy night routes, shown first after dark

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
// A place picked in the search box: where the visitor wants to get to. Routes serving it are suggested,
// and without a location the buses are coloured by whether they are heading towards it.
interface Place { name: string; sub: string; lat: number; lon: number }
let dest: Place | null = null;
let destRoutes: Nearby[] = [];
let destLoading = false;
const ref = () => me ?? dest; // what "towards" means on the map
const whereWord = () => (me ? 'you' : dest?.name ?? 'you');
let watchId: number | null = null;
let locBusy = false;
let locMsg = '';
let nearBus: NearStop[] = []; // bus stops close to you
let nearBoards = new Map<string, Set<string>>(); // for each of those we asked about: the routes with a bus due there now
let nearStations: NearStop[] = []; // train stations close to you
let nearby: Nearby[] = []; // routes near you that are running now, nearest first
let nearbyFrom: Here | null = null;
let nearbyBusy = false;

// What is running now: night buses and the Night Tube after dark, the day routes by day.
const svc: Service = { phase: phaseOf(londonHour(Date.now())), trains: null, buses: null };
let filter: 'all' | 'bus' | 'train' = 'all';
let showAllRoutes = false;
let linesReady: () => void = () => {};
const linesLoaded = new Promise<void>((res) => (linesReady = res));
// A route with a vehicle due at a stop near you is running, whatever the clock says.
const running = (l: LineInfo) => isRunning(l, svc) || nearby.some((n) => n.id === l.id);
const inFilter = (l: LineInfo) => filter === 'all' || (filter === 'train') === isTrain(l.mode);
const nearInFilter = (n: Nearby) => filter === 'all' || (filter === 'train') === (n.mode === 'train');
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
let shownPlaces: Place[] = [];
let placesFor = ''; // the text the place suggestions belong to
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
const options = () => [...list.children].filter((li) => li.getAttribute('role') === 'option');
function paintList() {
	options().forEach((li, i) => {
		li.setAttribute('aria-selected', String(i === active));
		if (i === active) q.setAttribute('aria-activedescendant', li.id);
	});
}
function openList() {
	const text = typed ? q.value.trim().toLowerCase() : '';
	if (!text) {
		// Nothing typed yet: suggest the routes near you that are running now.
		const near = nearby.filter(nearInFilter).slice(0, 8);
		if (!me || !near.length) return closeList();
		shown = near.map((n) => lines.find((l) => l.id === n.id) ?? { id: n.id, name: n.name, mode: n.mode === 'train' ? 'tube' : 'bus' });
	} else {
		if (!lines.length) return closeList();
		// Only routes that are running now are suggested, the ones near you first.
		const live = lines.filter((l) => inFilter(l) && running(l));
		const starts = live.filter((l) => l.name.toLowerCase().startsWith(text) || l.id.startsWith(text));
		const has = live.filter((l) => !starts.includes(l) && (l.name.toLowerCase().includes(text) || l.id.includes(text)));
		shown = [...starts.sort(byNear), ...has.sort(byNear)].slice(0, 8);
		// A number typed in full that is not running: say so instead of leaving the list empty.
		const exact = lines.find((l) => l.name.toLowerCase() === text && !running(l));
		if (exact) shown.push(exact);
	}
	list.replaceChildren(
		...shown.map((l, i) => {
			const li = document.createElement('li');
			li.id = `bus-opt-${i}`;
			li.setAttribute('role', 'option');
			const off = !running(l);
			li.className = off ? 'off' : '';
			const near = nearFor(l.id);
			li.innerHTML = `<b>${esc(l.name)}</b><span>${off ? 'Not running right now' : near ? `${far(near.d)} away · ${esc(near.stop)}` : modeLabel(l.mode)}</span>`;
			li.addEventListener('mousedown', (e) => {
				e.preventDefault();
				choose(l.id);
			});
			return li;
		}),
	);
	// Places and postcodes from the same box, under the routes.
	const placesNow = typed && placesFor === text ? shownPlaces : [];
	if (placesNow.length) {
		const head = document.createElement('li');
		head.className = 'head';
		head.setAttribute('role', 'presentation');
		head.textContent = 'Places';
		list.append(head);
		placesNow.forEach((p, i) => {
			const li = document.createElement('li');
			li.id = `bus-place-${i}`;
			li.setAttribute('role', 'option');
			li.className = `place${inLondon(p) ? '' : ' off'}`;
			li.innerHTML = `<b>${esc(p.name)}</b><span>${esc(inLondon(p) ? p.sub : 'Outside London')}</span>`;
			li.addEventListener('mousedown', (e) => (e.preventDefault(), goTo(p)));
			list.append(li);
		});
	}
	const total = shown.length + placesNow.length;
	list.hidden = !total;
	q.setAttribute('aria-expanded', String(!!total));
	active = total ? 0 : -1;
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
	lookUpPlaces(q.value.trim());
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
		const n = options().length;
		if (!n) return;
		e.preventDefault();
		active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
		paintList();
	} else if (e.key === 'Enter') {
		e.preventDefault();
		const typed = q.value.trim().toLowerCase();
		const exact = lines.find((l) => l.name.toLowerCase() === typed);
		if (!exact && active >= shown.length && placesFor === typed && shownPlaces[active - shown.length]) return goTo(shownPlaces[active - shown.length]);
		const pick = exact ?? (active >= 0 ? shown[active] : undefined);
		if (pick) choose(pick.id);
		else if (shownPlaces.length && placesFor === typed) goTo(shownPlaces[0]);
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
	if (!lines.length) return;
	const pool = lines.filter(inFilter);
	const buses = pool.filter((l) => !isTrain(l.mode));
	const night: [string, LineInfo[]] = ['Night buses', buses.filter((l) => l.mode !== 'river-bus' && isNightBus(l.name))];
	const day: [string, LineInfo[]] = ['Day buses', buses.filter((l) => l.mode !== 'river-bus' && !isNightBus(l.name))];
	const river: [string, LineInfo[]] = ['River buses', buses.filter((l) => l.mode === 'river-bus')];
	const trains = ['tube', 'overground', 'dlr', 'elizabeth-line'].map((m) => [modeLabel(m), pool.filter((l) => l.mode === m)] as [string, LineInfo[]]);
	// After dark the night routes and the Night Tube come first.
	const groups = svc.phase === 'day' ? [day, night, river, ...trains] : [night, ...trains, day, river];
	const body = $('bus-routes-body');
	body.replaceChildren();
	for (const [title, all] of groups) {
		const items = all.filter((l) => showAllRoutes || running(l));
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
			const off = !running(l);
			b.className = off ? 'off' : '';
			b.setAttribute('aria-label', `${isTrain(l.mode) ? 'Line' : 'Route'} ${l.name}${off ? ', not running now' : ''}`);
			li.appendChild(b);
			ul.appendChild(li);
		}
		body.appendChild(h);
		body.appendChild(ul);
	}
	if (!body.children.length) body.textContent = 'Nothing is running in this group right now.';
	$('bus-routes-n').textContent = `(${pool.filter(running).length} running)`;
	routesBox.hidden = false;
	const now = current();
	if (now) markCurrent(now.id);
}
$<HTMLInputElement>('bus-routes-all').addEventListener('change', (e) => {
	showAllRoutes = (e.target as HTMLInputElement).checked;
	buildRouteList();
});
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
			L.polyline(path, { color: '#3a6ad6', weight: 4, opacity: 0.95, interactive: false }).addTo(roadLayer);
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

function busHtml(b: Bus, rel: Approach | null) {
	const nxt = b.next ? `<div class="pop-sub">Next: ${esc(b.next.name)}, ${minutes(Math.max(0, b.next.eta))}</div>` : '';
	const way = rel ? `<div class="pop-way"><span class="key ${rel}" aria-hidden="true"></span>${rel === 'towards' ? 'Heading towards you' : 'Heading away from you'}</div>` : '';
	return `<b>${esc(route ? lineName(route.id) : '')}</b> to ${esc(b.dest || 'unknown')}${way}${nxt}<div class="pop-sub">${esc(b.v)}${b.idle ? ' · standing' : ''}</div>`;
}

const pinText = () => (route ? pinTag(route.id, lineName(route.id), route.mode) : '');
const pinClass = (b: Bus, rel: Approach | null) =>
	`bus-pin ${rel ?? 'unk'}${route && isTrain(route.mode) ? ' train' : ''}${pinText().length > 3 ? ' long' : ''}${b.idle ? ' idle' : ''}`;

function icon(b: Bus, cls: string) {
	return L.divIcon({
		className: cls,
		html: `<i></i><b>${esc(pinText())}</b>`,
		iconSize: [30, 30],
		iconAnchor: [15, 15],
	});
}

function render() {
	if (!route || !tracks || !live) return;
	const buses = placeBuses(route, tracks, live.preds, elapsed());
	const keep = new Set<string>();
	let toward = 0;
	for (const b of buses) {
		keep.add(b.key);
		const at = ref();
		const rel = at ? approach(b, at).state : null;
		if (rel === 'towards') toward++;
		const cls = pinClass(b, rel);
		const have = markers.get(b.key);
		if (have) {
			have.m.setLatLng([b.lat, b.lon]);
			if (have.cls !== cls) {
				have.m.setIcon(icon(b, cls)); // colour or fade changed: draw it again
				have.cls = cls;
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
		`<b>${esc(lineName(route.id))}</b> · ${buses.length} ${isTrain(route.mode) ? 'train' : 'bus'}${buses.length === 1 ? '' : isTrain(route.mode) ? 's' : 'es'}${ref() && buses.length ? ` · ${toward} towards ${esc(whereWord())}` : ''} · updated ${ago < 3 ? 'just now' : `${ago}s ago`}` +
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
		const known = lines.find((l) => l.id === id);
		if (known) route.mode = known.mode;
		tracks = buildTracks(route);
		const { preds, at } = shapePreds(arrivals);
		const skew = at ? (Date.now() - at) / 1000 : 0;
		live = { preds, age0: skew > -5 && skew < 90 ? Math.max(0, skew) : 0, got: performance.now() };
		q.value = route.name;
		drawRoute(route);
		render();
		paintLoc();
		if (!preds.length) say(`<b>${esc(route.name)}</b> · no live ${isTrain(route.mode) ? 'trains right now (the line may be closed at this hour)' : 'buses right now (it may not be running at this hour)'}`);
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

// ---------- Suggestions under the search box ----------
// Only routes that are running now are ever suggested.
function popular(): LineInfo[] {
	const pool = lines.filter((l) => inFilter(l) && running(l));
	const late = svc.phase !== 'day';
	const seen = new Set<string>();
	const buses = [...(late ? QUICK_NIGHT : []), ...QUICK].flatMap((id) => {
		const l = pool.find((x) => x.id === id);
		if (!l || seen.has(id)) return [];
		seen.add(id);
		return [l];
	});
	const trains = pool.filter((l) => isTrain(l.mode));
	if (filter === 'train') return trains.slice(0, 10);
	if (filter === 'bus') return buses.slice(0, 8);
	return late ? [...trains.slice(0, 5), ...buses.slice(0, 5)] : buses.slice(0, 8);
}

function paintChips() {
	const near = me ? nearby.filter(nearInFilter).slice(0, 10) : [];
	// Going somewhere: routes that serve it, the ones that also stop near you first.
	const toDest = dest ? destRoutes.filter(nearInFilter) : [];
	const both = (id: string) => near.some((n) => n.id === id);
	const items = toDest.length
		? [...toDest.filter((n) => both(n.id)), ...toDest.filter((n) => !both(n.id))].slice(0, 10).map((n) => ({ id: n.id, name: n.name, sub: both(n.id) ? 'near you too' : `${far(n.d)} from it` }))
		: near.length
			? near.map((n) => ({ id: n.id, name: n.name, sub: far(n.d) }))
			: popular().map((l) => ({ id: l.id, name: l.name, sub: '' }));
	const label = $('bus-chips-label');
	label.textContent = toDest.length
		? `Routes to ${dest!.name} · running now`
		: dest && destLoading
			? `Looking for routes to ${dest.name}…`
			: near.length
		? 'Routes near you · running now'
		: filter === 'train'
			? 'Trains running now'
			: svc.phase !== 'day'
				? 'Night services running now'
				: 'Popular routes';
	label.hidden = !items.length;
	$('bus-chips').replaceChildren(
		...items.map((it) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.innerHTML = `${esc(it.name)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}`;
			b.setAttribute('aria-label', `Show ${it.name}${it.sub ? `, ${it.sub}` : ''}`);
			b.addEventListener('click', () => select(it.id));
			return b;
		}),
	);
}

// ---------- Buses, trains, or both ----------
const modeBox = $('bus-modes');
function paintModes() {
	modeBox.querySelectorAll<HTMLElement>('button[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === filter)));
}
modeBox.addEventListener('click', (e) => {
	const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-mode]');
	if (!b) return;
	filter = b.dataset.mode as typeof filter;
	paintModes();
	refreshUi();
});

// Everything that depends on what is running: suggestions, the route list, the routes near you.
function refreshUi() {
	svc.phase = phaseOf(londonHour(Date.now()));
	computeNearby();
	buildRouteList();
	paintChips();
	if (document.activeElement === q) openList();
}

async function loadStatus() {
	try {
		svc.trains = shapeTrainStatus(await tfl('/Line/Mode/tube,overground,dlr,elizabeth-line/Status'));
		refreshUi();
	} catch {
		/* try again on the next round */
	}
}

// In the small hours only some day routes still run, so ask TfL which routes have a bus on the road.
async function loadRunning() {
	svc.phase = phaseOf(londonHour(Date.now()));
	if (svc.phase !== 'night') {
		svc.buses = null;
		return;
	}
	const stop = new AbortController();
	const timer = setTimeout(() => stop.abort(), 45000);
	try {
		const set = shapeRunning(await tfl('/Mode/bus/Arrivals?count=1', stop.signal));
		if (!set.size) throw new Error('no buses listed'); // an empty answer is a hiccup, not a closed network
		svc.buses = set;
		refreshUi();
	} catch {
		/* until it answers, only the night routes are suggested */
	} finally {
		clearTimeout(timer);
	}
}

// ---------- Your location ----------
const locBtn = $<HTMLButtonElement>('bus-locate');
const locOff = $<HTMLButtonElement>('bus-locate-off');
const legend = $('bus-legend');

function paintLoc() {
	$('bus-locate-text').textContent = locBusy ? 'Finding you…' : me ? 'Centre on me' : 'Use my location';
	locBtn.classList.toggle('on', !!me);
	locOff.hidden = watchId === null;
	locOff.setAttribute('aria-label', 'Stop using my location');
	locOff.title = locOff.getAttribute('aria-label')!;
	if (locMsg) {
		legend.className = 'bus-legend warn';
		legend.textContent = locMsg;
	} else if (ref() && route) {
		legend.className = 'bus-legend';
		legend.innerHTML = `<span class="key towards" aria-hidden="true"></span>Towards ${esc(whereWord())}<span class="key away" aria-hidden="true"></span>Away from ${esc(whereWord())}`;
	}
	legend.hidden = !(locMsg || (ref() && route));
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
	if (dest && (!planFrom || metres(planFrom, me) > 300)) planTrip();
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
	locMsg = e.code === 1 ? 'Location is blocked for this site. Allow it in your browser to colour buses by direction.' : 'Could not find you just now. Try again.';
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
	nearBus = [];
	nearBoards = new Map();
	nearStations = [];
	nearby = [];
	nearbyFrom = null;
	youLayer.clearLayers();
	paintChips();
	paintLoc();
	render();
}

function computeNearby() {
	const live = (id: string) => {
		const l = lines.find((x) => x.id === id);
		return !!l && running(l);
	};
	const buses = nearLines(nearBus.filter((st) => nearBoards.has(st.id)), 'bus', (st, id) => nearBoards.get(st.id)!.has(id));
	const trains = nearLines(nearStations, 'train', (_st, id) => live(id));
	// Show each route the way the rest of the page names it ("Victoria", not "victoria").
	nearby = [...buses, ...trains].map((n) => ({ ...n, name: lines.find((x) => x.id === n.id)?.name ?? n.name })).sort((a, b) => a.d - b.d);
}

async function loadNearby(force = false) {
	if (!me || nearbyBusy || (!force && nearbyFrom && metres(me, nearbyFrom) < 250)) return;
	nearbyBusy = true;
	const here = me;
	try {
		await linesLoaded;
		// Rounded to about 100 m before it leaves the page.
		const ask = (radius: number, types: string, modes: string) =>
			tfl(`/StopPoint?lat=${here.lat.toFixed(3)}&lon=${here.lon.toFixed(3)}&stopTypes=${types}&radius=${radius}&modes=${modes}`);
		const trainLine = (id: string) => {
			const l = lines.find((x) => x.id === id);
			return !!l && isTrain(l.mode);
		};
		const [rawBus, rawStn] = await Promise.all([
			ask(600, 'NaptanPublicBusCoachTram', 'bus'),
			ask(1200, 'NaptanMetroStation,NaptanRailStation', 'tube,overground,dlr,elizabeth-line'),
		]);
		let stops = shapeNearStops(rawBus, here);
		if (!stops.length) stops = shapeNearStops(await ask(1500, 'NaptanPublicBusCoachTram', 'bus'), here);
		// Ask each stop what is due. A route with nothing due at the stops that serve it is not running, so it is not suggested.
		const boards = new Map<string, Set<string>>();
		await Promise.all(
			pickChecks(stops).map(async (st) => {
				const { preds } = shapeStopPreds(await tfl(`/StopPoint/${st.id}/Arrivals`));
				boards.set(st.id, new Set(preds.filter((p) => p.n > -20).map((p) => p.line)));
			}),
		);
		if (me) {
			nearBus = stops;
			nearBoards = boards;
			nearStations = shapeNearStops(rawStn, here, trainLine);
			nearbyFrom = here;
			computeNearby();
		}
	} catch {
		setTimeout(() => loadNearby(), 20000); // TfL busy or offline: try again shortly
	} finally {
		nearbyBusy = false;
	}
	paintChips();
	if (document.activeElement === q) openList();
}

locBtn.addEventListener('click', startLocation);

// ---------- Places and postcodes (same search box) ----------
// Place names and postcodes come from postcodes.io (free, open data from Ordnance Survey and the ONS).
// Picking one sets it as where you are going: the routes that stop near it are suggested, and a pin marks it.
const destLayer = L.layerGroup().addTo(map);
const inLondon = (p: Place) => p.lat > 51.25 && p.lat < 51.72 && p.lon > -0.57 && p.lon < 0.34;
const PC = 'https://api.postcodes.io';
let pRun = 0;
let pTimer = 0;

async function findPlaces(t: string): Promise<Place[]> {
	const get = async (path: string) => {
		const r = await fetch(PC + path);
		return r.ok ? ((await r.json()).result ?? []) : [];
	};
	const asPc = (r: any): Place => ({ name: r.postcode, sub: [r.admin_ward, r.admin_district].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude });
	if (/^[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}$/i.test(t)) {
		const r = await get(`/postcodes/${encodeURIComponent(t)}`);
		return r && r.latitude ? [asPc(r)] : [];
	}
	const [pcs, named] = await Promise.all([
		/^[a-z]{1,2}\d/i.test(t) ? get(`/postcodes?q=${encodeURIComponent(t)}&limit=3`) : Promise.resolve([]),
		get(`/places?q=${encodeURIComponent(t)}&limit=15`),
	]);
	const out: Place[] = [
		...(pcs as any[]).filter((r) => r.latitude).map(asPc),
		...(named as any[])
			.filter((r) => r.latitude)
			.map((r) => ({ name: r.name_1, sub: [r.district_borough || r.county_unitary, r.local_type].filter(Boolean).join(' · '), lat: r.latitude, lon: r.longitude })),
	];
	return out.sort((a, b) => Number(inLondon(b)) - Number(inLondon(a))).slice(0, 5); // London first: this map has TfL services only
}

function lookUpPlaces(text: string) {
	clearTimeout(pTimer);
	const t = text.toLowerCase();
	// Plain route numbers (38, 453, N29) are not places.
	if (t.length < 3 || /^n?\d{1,3}[a-z]?$/i.test(t)) {
		shownPlaces = [];
		placesFor = '';
		return;
	}
	pTimer = window.setTimeout(async () => {
		const run = ++pRun;
		let found: Place[] = [];
		try {
			found = await findPlaces(text);
		} catch {}
		if (run !== pRun || q.value.trim().toLowerCase() !== t) return;
		shownPlaces = found;
		placesFor = t;
		if (document.activeElement === q) openList();
	}, 250);
}

function drawDest() {
	destLayer.clearLayers();
	if (!dest) return;
	L.marker([dest.lat, dest.lon], {
		icon: L.divIcon({ className: 'you-pin dest-pin', html: `<b></b><span>${esc(dest.name)}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
		interactive: false,
		keyboard: false,
		zIndexOffset: 400,
	}).addTo(destLayer);
}

async function loadDest(p: Place) {
	destLoading = true;
	try {
		await linesLoaded;
		const ask = (radius: number, types: string, modes: string) =>
			tfl(`/StopPoint?lat=${p.lat.toFixed(3)}&lon=${p.lon.toFixed(3)}&stopTypes=${types}&radius=${radius}&modes=${modes}`);
		const known = (id: string) => lines.some((l) => l.id === id);
		const [rawBus, rawStn] = await Promise.all([
			ask(500, 'NaptanPublicBusCoachTram', 'bus'),
			ask(1000, 'NaptanMetroStation,NaptanRailStation', 'tube,overground,dlr,elizabeth-line'),
		]);
		const live = (_st: NearStop, id: string) => {
			const l = lines.find((x) => x.id === id);
			return !!l && running(l);
		};
		const found = [...nearLines(shapeNearStops(rawBus, p, known), 'bus', live), ...nearLines(shapeNearStops(rawStn, p, known), 'train', live)]
			.map((n) => ({ ...n, name: lines.find((x) => x.id === n.id)?.name ?? n.name }))
			.sort((a, b) => a.d - b.d);
		if (dest !== p) return;
		destRoutes = found;
		if (!found.length) locMsg = `No routes running near ${p.name} right now.`;
	} catch {
		if (dest === p) locMsg = 'Could not look up routes there just now. Try again.';
	}
	if (dest === p) destLoading = false;
	paintLoc();
	paintChips();
}

function goTo(p: Place) {
	closeList();
	q.blur();
	if (!inLondon(p)) {
		q.value = '';
		locMsg = `${p.name} is outside London. For buses there, try hobley.me/mainbus.`;
		paintLoc();
		return;
	}
	dest = p;
	destRoutes = [];
	locMsg = '';
	q.value = '';
	drawDest();
	$('bus-dest').hidden = false;
	$('bus-dest-name').textContent = p.name;
	if (me) map.fitBounds(L.latLngBounds([me.lat, me.lon], [p.lat, p.lon]), { padding: [60, 60], maxZoom: 16 });
	else map.setView([p.lat, p.lon], 15);
	paintLoc();
	paintChips();
	render();
	loadDest(p);
	planTrip();
}

function clearDest() {
	dest = null;
	destRoutes = [];
	locMsg = '';
	destLoading = false;
	destLayer.clearLayers();
	$('bus-dest').hidden = true;
	clearPlan();
	paintLoc();
	paintChips();
	render();
}
$('bus-dest-clear').addEventListener('click', clearDest);

// ---------- Best route (TfL Journey Planner) ----------
// From where you are to the place you searched for, across buses, the Tube, Overground, DLR, Elizabeth line
// and National Rail within London. Each step that is a bus or train can be opened on the live map.
const planBox = $('bus-plan');
const planLayer = L.layerGroup().addTo(map);
let planFrom: Here | null = null;
let planRun = 0;
let trips: any[] = [];
let openTrip = -1;

// TfL line colours for the leg tags; buses are red.
const LINE_COLOUR: Record<string, [string, string]> = {
	bakerloo: ['#B36305', '#fff'], central: ['#E32017', '#fff'], circle: ['#FFD300', '#111'], district: ['#00782A', '#fff'],
	'hammersmith-city': ['#F3A9BB', '#111'], jubilee: ['#A0A5A9', '#111'], metropolitan: ['#9B0056', '#fff'], northern: ['#000', '#fff'],
	piccadilly: ['#003688', '#fff'], victoria: ['#0098D4', '#fff'], 'waterloo-city': ['#95CDBA', '#111'], dlr: ['#00A4A7', '#fff'],
	elizabeth: ['#6950A1', '#fff'], liberty: ['#61686B', '#fff'], lioness: ['#F1B41C', '#111'], mildmay: ['#437EC1', '#fff'],
	suffragette: ['#39B97A', '#111'], weaver: ['#972861', '#fff'], windrush: ['#EF4D5E', '#fff'], tram: ['#5FB526', '#111'],
};
const legColour = (leg: any): [string, string] => {
	const id = leg?.routeOptions?.[0]?.lineIdentifier?.id ?? '';
	const mode = leg?.mode?.id ?? '';
	return LINE_COLOUR[id] ?? (mode === 'bus' ? ['#DC241F', '#fff'] : mode === 'national-rail' ? ['#1c3f94', '#fff'] : mode === 'river-bus' ? ['#039BE5', '#fff'] : ['#0b2a6f', '#fff']);
};
const hhmm = (iso: string) => (iso ? iso.slice(11, 16) : '');
const isWalk = (leg: any) => leg?.mode?.id === 'walking' || leg?.mode?.id === 'cycle';
const legName = (leg: any) => {
	const r = leg?.routeOptions?.[0];
	const mode = leg?.mode?.id;
	if (mode === 'national-rail') return r?.name ? `${r.name} train` : 'Train';
	if (mode === 'bus') return r?.name || 'Bus';
	return r?.name ? (mode === 'tube' && !/line$/i.test(r.name) ? `${r.name}` : r.name) : leg?.mode?.name ?? 'Transit';
};
const attr = (s: string) => esc(s);
const short = (s: string) => String(s ?? '').replace(/ (Underground|Rail|DLR|Overground|Tram) (Station|Stop)$/i, '');

function clearPlan() {
	planRun++;
	trips = [];
	openTrip = -1;
	planFrom = null;
	planLayer.clearLayers();
	planBox.hidden = true;
	planBox.innerHTML = '';
}

function paintPlan(note = '') {
	planBox.hidden = !dest;
	if (!dest) return;
	if (!me) {
		planBox.innerHTML = `<h2>Best routes to ${esc(dest.name)}</h2><p>Share your location to plan the quickest way there by bus and train.</p><button type="button" class="plan-locate" id="plan-locate">Use my location</button>`;
		$('plan-locate').addEventListener('click', startLocation);
		return;
	}
	if (note) {
		planBox.innerHTML = `<h2>Best routes to ${esc(dest.name)}</h2><p>${esc(note)}</p>`;
		return;
	}
	const fastest = Math.min(...trips.map((t) => t.duration ?? 1e9));
	planBox.innerHTML =
		`<h2>Best routes to ${esc(dest.name)}</h2>` +
		trips
			.map((t, i) => {
				const legs = (t.legs ?? []) as any[];
				const tags = legs
					.map((leg) => {
						if (isWalk(leg)) return `<span class="leg walk">🚶 ${leg.duration ?? ''}</span>`;
						const [c, tx] = legColour(leg);
						return `<span class="leg" style="--c:${c};--t:${tx}">${esc(legName(leg))}</span>`;
					})
					.join('<span class="arrow" aria-hidden="true">›</span>');
				const steps = legs
					.map((leg) => {
						const [c] = legColour(leg);
						const lineId = leg?.routeOptions?.[0]?.lineIdentifier?.id;
						const canShow = !isWalk(leg) && lineId && lines.some((l) => l.id === lineId);
						const where = isWalk(leg) ? '' : `<small>From ${esc(short(leg.departurePoint?.commonName ?? ''))}${leg.routeOptions?.[0]?.directions?.[0] ? ` towards ${esc(short(leg.routeOptions[0].directions[0]))}` : ''} · ${leg.duration} min</small>`;
						return `<li class="${isWalk(leg) ? 'walk' : ''}" style="--c:${isWalk(leg) ? 'var(--slate)' : c}"><time>${hhmm(leg.departureTime)}</time><div>${esc(leg.instruction?.summary ?? legName(leg))}${isWalk(leg) ? ` <small>${leg.duration} min</small>` : where}${canShow ? `<button type="button" data-line="${attr(lineId)}">See it live</button>` : ''}</div></li>`;
					})
					.join('');
				return `<div class="trip${i === openTrip ? ' open' : ''}">
					<button type="button" data-trip="${i}" aria-expanded="${i === openTrip}">
						<span class="trip-top"><b>${t.duration} min</b><span>${hhmm(t.startDateTime)} → ${hhmm(t.arrivalDateTime)}</span>${t.duration === fastest ? '<em>Fastest</em>' : ''}</span>
						<span class="legs">${tags}</span>
					</button>
					${i === openTrip ? `<ol class="steps">${steps}<li style="--c:var(--toward)"><time>${hhmm(t.arrivalDateTime)}</time><div>Arrive at ${esc(dest!.name)}</div></li></ol>` : ''}
				</div>`;
			})
			.join('');
}

function drawTrip(i: number) {
	planLayer.clearLayers();
	const t = trips[i];
	if (!t) return;
	const all: L.LatLngExpression[] = [];
	for (const leg of t.legs ?? []) {
		let pts: [number, number][] = [];
		try {
			pts = JSON.parse(leg?.path?.lineString ?? '[]');
		} catch {}
		if (!pts.length) continue;
		all.push(...pts);
		const [c] = legColour(leg);
		L.polyline(pts, isWalk(leg) ? { color: '#5b6b8c', weight: 4, dashArray: '2 8', lineCap: 'round', interactive: false } : { color: c, weight: 6, opacity: 0.9, interactive: false }).addTo(planLayer);
	}
	if (all.length) map.fitBounds(L.latLngBounds(all as L.LatLngTuple[]), { padding: [50, 50], maxZoom: 16 });
}

planBox.addEventListener('click', (e) => {
	const el = e.target as HTMLElement;
	const live = el.closest<HTMLElement>('button[data-line]');
	if (live) return select(live.dataset.line!);
	const head = el.closest<HTMLElement>('button[data-trip]');
	if (!head) return;
	const i = Number(head.dataset.trip);
	openTrip = openTrip === i ? -1 : i;
	paintPlan();
	if (openTrip >= 0) drawTrip(openTrip);
	else planLayer.clearLayers();
});

async function planTrip() {
	if (!dest) return;
	if (!me) return paintPlan();
	const run = ++planRun;
	const from = me;
	const to = dest;
	planFrom = from;
	planLayer.clearLayers();
	openTrip = -1;
	paintPlan('Finding the quickest routes…');
	try {
		const modes = 'bus,tube,overground,dlr,elizabeth-line,national-rail,tram,walking';
		const data = await tfl(
			`/Journey/JourneyResults/${from.lat.toFixed(4)},${from.lon.toFixed(4)}/to/${to.lat.toFixed(4)},${to.lon.toFixed(4)}?mode=${modes}&journeyPreference=leasttime`,
		);
		if (run !== planRun) return;
		trips = (Array.isArray(data?.journeys) ? data.journeys : []).slice(0, 4);
		if (!trips.length) return paintPlan('No routes found. TfL may not cover this trip.');
		openTrip = 0;
		paintPlan();
		drawTrip(0);
	} catch (err) {
		if (run !== planRun) return;
		paintPlan(err instanceof NotFound ? 'No routes found between here and there.' : 'TfL could not plan this just now. Try again in a minute.');
	}
}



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
	paintModes();
	loadStatus();
	loadRunning();
	try {
		lines = shapeLines(await tfl('/Line/Mode/bus,river-bus,tube,overground,dlr,elizabeth-line'));
	} catch {
		linesReady();
		return;
	}
	linesReady();
	refreshUi();
	const now = current();
	if (now) q.value = lineName(now.id);
	else if (fromHash) q.value = lineName(fromHash.toLowerCase());
})();

// Keep what counts as "running now" fresh while the page stays open.
setInterval(() => !document.hidden && loadStatus(), 5 * 60000);
setInterval(() => !document.hidden && loadRunning(), 15 * 60000);
setInterval(() => !document.hidden && me && loadNearby(true), 3 * 60000);
setInterval(() => {
	const p = phaseOf(londonHour(Date.now()));
	if (p === svc.phase) return;
	if (p === 'night') loadRunning();
	else svc.buses = null;
	refreshUi();
}, 60000);
