// /sauna: a map app. The saunas are rendered on the server as a list in a sheet (a side panel on wide
// screens); this reads them from the page and drives the map, the search box and the filters.
import L from './leaflet-global';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';

type Point = { lat: number; lng: number };
type Origin = Point & { label: string; sub?: string; you?: boolean };
type Size = 'peek' | 'half' | 'full';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const app = $('sauna-app');
const panel = $('sauna-panel');
const ui = $('sauna-ui');
const sheet = $('sauna-sheet');
const sheetTop = $('sheet-top');
const body = $('sheet-body');
const list = $<HTMLUListElement>('sauna-list');
const input = $<HTMLInputElement>('s-q');
const clearText = $<HTMLButtonElement>('s-clear');
const options = $('s-options');
const region = $<HTMLSelectElement>('sauna-region');
const locate = $<HTMLButtonElement>('sauna-locate');
const nearChip = $('sauna-near');
const msg = $('sauna-msg');
const filtersBox = $('s-filters');
const filtersBtn = $<HTMLButtonElement>('s-filter-btn');
const kinds = [...document.querySelectorAll<HTMLButtonElement>('#sauna-kinds button[data-setting]')];
const toggles = [...document.querySelectorAll<HTMLButtonElement>('#s-toggles button')];
const wide = matchMedia('(min-width: 60rem)');
const UK = L.latLngBounds([50, -6.2], [58.6, 1.8]);

const map = L.map('map', { zoomControl: false, minZoom: 4, zoomSnap: 0.5 });
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
	maxZoom: 19,
	attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// Pins close together fold into a numbered circle. The open sauna leaves the cluster and gets its own layer.
const clusters = L.markerClusterGroup({
	showCoverageOnHover: false,
	zoomToBoundsOnClick: false,
	maxClusterRadius: 42,
	disableClusteringAtZoom: 14,
	animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
	iconCreateFunction: (c) => L.divIcon({ className: 's-cluster', html: `<b>${c.getChildCount()}</b>`, iconSize: [40, 40] }),
}).addTo(map);
const focus = L.layerGroup().addTo(map);
let you: L.Marker | undefined;

// ---------- Saved saunas (kept on this device) ----------
const SAVED_KEY = 'sauna.saved';
const saved = new Set<string>();
try {
	const stored = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
	if (Array.isArray(stored)) for (const slug of stored) if (typeof slug === 'string') saved.add(slug);
} catch {
	/* private mode or blocked storage: saving just lasts until the page closes */
}
const persist = () => {
	try {
		localStorage.setItem(SAVED_KEY, JSON.stringify([...saved]));
	} catch {
		/* ignore */
	}
};

const items = [...list.children].map((el) => {
	const card = el as HTMLLIElement;
	const d = card.dataset;
	const name = d.name!;
	const place = d.place!;
	return {
		card,
		name,
		place,
		slug: d.slug!,
		colour: card.style.getPropertyValue('--sw'),
		setting: d.setting!,
		region: d.region!,
		tags: (d.tags ?? '').split(' ').filter(Boolean),
		point: d.lat ? ({ lat: Number(d.lat), lng: Number(d.lng) } as Point) : null,
		marker: undefined as L.Marker | undefined,
		miles: Infinity,
		text: plain(`${name} ${place} ${d.region}`),
		plainName: plain(name),
		plainPlace: plain(place),
		save: card.querySelector<HTMLButtonElement>('.s-save')!,
	};
});
type Item = (typeof items)[number];

const pin = (item: Item, on: boolean) =>
	L.divIcon({
		className: `s-pin${on ? ' on' : ''}`,
		html: `<b style="background:${item.colour}"></b>${on ? `<span>${esc(item.name)}</span>` : ''}`,
		iconSize: on ? [32, 32] : [26, 26],
		iconAnchor: on ? [16, 16] : [13, 13],
	});
for (const item of items) {
	if (!item.point) continue;
	item.marker = L.marker(item.point, { icon: pin(item, false), title: item.name, alt: item.name, riseOnHover: true });
	item.marker.on('click', () => select(item));
}

let setting = '';
let query = '';
let origin: Origin | null = null;
let matches = items;
let selected: Item | null = null;
let size: Size = 'peek';
const features = new Set<string>();

