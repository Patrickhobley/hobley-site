// Live buses across England. The page asks hobley.me/api/mainbus for whatever is on screen; that passes the
// question to the Bus Open Data Service with the site's key and shares answers between visitors for 15 seconds.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

interface Bus { id: string; line: string; op: string; to: string; from: string; lat: number; lon: number; bearing: number | null; at: string }

const POLL_MS = 15000;
const START = { route: '270', bounds: L.latLngBounds([50.81, -0.22], [51.14, 0.03]) }; // East Grinstead to Brighton
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const map = L.map('map', { zoomControl: false, preferCanvas: true, minZoom: 7 });
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
	maxZoom: 19,
	attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Bus data: DfT Bus Open Data Service',
}).addTo(map);
const busLayer = L.layerGroup().addTo(map);
const youLayer = L.layerGroup().addTo(map);

const q = $<HTMLInputElement>('bus-q');
const status = $('bus-status');
const say = (html: string, warn = false) => {
	status.innerHTML = html;
	status.classList.toggle('warn', warn);
};

let buses: Bus[] = [];
let got = 0;
let problem = '';
let run = 0;
const markers = new Map<string, { m: L.Marker; cls: string }>();
const wanted = () => q.value.trim().toUpperCase();
const minsOld = (b: Bus) => (Date.now() - Date.parse(b.at)) / 60000;

function icon(b: Bus, cls: string) {
	return L.divIcon({ className: cls, html: `<i></i><b>${esc(b.line)}</b>`, iconSize: [30, 30], iconAnchor: [15, 15] });
}
function popup(b: Bus) {
	const old = minsOld(b);
	const seen = old < 1 ? 'just now' : `${Math.round(old)} min ago`;
	return `<b>${esc(b.line)}</b> to ${esc(b.to || 'unknown')}${b.from ? `<div class="pop-sub">From ${esc(b.from)}</div>` : ''}<div class="pop-sub">${esc(b.op)} · position ${seen}</div>`;
}

function render() {
	const want = wanted();
	const shown = buses.filter((b) => !want || b.line.toUpperCase() === want);
	const keep = new Set<string>();
	for (const b of shown) {
		keep.add(b.id);
		const cls = `bus-pin ${want ? 'towards' : 'unk'}${b.line.length > 3 ? ' long' : ''}${minsOld(b) > 4 ? ' idle' : ''}`;
		const have = markers.get(b.id);
		if (have) {
			have.m.setLatLng([b.lat, b.lon]);
			if (have.cls !== cls) (have.m.setIcon(icon(b, cls)), (have.cls = cls));
			have.m.setPopupContent(popup(b));
		} else {
			const m = L.marker([b.lat, b.lon], { icon: icon(b, cls), keyboard: false, riseOnHover: true }).bindPopup(popup(b), { closeButton: false }).addTo(busLayer);
			markers.set(b.id, { m, cls });
		}
		const el = markers.get(b.id)!.m.getElement();
		el?.style.setProperty('--h', `${b.bearing ?? 0}deg`);
		el?.classList.toggle('nodir', b.bearing === null);
	}
	for (const [id, v] of markers) if (!keep.has(id)) (busLayer.removeLayer(v.m), markers.delete(id));

	const ago = got ? Math.round((Date.now() - got) / 1000) : 0;
	const what = want ? `<b>Route ${esc(want)}</b> · ${shown.length} ${shown.length === 1 ? 'bus' : 'buses'} in view` : `<b>${shown.length}</b> ${shown.length === 1 ? 'bus' : 'buses'} in view`;
	if (problem) say(`${got ? `${what} · ` : ''}<span class="warn">${esc(problem)}</span>`, !got);
	else if (got) say(`${what} · updated ${ago < 3 ? 'just now' : `${ago}s ago`}${want && !shown.length ? ' · none on screen, try zooming out' : ''}`);
	paintChips();
}

function paintChips() {
	const want = wanted();
	const lines = [...new Set(buses.map((b) => b.line).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
	const label = $('bus-chips-label');
	label.hidden = !lines.length;
	const all = ['', ...lines].slice(0, 30);
	const chips = $('bus-chips');
	const sig = all.join('|') + '#' + want;
	if (chips.dataset.sig === sig) return;
	chips.dataset.sig = sig;
	chips.replaceChildren(
		...all.map((l) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.textContent = l || 'All';
			b.setAttribute('aria-pressed', String(l.toUpperCase() === want));
			b.addEventListener('click', () => pick(l));
			return b;
		}),
	);
}

function pick(line: string) {
	q.value = line;
	try {
		localStorage.setItem('mainbus-route', line);
	} catch {}
	history.replaceState(null, '', line ? `#${encodeURIComponent(line)}` : location.pathname);
	render();
}

async function refresh() {
	const me = ++run;
	const b = map.getBounds();
	const box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(3)).join(',');
	try {
		const res = await fetch(`/api/mainbus?box=${box}`);
		const data: any = await res.json().catch(() => ({}));
		if (me !== run) return;
		if (!res.ok) throw new Error(data.error || 'Bus data is not answering.');
		buses = data.buses ?? [];
		got = Date.now();
		problem = '';
	} catch (e: any) {
		if (me !== run) return;
		problem = e?.message || 'Could not load buses.';
		if (/zoom in/i.test(problem)) buses = [];
	}
	render();
}

let moveTimer = 0;
map.on('moveend', () => {
	clearTimeout(moveTimer);
	moveTimer = window.setTimeout(refresh, 400);
});
setInterval(() => !document.hidden && refresh(), POLL_MS);
setInterval(() => !document.hidden && render(), 5000);
document.addEventListener('visibilitychange', () => !document.hidden && refresh());
q.addEventListener('input', () => pick(q.value.trim()));

// ---------- Your location ----------
const locBtn = $<HTMLButtonElement>('bus-locate');
let watching = false;
let me: L.LatLng | null = null;
function drawMe() {
	youLayer.clearLayers();
	if (!me) return;
	L.marker(me, {
		icon: L.divIcon({ className: 'you-pin', html: '<b></b><span>You</span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
		interactive: false,
		keyboard: false,
		zIndexOffset: 500,
	}).addTo(youLayer);
}
locBtn.addEventListener('click', () => {
	if (me) return void map.setView(me, Math.max(map.getZoom(), 14));
	if (!('geolocation' in navigator)) return say('This browser cannot share your location.', true);
	if (watching) return;
	watching = true;
	$('bus-locate-text').textContent = 'Finding you…';
	navigator.geolocation.watchPosition(
		(pos) => {
			const first = !me;
			me = L.latLng(pos.coords.latitude, pos.coords.longitude);
			$('bus-locate-text').textContent = 'Centre on me';
			locBtn.classList.add('on');
			drawMe();
			if (first) map.setView(me, 14);
		},
		(e) => {
			watching = false;
			$('bus-locate-text').textContent = 'Use my location';
			say(e.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings.' : 'Could not find you just now. Try again.', true);
		},
		{ enableHighAccuracy: false, maximumAge: 15000, timeout: 30000 },
	);
});

// ---------- Start ----------
let first = decodeURIComponent(location.hash.slice(1));
if (!first) {
	try {
		first = localStorage.getItem('mainbus-route') ?? START.route;
	} catch {
		first = START.route;
	}
}
q.value = first;
map.fitBounds(START.bounds);
render();
refresh();
