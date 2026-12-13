// /sauna: filter the server-rendered list, sort it by distance, and keep the map in step.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const PAGE = 24;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLUListElement>('sauna-list');
const input = $<HTMLInputElement>('sauna-q');
const region = $<HTMLSelectElement>('sauna-region');
const status = $('sauna-status');
const more = $<HTMLButtonElement>('sauna-more');
const none = $('sauna-none');
const locate = $<HTMLButtonElement>('sauna-locate');
const chips = [...document.querySelectorAll<HTMLButtonElement>('.sauna-chips button')];

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

type Point = { lat: number; lng: number };
type Origin = Point & { label: string; typed: boolean };

const map = L.map('sauna-map', { preferCanvas: true }).setView([54.6, -3.6], 5);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
	maxZoom: 18,
	attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);
let you: L.CircleMarker | undefined;

const items = [...list.children].map((el) => {
	const card = el as HTMLLIElement;
	const d = card.dataset;
	const name = d.name!;
	const place = d.place!;
	const point: Point | null = d.lat ? { lat: Number(d.lat), lng: Number(d.lng) } : null;
	let marker: L.CircleMarker | undefined;
	if (point) {
		const popup = document.createElement('div');
		const title = document.createElement('b');
		title.textContent = name;
		const where = document.createElement('div');
		where.textContent = place;
		const links = card.querySelector('.acts')!.cloneNode(true) as HTMLElement;
		links.querySelector('button')?.remove();
		popup.append(title, where, links);
		marker = L.circleMarker([point.lat, point.lng], {
			radius: 8,
			color: '#fff',
			weight: 2,
			fillColor: card.style.getPropertyValue('--sw'),
			fillOpacity: 1,
		}).bindPopup(popup);
	}
	return {
		card,
		name,
		point,
		marker,
		setting: d.setting!,
		region: d.region!,
		miles: Infinity,
		text: plain(`${name} ${place} ${d.region}`),
		plainName: plain(name),
		plainPlace: plain(place),
	};
});

let setting = '';
let query = '';
let origin: Origin | null = null;
let shown = PAGE;
let matches = items;

function milesBetween(a: Point, b: Point) {
	const rad = Math.PI / 180;
	const dLat = (b.lat - a.lat) * rad;
	const dLng = (b.lng - a.lng) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
	return 7918 * Math.asin(Math.sqrt(h));
}

function draw() {
	matches.forEach((item, i) => (item.card.hidden = i >= shown));
	more.hidden = matches.length <= shown;
	more.textContent = `Show more (${matches.length - shown} left)`;
}

function fit() {
	const pinned = matches.filter((m) => m.point);
	if (origin) {
		const near = pinned.slice(0, 6).map((m) => [m.point!.lat, m.point!.lng] as [number, number]);
		map.fitBounds(L.latLngBounds([[origin.lat, origin.lng], ...near]), { padding: [30, 30], maxZoom: 12 });
	} else if ((query || setting || region.value) && pinned.length) {
		map.fitBounds(L.latLngBounds(pinned.map((m) => [m.point!.lat, m.point!.lng] as [number, number])), {
			padding: [30, 30],
			maxZoom: 11,
		});
	} else {
		map.setView([54.6, -3.6], 5);
	}
}

function update() {
	const words = plain(query).split(/\s+/).filter(Boolean);
	for (const item of items) item.miles = origin && item.point ? milesBetween(origin, item.point) : Infinity;
	const ordered = origin ? [...items].sort((a, b) => a.miles - b.miles) : items;
	const inFilters = ordered.filter((m) => (!setting || m.setting === setting) && (!region.value || m.region === region.value));
	// The exact phrase wins; otherwise every word has to appear somewhere.
	const phrase = words.join(' ');
	const exact = inFilters.filter((m) => m.text.includes(phrase));
	matches = exact.length ? exact : inFilters.filter((m) => words.every((w) => m.text.includes(w)));

	const fragment = document.createDocumentFragment();
	for (const item of ordered) {
		item.card.hidden = true;
		const miles = item.card.querySelector<HTMLElement>('.miles')!;
		miles.hidden = item.miles === Infinity;
		const n = Math.round(item.miles);
		miles.textContent = item.miles === Infinity ? '' : item.miles < 1 ? 'under 1 mile' : `about ${n} ${n === 1 ? 'mile' : 'miles'}`;
		fragment.append(item.card);
	}
	list.append(fragment);

	layer.clearLayers();
	for (const item of matches) item.marker?.addTo(layer);
	you?.remove();
	if (origin) {
		you = L.circleMarker([origin.lat, origin.lng], { radius: 9, color: '#fff', weight: 4, fillColor: '#7768ae', fillOpacity: 1 })
			.bindTooltip(origin.label)
			.addTo(map);
	}

	const count = `${matches.length} ${matches.length === 1 ? 'sauna' : 'saunas'}`;
	status.textContent = origin ? `${count}, nearest to ${origin.label} first` : `${count}, A to Z`;
	none.hidden = matches.length > 0;
	shown = PAGE;
	draw();
	fit();
}