// ---------- The sheet ----------
function heights() {
	const room = app.clientHeight - (ui.offsetTop + ui.offsetHeight) - 8;
	return { peek: Math.min(200, room), half: Math.min(Math.round(app.clientHeight * 0.52), room), full: room };
}
function sheetHeight() {
	if (wide.matches) return 0;
	const h = heights();
	// An open sauna is as tall as it needs to be, up to half the screen; the rest scrolls.
	return selected ? Math.min(sheetTop.offsetHeight + selected.card.offsetHeight + 16, h.half) : h[size];
}
function layout() {
	const px = sheetHeight();
	sheet.style.height = wide.matches ? '' : `${px}px`;
	app.style.setProperty('--sheet-h', `${Math.min(px, heights().half)}px`);
}
// The part of the map not covered by the search controls and the list.
function padding() {
	return wide.matches
		? { topLeft: L.point(panel.offsetLeft + panel.offsetWidth + 40, 40), bottomRight: L.point(40, 40) }
		: { topLeft: L.point(24, ui.offsetTop + ui.offsetHeight + 16), bottomRight: L.point(24, Math.min(sheetHeight(), heights().half) + 16) };
}

let drag: { y: number; h: number; moved: boolean } | null = null;
const nextSize: Record<Size, Size> = { peek: 'half', half: 'full', full: 'peek' };
function grow() {
	if (selected) return;
	size = nextSize[size];
	layout();
}
sheetTop.addEventListener('pointerdown', (e) => {
	if (wide.matches || (e.target as Element).closest('.sheet-back')) return;
	drag = { y: e.clientY, h: sheet.offsetHeight, moved: false };
	sheetTop.setPointerCapture(e.pointerId);
});
sheetTop.addEventListener('pointermove', (e) => {
	if (!drag) return;
	const dy = drag.y - e.clientY;
	if (Math.abs(dy) > 6) drag.moved = true;
	if (!drag.moved) return;
	sheet.classList.add('dragging');
	sheet.style.height = `${Math.max(90, Math.min(drag.h + dy, heights().full))}px`;
});
function endDrag() {
	if (!drag) return;
	const { h, moved } = drag;
	drag = null;
	sheet.classList.remove('dragging');
	if (!moved) return grow();
	const now = sheet.offsetHeight;
	if (selected) {
		if (now < h - 60) close(); // swiped an open sauna away
		return layout();
	}
	const all = heights();
	size = (['peek', 'half', 'full'] as Size[]).sort((a, b) => Math.abs(all[a] - now) - Math.abs(all[b] - now))[0];
	layout();
}
sheetTop.addEventListener('pointerup', endDrag);
sheetTop.addEventListener('pointercancel', endDrag);
// Keyboard users get a click with no pointer behind it.
$('sheet-grab').addEventListener('click', (e) => e.detail === 0 && grow());

// ---------- Filtering ----------
function milesBetween(a: Point, b: Point) {
	const rad = Math.PI / 180;
	const dLat = (b.lat - a.lat) * rad;
	const dLng = (b.lng - a.lng) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
	return 7918 * Math.asin(Math.sqrt(h));
}
const milesText = (m: number) => (m < 1 ? '<1 mile' : `${Math.round(m)} ${Math.round(m) === 1 ? 'mile' : 'miles'}`);

const filtersOn = () => (region.value ? 1 : 0) + features.size;
const narrowed = () => !!(query || setting || filtersOn());

function fit() {
	const { topLeft, bottomRight } = padding();
	const pinned = matches.filter((m) => m.point);
	let bounds = UK;
	let maxZoom = 11;
	if (origin) {
		bounds = L.latLngBounds([origin, ...pinned.slice(0, 5).map((m) => m.point!)]);
		maxZoom = 12;
	} else if (narrowed() && pinned.length) {
		bounds = L.latLngBounds(pinned.map((m) => m.point!));
	}
	map.fitBounds(bounds, { paddingTopLeft: topLeft, paddingBottomRight: bottomRight, maxZoom, animate: false });
}