const FULL_POSTCODE = /^[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}$/i;
const OUTCODE = /^[a-z]{1,2}\d[a-z\d]?$/i;
const looksLikePostcode = (s: string) => /^[a-z]{1,2}\d/i.test(s);

async function api(path: string) {
	const res = await fetch(`https://api.postcodes.io${path}`);
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(String(res.status));
	return (await res.json()).result;
}

async function geocode(q: string): Promise<Origin | null> {
	if (FULL_POSTCODE.test(q) || OUTCODE.test(q)) {
		const kind = FULL_POSTCODE.test(q) ? 'postcodes' : 'outcodes';
		const r = await api(`/${kind}/${encodeURIComponent(q.replace(/\s+/g, ''))}`);
		return r?.latitude ? { lat: r.latitude, lng: r.longitude, label: q.toUpperCase(), typed: true } : null;
	}
	const found: any[] = (await api(`/places?limit=20&q=${encodeURIComponent(q)}`)) ?? [];
	// Several places share a name: take an exact match, biggest kind first.
	const rank = (p: any) =>
		(plain(p.name_1) === plain(q) ? 0 : 10) + (p.local_type === 'City' ? 0 : p.local_type === 'Town' ? 1 : 2);
	const best = found.sort((a, b) => rank(a) - rank(b))[0];
	if (!best) return null;
	const area = best.county_unitary || best.region || best.country;
	return { lat: best.latitude, lng: best.longitude, label: area && area !== best.name_1 ? `${best.name_1}, ${area}` : best.name_1, typed: true };
}

let search = 0;

$<HTMLFormElement>('sauna-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const q = input.value.trim();
	const ticket = ++search;
	input.blur();
	if (!q) {
		query = '';
		origin = null;
		return update();
	}
	// A sauna's name is looked up in the list; anything else is treated as somewhere to search near.
	const p = plain(q);
	const isName = items.some((m) => m.plainName.includes(p)) && !items.some((m) => m.plainPlace.includes(p));
	if (isName) {
		query = q;
		origin = null;
		return update();
	}
	status.textContent = 'Searching…';
	try {
		const place = await geocode(q);
		if (ticket !== search) return;
		if (place) {
			origin = place;
			query = '';
			return update();
		}
		query = q;
		origin = null;
		update();
		if (!matches.length) status.textContent = `Could not find “${q}”. Check the spelling or try a postcode.`;
	} catch {
		if (ticket !== search) return;
		query = looksLikePostcode(q) ? '' : q;
		origin = null;
		update();
		status.textContent = 'Place search is not responding. Try again in a moment.';
	}
});

input.addEventListener('input', () => {
	search++;
	const q = input.value.trim();
	if (origin?.typed) origin = null;
	query = looksLikePostcode(q) ? '' : q;
	update();
	if (looksLikePostcode(q)) status.textContent = 'Press Search to find saunas near that postcode.';
});

region.addEventListener('change', () => {
	// Picking a region clears a place searched elsewhere, so the map moves to the region.
	if (origin?.typed) {
		origin = null;
		input.value = '';
	}
	update();
});

for (const chip of chips) {
	chip.addEventListener('click', () => {
		setting = chip.dataset.setting!;
		for (const c of chips) c.setAttribute('aria-pressed', String(c === chip));
		update();
	});
}

locate.addEventListener('click', () => {
	if (!('geolocation' in navigator)) return void (status.textContent = 'This browser cannot share your location.');
	locate.disabled = true;
	status.textContent = 'Finding you…';
	navigator.geolocation.getCurrentPosition(
		({ coords }) => {
			locate.disabled = false;
			search++;
			origin = { lat: coords.latitude, lng: coords.longitude, label: 'you', typed: false };
			query = '';
			input.value = '';
			region.value = '';
			update();
		},
		() => {
			locate.disabled = false;
			status.textContent = 'Could not get your location. Type a town or postcode instead.';
		},
		{ timeout: 10000, maximumAge: 300000 },
	);
});

list.addEventListener('click', (e) => {
	const button = (e.target as HTMLElement).closest('[data-show]');
	const item = button && items.find((m) => m.card.contains(button));
	if (!item?.marker) return;
	map.setView(item.marker.getLatLng(), 12, { animate: false });
	item.marker.openPopup();
	$('sauna-map').scrollIntoView({ block: 'center' });
});

more.addEventListener('click', () => {
	shown += PAGE;
	draw();
});

update();