function paintControls() {
	const n = filtersOn();
	const badge = $('s-filter-n');
	badge.hidden = !n;
	badge.textContent = String(n);
	for (const b of toggles) b.setAttribute('aria-pressed', String(features.has(b.dataset.feature!)));
	const count = $('s-saved-n');
	count.hidden = !saved.size;
	count.textContent = String(saved.size);
	for (const item of items) {
		const on = saved.has(item.slug);
		item.save.setAttribute('aria-pressed', String(on));
		item.save.setAttribute('aria-label', `${on ? 'Remove' : 'Save'} ${item.name}`);
	}
}

function update() {
	if (selected) {
		deselect();
		history.replaceState(null, '', location.pathname);
	}
	for (const item of items) item.miles = origin && item.point ? milesBetween(origin, item.point) : Infinity;
	const ordered = origin ? [...items].sort((a, b) => (a.miles === b.miles ? 0 : a.miles - b.miles)) : items;
	const inFilters = ordered.filter(
		(m) =>
			(!setting || m.setting === setting) &&
			(!region.value || m.region === region.value) &&
			[...features].every((f) => (f === 'saved' ? saved.has(m.slug) : m.tags.includes(f))),
	);
	// The exact phrase wins; otherwise every word has to appear somewhere.
	const words = plain(query).split(/\s+/).filter(Boolean);
	const exact = inFilters.filter((m) => m.text.includes(words.join(' ')));
	matches = exact.length ? exact : inFilters.filter((m) => words.every((w) => m.text.includes(w)));

	const fragment = document.createDocumentFragment();
	for (const item of ordered) {
		item.card.hidden = !matches.includes(item);
		const miles = item.card.querySelector<HTMLElement>('.miles')!;
		miles.hidden = item.miles === Infinity;
		miles.textContent = item.miles === Infinity ? '' : milesText(item.miles);
		fragment.append(item.card);
	}
	list.append(fragment);
	body.scrollTop = 0;

	clusters.clearLayers();
	clusters.addLayers(matches.flatMap((m) => (m.marker ? [m.marker] : [])));
	you?.remove();
	locate.classList.toggle('on', !!origin?.you);
	if (origin) {
		you = L.marker(origin, {
			icon: L.divIcon({ className: 'you-pin', html: `<b></b><span>${esc(origin.you ? 'You' : origin.label)}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
			interactive: false,
			keyboard: false,
		}).addTo(map);
	}

	$('sauna-count').textContent = `${matches.length} ${matches.length === 1 ? 'sauna' : 'saunas'}`;
	$('sauna-order').textContent = origin ? 'nearest first' : 'A to Z';
	$('sauna-none').hidden = matches.length > 0;
	nearChip.hidden = !(origin || query);
	$('sauna-near-text').textContent = origin ? `Near ${origin.you ? 'you' : origin.label}` : `Matching “${query}”`;
	paintControls();
	layout();
	fit();
}

function resetAll() {
	ticket++;
	setting = '';
	query = '';
	origin = null;
	input.value = '';
	clearText.hidden = true;
	region.value = '';
	features.clear();
	for (const b of kinds) b.setAttribute('aria-pressed', String(!b.dataset.setting));
	closeOptions();
	say('');
	update();
}

// ---------- One sauna ----------
function unpin(item: Item) {
	if (!item.marker) return;
	focus.removeLayer(item.marker);
	item.marker.setIcon(pin(item, false)).setZIndexOffset(0);
	if (matches.includes(item)) clusters.addLayer(item.marker);
}

// The three closest other saunas, so a trip can take in more than one.
function showNearby(item: Item) {
	const box = item.card.querySelector<HTMLElement>('.s-nearby')!;
	box.replaceChildren();
	box.hidden = true;
	if (!item.point) return;
	const near = items
		.filter((o) => o !== item && o.point)
		.map((o) => ({ o, miles: milesBetween(item.point!, o.point!) }))
		.sort((a, b) => a.miles - b.miles)
		.slice(0, 3);
	if (!near.length) return;
	box.innerHTML = `<h3>Nearby</h3>${near
		.map(({ o, miles }, i) => `<button type="button" data-i="${i}"><i class="s-dot" style="--sw:${o.colour}"></i><b>${esc(o.name)}</b><span>${milesText(miles)}</span></button>`)
		.join('')}`;
	box.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => select(near[Number(b.dataset.i)].o)));
	box.hidden = false;
}

function select(item: Item, record = true) {
	if (selected && selected !== item) unpin(selected);
	selected = item;
	closeOptions();
	input.blur();
	say('');
	filtersBox.hidden = true;
	filtersBtn.setAttribute('aria-expanded', 'false');
	for (const other of items) other.card.classList.toggle('sel', other === item);
	item.card.hidden = false;
	showNearby(item);
	sheet.classList.add('detail');
	body.scrollTop = 0;
	if (item.marker) {
		clusters.removeLayer(item.marker);
		item.marker.setIcon(pin(item, true)).setZIndexOffset(1000);
		focus.addLayer(item.marker);
	}
	layout();
	if (item.point) {
		// Put the pin in the middle of the map you can still see.
		const zoom = Math.max(map.getZoom(), 12);
		const { topLeft, bottomRight } = padding();
		const centre = map.project(item.point, zoom).subtract(topLeft.subtract(bottomRight).divideBy(2));
		map.setView(map.unproject(centre, zoom), zoom);
	}
	if (record) {
		// So the phone's back button closes the sauna, and its link can be shared.
		const url = `#${item.slug}`;
		if (history.state?.sauna) history.replaceState({ sauna: true }, '', url);
		else history.pushState({ sauna: true }, '', url);
	}
}

function deselect() {
	const was = selected;
	if (!was) return;
	selected = null;
	sheet.classList.remove('detail');
	was.card.classList.remove('sel');
	was.card.hidden = !matches.includes(was);
	unpin(was);
	layout();
}

function close() {
	if (history.state?.sauna) return history.back();
	deselect();
	history.replaceState(null, '', location.pathname);
}

async function share(item: Item) {
	const url = `${location.origin}${location.pathname}#${item.slug}`;
	const data = { title: item.name, text: `${item.name}, ${item.place}`, url };
	try {
		if (navigator.share) return await navigator.share(data);
		await navigator.clipboard.writeText(url);
		say('Link copied', 'ok');
	} catch (err) {
		if ((err as Error)?.name !== 'AbortError') say(`Copy this link: ${url}`);
	}
}

const fromHash = () => items.find((i) => i.slug === location.hash.slice(1));
addEventListener('popstate', () => {
	const item = fromHash();
	if (item) select(item, false);
	else deselect();
});
list.addEventListener('click', (e) => {
	const target = e.target as Element;
	const item = items.find((i) => i.card === target.closest('li'));
	if (!item) return;
	if (target.closest('.s-save')) {
		if (saved.has(item.slug)) saved.delete(item.slug);
		else saved.add(item.slug);
		persist();
		paintControls();
		// Unsaving while only saved places are showing drops it from the list.
		if (features.has('saved') && !saved.has(item.slug) && !selected) update();
		return;
	}
	if (target.closest('.act.share')) return void share(item);
	if (target.closest('a, .s-nearby')) return;
	if (item !== selected) select(item);
});
$('sheet-back').addEventListener('click', close);
map.on('click', () => selected && close());
clusters.on('clusterclick', (e: L.LeafletEvent & { layer?: L.MarkerCluster }) => {
	const { topLeft, bottomRight } = padding();
	map.fitBounds(e.layer!.getBounds(), { paddingTopLeft: topLeft, paddingBottomRight: bottomRight, maxZoom: 14 });
});

// ---------- Search ----------
const FULL_POSTCODE = /^[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}$/i;
const OUTCODE = /^[a-z]{1,2}\d[a-z\d]?$/i;

let sayTimer = 0;
function say(text: string, tone: 'warn' | 'ok' = 'warn') {
	clearTimeout(sayTimer);
	msg.textContent = text;
	msg.hidden = !text;
	msg.classList.toggle('ok', tone === 'ok');
	if (text && tone === 'ok') sayTimer = window.setTimeout(() => say(''), 2500);
}

async function api(path: string) {
	const res = await fetch(`https://api.postcodes.io${path}`);
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(String(res.status));
	return (await res.json()).result;
}

async function placesCalled(q: string): Promise<Origin[]> {
	const found: any[] = (await api(`/places?limit=20&q=${encodeURIComponent(q)}`)) ?? [];
	// Several places share a name: take an exact match, biggest kind first.
	const rank = (p: any) => (plain(p.name_1) === plain(q) ? 0 : 10) + (p.local_type === 'City' ? 0 : p.local_type === 'Town' ? 1 : 2);
	return found
		.sort((a, b) => rank(a) - rank(b))
		.map((p) => ({ lat: p.latitude, lng: p.longitude, label: p.name_1, sub: p.county_unitary || p.region || p.country }));
}

async function geocode(q: string): Promise<Origin | null> {
	if (FULL_POSTCODE.test(q) || OUTCODE.test(q)) {
		const kind = FULL_POSTCODE.test(q) ? 'postcodes' : 'outcodes';
		const r = await api(`/${kind}/${encodeURIComponent(q.replace(/\s+/g, ''))}`);
		return r?.latitude ? { lat: r.latitude, lng: r.longitude, label: q.toUpperCase() } : null;
	}
	return (await placesCalled(q))[0] ?? null;
}

let ticket = 0;
let timer = 0;
let choices: (() => void)[] = [];
let active = -1;

function closeOptions() {
	clearTimeout(timer);
	options.hidden = true;
	input.setAttribute('aria-expanded', 'false');
	input.removeAttribute('aria-activedescendant');
	active = -1;
}

function paintOptions(saunaHits: Item[], places: Origin[]) {
	options.replaceChildren();
	choices = [];
	active = -1;
	const head = (text: string) => {
		const li = document.createElement('li');
		li.className = 'head';
		li.setAttribute('role', 'presentation');
		li.textContent = text;
		options.append(li);
	};
	const add = (title: string, sub: string, pick: () => void) => {
		const li = document.createElement('li');
		li.id = `sauna-opt-${choices.length}`;
		li.setAttribute('role', 'option');
		li.setAttribute('aria-selected', 'false');
		li.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`;
		li.addEventListener('mousedown', (e) => (e.preventDefault(), pick()));
		options.append(li);
		choices.push(pick);
	};
	const addSaunas = () => {
		if (saunaHits.length) head('Saunas');
		for (const s of saunaHits) add(s.name, s.place, () => ((input.value = ''), (clearText.hidden = true), select(s)));
	};
	const addPlaces = () => {
		if (places.length) head('Places');
		for (const p of places) add(p.label, p.sub ?? '', () => goNear(p));
	};
	// A town typed in full goes above the saunas that happen to be in it.
	const townFirst = places[0] && plain(places[0].label) === plain(input.value.trim());
	if (townFirst) (addPlaces(), addSaunas());
	else (addSaunas(), addPlaces());
	options.hidden = !choices.length;
	input.setAttribute('aria-expanded', String(!!choices.length));
}

function suggest() {
	const text = input.value.trim();
	const mine = ++ticket;
	clearText.hidden = !input.value;
	say('');
	closeOptions();
	if (text.length < 2) return;
	const words = plain(text).split(/\s+/);
	const hits = items.filter((i) => words.every((w) => i.text.includes(w))).slice(0, 5);
	if (/^[a-z]{1,2}\d/i.test(text)) {
		const whole = FULL_POSTCODE.test(text) || OUTCODE.test(text);
		paintOptions(hits, []);
		if (whole) {
			options.replaceChildren();
			const li = document.createElement('li');
			li.setAttribute('role', 'option');
			li.innerHTML = `<b>${esc(text.toUpperCase())}</b><span>Saunas near this postcode</span>`;
			li.addEventListener('mousedown', (e) => (e.preventDefault(), submit()));
			options.append(li);
			options.hidden = false;
		}
		return;
	}
	paintOptions(hits, []);
	timer = window.setTimeout(async () => {
		try {
			const places = (await placesCalled(text)).slice(0, 4);
			if (mine === ticket) paintOptions(hits, places);
		} catch {
			/* the saunas are still listed; pressing Search reports the problem */
		}
	}, 300);
}

function goNear(place: Origin) {
	ticket++;
	closeOptions();
	input.value = '';
	clearText.hidden = true;
	input.blur();
	origin = place;
	query = '';
	region.value = '';
	if (size === 'peek') size = 'half';
	update();
}

function filterBy(text: string) {
	query = text;
	origin = null;
	if (size === 'peek') size = 'half';
	update();
}

async function submit() {
	const text = input.value.trim();
	const mine = ++ticket;
	closeOptions();
	input.blur();
	say('');
	if (!text) return filterBy('');
	// A sauna's name is looked up in the list; anything else is treated as somewhere to search near.
	const p = plain(text);
	const named = items.filter((m) => m.plainName.includes(p));
	if (named.length && !items.some((m) => m.plainPlace.includes(p))) {
		if (named.length > 1) return filterBy(text);
		input.value = '';
		clearText.hidden = true;
		return select(named[0]);
	}
	try {
		const place = await geocode(text);
		if (mine !== ticket) return;
		if (place) return goNear(place);
		filterBy(text);
		if (!matches.length) say(`Could not find “${text}”. Try a town or postcode.`);
	} catch {
		if (mine === ticket) say('Place search is not responding. Try again in a moment.');
	}
}

input.addEventListener('input', suggest);
input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && (options.hidden = true), 150));
input.addEventListener('focus', () => {
	if (choices.length && input.value.trim().length > 1) options.hidden = false;
});
input.addEventListener('keydown', (e) => {
	const rows = [...options.querySelectorAll<HTMLElement>('[role="option"]')];
	if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
		e.preventDefault();
		options.hidden = false;
		active = (active + (e.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + rows.length) % rows.length;
		rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === active)));
		input.setAttribute('aria-activedescendant', rows[active].id);
	} else if (e.key === 'Enter') {
		e.preventDefault();
		if (active >= 0 && !options.hidden && choices[active]) choices[active]();
		else submit();
	} else if (e.key === 'Escape') {
		closeOptions();
	}
});
clearText.addEventListener('click', () => {
	ticket++;
	input.value = '';
	clearText.hidden = true;
	closeOptions();
	say('');
	input.focus();
});

// ---------- Controls ----------
filtersBtn.addEventListener('click', () => {
	const open = filtersBox.hidden;
	filtersBox.hidden = !open;
	filtersBtn.setAttribute('aria-expanded', String(open));
});
$('s-done').addEventListener('click', () => {
	filtersBox.hidden = true;
	filtersBtn.setAttribute('aria-expanded', 'false');
	filtersBtn.focus();
});
$('s-reset').addEventListener('click', resetAll);
$('sauna-none-reset').addEventListener('click', resetAll);

region.addEventListener('change', () => {
	// Picking a region clears a searched place, so the map moves to the region.
	origin = null;
	query = '';
	input.value = '';
	clearText.hidden = true;
	update();
});

for (const button of toggles) {
	button.addEventListener('click', () => {
		const key = button.dataset.feature!;
		if (features.has(key)) features.delete(key);
		else features.add(key);
		update();
	});
}

for (const button of kinds) {
	button.addEventListener('click', () => {
		setting = button.dataset.setting!;
		for (const b of kinds) b.setAttribute('aria-pressed', String(b === button));
		update();
	});
}

$('sauna-near-clear').addEventListener('click', () => {
	ticket++;
	origin = null;
	query = '';
	input.value = '';
	clearText.hidden = true;
	update();
});

locate.addEventListener('click', () => {
	if (!('geolocation' in navigator)) return say('This browser cannot share your location.');
	const done = () => ((locate.disabled = false), locate.removeAttribute('aria-busy'));
	locate.disabled = true;
	locate.setAttribute('aria-busy', 'true');
	say('');
	navigator.geolocation.getCurrentPosition(
		({ coords }) => {
			done();
			goNear({ lat: coords.latitude, lng: coords.longitude, label: 'you', you: true });
		},
		() => {
			done();
			say('Could not get your location. Type a town or postcode instead.');
		},
		{ timeout: 10000, maximumAge: 300000 },
	);
});

addEventListener('resize', layout);
wide.addEventListener('change', () => {
	layout();
	fit();
});
new ResizeObserver(layout).observe(ui);

const start = fromHash();
history.replaceState(null, '', location.pathname + location.hash);
update();
if (start) {
	history.replaceState(null, '', `#${start.slug}`);
	select(start, false);
}
