// The live board: departures or arrivals for any station, with every train's full calling pattern.
import { $, ago, copyText, delayOf, esc, hms, loadStations, mins, nowMins, POPULAR, stationByCrs, stationList, stationName } from './util';
import { activeShop, get, rememberStation, trackSnap, type Call, type Svc } from './store';
import { attachPicker, pickShop, resolveStation, toast } from './ui';

interface Q {
	crs: string;
	type: 'dep' | 'arr';
	to: string;
	offset: number;
}
let q: Q = { crs: '', type: 'dep', to: '', offset: 0 };
let data: any = null;
let fetchedAt = 0;
let refresh = 0;
let clockTick = 0;
let open = new Set<string>();
let seq = 0;
let root: HTMLElement | null = null;

const OFFSETS: [number, string][] = [
	[-60, '1 hour ago'],
	[-30, '30 min ago'],
	[0, 'Now'],
	[30, 'In 30 min'],
	[60, 'In 1 hour'],
	[90, 'In 90 min'],
	[120, 'In 2 hours'],
];

const keyOf = (s: Svc) => s.id || `${s.t}-${s.to}`;

/** On time / late / cancelled, in words, with the minutes late worked out. */
export function statusOf(s: { t: string; e: string; cancelled: boolean }) {
	const e = s.e || '';
	if (s.cancelled || /cancel/i.test(e)) return { text: 'Cancelled', cls: 'bad', d: null as number | null };
	if (!e || /on time/i.test(e)) return { text: 'On time', cls: 'ok', d: 0 };
	if (/delayed/i.test(e)) return { text: 'Delayed', cls: 'bad', d: null };
	if (/no report/i.test(e)) return { text: 'No report', cls: 'dim', d: null };
	const d = delayOf(s.t, e);
	if (d == null) return { text: e, cls: 'late', d: null };
	if (d <= 0) return { text: `Exp ${e}`, cls: 'ok', d };
	return { text: `Exp ${e} · +${d}`, cls: d >= 5 ? 'bad' : 'late', d };
}

const realCell = (c: Call) => {
	const act = /^\d/.test(c.at);
	const real = act ? c.at : c.et;
	if (/^\d/.test(real)) return { text: real, cls: act ? 'act' : 'exp', d: delayOf(c.st, real) };
	if (/on time/i.test(real)) return { text: c.st || '', cls: 'exp', d: 0 };
	return { text: real, cls: 'dim', d: null as number | null };
};
const dly = (d: number | null) => (d == null ? '' : d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '0');
const dlyCls = (d: number | null) => (d == null ? '' : d >= 5 ? 'bad' : d > 0 ? 'late' : 'ok');

function callRows(cs: Call[], cls: string) {
	let last = 0;
	return cs
		.map((c) => {
			const r = realCell(c);
			const portion = c.g !== last ? ((last = c.g), '<tr class="rl-portion"><td colspan="4">Another portion of the train</td></tr>') : '';
			return `${portion}<tr class="${cls}${c.x ? ' x' : ''}"><td>${esc(c.name)}${c.x ? ' <em>cancelled</em>' : ''}</td><td>${esc(c.st)}</td><td class="${r.cls}">${esc(r.text)}</td><td class="${dlyCls(r.d)}">${dly(r.d)}</td></tr>`;
		})
		.join('');
}

/** Time the train reaches the "calling at" station, from its calling points. */
function reachLine(s: Svc) {
	if (!q.to) return '';
	const arr = q.type === 'arr';
	const c = (arr ? s.prev : s.next).find((p) => p.crs === q.to);
	if (!c) return '';
	const r = realCell(c);
	const when = /^\d/.test(c.st) ? c.st : '';
	const word = arr ? 'left' : 'arrives';
	const mins0 = mins(s.t);
	const mins1 = mins(r.text) ?? mins(when);
	let span = '';
	if (!arr && mins0 != null && mins1 != null) {
		let m = mins1 - mins0;
		if (m < 0) m += 1440;
		span = ` · ${m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`}`;
	}
	return `<span class="rl-reach">${word} ${esc(stationName(q.to))} ${esc(when)}${r.text && r.text !== when ? ` (${esc(r.text)})` : ''}${span}</span>`;
}

function textOf(s: Svc) {
	const st = statusOf(s);
	const here = data?.name || stationName(q.crs);
	const lines = [
		`${s.t} ${data?.type === 'arr' ? `from ${s.from}` : `to ${s.to}`} (${s.operator})${s.length ? `, ${s.length} coaches` : ''}`,
		`Seen on the ${data?.type === 'arr' ? 'arrivals' : 'departures'} board at ${here}, ${hms(fetchedAt)} UK time`,
		`Platform ${s.platform || 'not shown'}, status: ${st.text}${s.reason ? ` (${s.reason})` : ''}`,
		'Calling pattern:',
		...s.prev.map((c) => `  ${c.name} ${c.st}${c.at ? ` act ${c.at}` : c.et ? ` ${c.et}` : ''}`),
		`  ${here} ${s.t}${s.e ? ` ${s.e}` : ''}`,
		...s.next.map((c) => `  ${c.name} ${c.st}${c.et ? ` ${c.et}` : ''}`),
	];
	return lines.join('\n');
}

function draw() {
	const board = $('#lv-board', root!);
	if (!data) return;
	board.hidden = false;
	const arr = data.type === 'arr';
	$('#lv-name', root!).textContent = `${data.name || stationName(q.crs)} ${arr ? 'arrivals' : 'departures'}`;
	$('#lv-sub', root!).textContent = data.filter?.crs ? `${arr ? 'Arriving from' : 'Calling at'} ${data.filter.name || stationName(data.filter.crs)}` : '';
	$('#lv-notes', root!).innerHTML = (data.notes ?? []).slice(0, 2).map((n: string) => `<p class="rl-note">${esc(n)}</p>`).join('');
	const list = $('#lv-list', root!);
	const trains: Svc[] = data.trains ?? [];
	if (!trains.length) {
		list.innerHTML = `<li class="rl-none">${data.busOnly ? 'Only replacement buses are running from here right now.' : 'No trains in this time window.'}</li>`;
		return;
	}
	list.innerHTML = trains
		.map((s, i) => {
			const st = statusOf(s);
			const key = keyOf(s);
			const isOpen = open.has(key);
			const where = esc(arr ? s.from : s.to);
			const here = esc(data.name || stationName(q.crs));
			return `<li class="rl-svc${s.cancelled ? ' cancelled' : ''}">
				<button type="button" class="rl-train" data-key="${esc(key)}" aria-expanded="${isOpen}">
					<span class="rl-time">${esc(s.t)}</span>
					<span class="rl-who"><b>${arr ? 'From ' : ''}${where}</b><small>${esc(s.operator)}${s.length ? ` · ${s.length} coaches` : ''}</small>${reachLine(s)}</span>
					<span class="rl-plat">${s.platform ? `Plat <b>${esc(s.platform)}</b>` : '<i>Plat –</i>'}</span>
					<span class="rl-st ${st.cls}">${esc(st.text)}</span>
				</button>
				<div class="rl-more"${isOpen ? '' : ' hidden'}>
					${s.reason ? `<p class="rl-reason">${esc(s.reason)}</p>` : ''}
					<p class="rl-meta">${esc(s.operator)}${s.length ? ` · ${s.length} coaches` : ''} · ${esc(s.from)} to ${esc(s.to)}</p>
					<table class="rl-calls"><thead><tr><th>Location</th><th>Plan</th><th>Real</th><th>Dly</th></tr></thead><tbody>
						${callRows(s.prev, 'prev')}
						<tr class="here"><td>${here}</td><td>${esc(s.t)}</td><td class="${/^\d/.test(s.e) ? 'exp' : 'dim'}">${esc(/^\d/.test(s.e) ? s.e : /on time/i.test(s.e) ? s.t : s.e)}</td><td class="${dlyCls(st.d)}">${dly(st.d)}</td></tr>
						${callRows(s.next, 'next')}
					</tbody></table>
					<div class="rl-btns">
						<button type="button" class="rl-btn primary" data-act="snap" data-i="${i}">Save snapshot to shop</button>
						<button type="button" class="rl-btn" data-act="copy" data-i="${i}">Copy details</button>
					</div>
				</div>
			</li>`;
		})
		.join('');
}

function tick() {
	if (!root || !fetchedAt) return;
	const el = $('#lv-status', root);
	if (el) el.textContent = `Updated ${ago(fetchedAt)}${navigator.onLine ? '' : ' · offline'}`;
}

async function load(manual = false) {
	if (!q.crs) return;
	const mine = ++seq;
	const u = new URLSearchParams({ crs: q.crs, type: q.type, offset: String(q.offset) });
	if (q.to) u.set(q.type === 'arr' ? 'from' : 'to', q.to);
	try {
		const res = await fetch(`/api/real/board?${u}`);
		const body: any = await res.json().catch(() => ({}));
		if (mine !== seq) return;
		if (!res.ok) throw new Error(body.error || 'Could not load train times.');
		data = body;
		fetchedAt = Date.now();
		msg('');
		draw();
		tick();
		if (manual) toast('Updated');
	} catch (e: any) {
		if (mine !== seq) return;
		msg(navigator.onLine ? e?.message || 'Could not load train times.' : 'You are offline. Your shops still work; live times come back with a signal.');
	}
}

const msg = (t: string) => root && ($('#lv-msg', root).textContent = t);

function hashFor() {
	const p = new URLSearchParams({ c: q.crs });
	if (q.to) p.set('to', q.to);
	if (q.type === 'arr') p.set('t', 'arr');
	if (q.offset) p.set('o', String(q.offset));
	return `#/live?${p}`;
}

function go() {
	if (!q.crs) return msg('Choose a station first.');
	rememberStation(q.crs);
	open = new Set();
	data = null;
	fetchedAt = 0;
	history.replaceState(null, '', hashFor());
	$('#lv-board', root!).hidden = false;
	$('#lv-name', root!).textContent = stationName(q.crs);
	$('#lv-sub', root!).textContent = '';
	$('#lv-status', root!).textContent = 'Loading…';
	$('#lv-list', root!).innerHTML = '';
	$('#lv-notes', root!).innerHTML = '';
	chips();
	clearInterval(refresh);
	load();
	refresh = window.setInterval(() => !document.hidden && load(), 30000);
}

function chips() {
	const box = $('#lv-chips', root!);
	const shop = activeShop();
	const groups: [string, string[]][] = [];
	if (shop?.stations.length) groups.push([`In “${shop.title}”`, shop.stations]);
	const rec = get().recent.filter((c) => !shop?.stations.includes(c));
	groups.push([rec.length ? 'Recent' : 'Popular', rec.length ? rec : POPULAR.slice(0, 8)]);
	box.innerHTML = groups
		.map(([label, list]) => `<p class="rl-chips-label">${esc(label)}</p>${list.map((c) => `<button type="button" data-crs="${c}">${esc(stationName(c))}</button>`).join('')}`)
		.join('');
}

export async function mountLive(el: HTMLElement, p: URLSearchParams) {
	root = el;
	const prevCrs = q.crs;
	if (p.get('c')) q = { crs: p.get('c')!.toUpperCase(), type: p.get('t') === 'arr' ? 'arr' : 'dep', to: (p.get('to') || '').toUpperCase(), offset: Number(p.get('o')) || 0 };
	el.innerHTML = `<section class="rl-live">
		<form class="rl-form" id="lv-form" autocomplete="off">
			<label class="rl-f"><span>Station</span><div class="rl-pickwrap"><input id="lv-q" type="text" enterkeyhint="go" autocapitalize="off" placeholder="Station name or code, like Brighton or BTN" /></div></label>
			<div class="rl-two">
				<label class="rl-f"><span id="lv-to-label">Calling at (optional)</span><div class="rl-pickwrap"><input id="lv-to" type="text" enterkeyhint="go" autocapitalize="off" placeholder="Where the train goes on to" /></div></label>
				<label class="rl-f"><span>When</span><select id="lv-off">${OFFSETS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
			</div>
			<div class="rl-seg" id="lv-type" role="group" aria-label="Board type"><button type="button" data-v="dep">Departures</button><button type="button" data-v="arr">Arrivals</button></div>
			<div class="rl-btns">
				<button type="submit" class="rl-btn primary">Show trains</button>
				<button type="button" class="rl-btn" id="lv-swap" title="Swap the two stations for the return trip">⇄ Swap</button>
				<button type="button" class="rl-btn" id="lv-near">Stations near me</button>
			</div>
		</form>
		<div class="rl-chips" id="lv-chips" aria-label="Stations"></div>
		<section id="lv-board" aria-live="polite" hidden>
			<div class="rl-board-head">
				<div><h2 id="lv-name"></h2><p id="lv-sub" class="rl-sub"></p></div>
				<div class="rl-refresh"><p id="lv-status" role="status"></p><button type="button" class="rl-btn small" id="lv-now">Refresh</button></div>
			</div>
			<div id="lv-notes"></div>
			<ol id="lv-list" class="rl-list"></ol>
		</section>
		<p class="rl-msg" id="lv-msg" role="status"></p>
		<p class="rl-fine">Times: National Rail Enquiries (Darwin) via the Rail Data Marketplace, refreshed every 30 seconds. The feed is for guidance: it is the same data station screens use, not a timekeeper. Log your own times as the evidence.</p>
	</section>`;

	const qi = $<HTMLInputElement>('#lv-q', el);
	const ti = $<HTMLInputElement>('#lv-to', el);
	const off = $<HTMLSelectElement>('#lv-off', el);
	const type = $('#lv-type', el);

	const sync = () => {
		qi.value = q.crs ? stationName(q.crs) : '';
		ti.value = q.to ? stationName(q.to) : '';
		off.value = String(q.offset);
		type.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === q.type)));
		$('#lv-to-label', el).textContent = q.type === 'arr' ? 'Arriving from (optional)' : 'Calling at (optional)';
	};
	await loadStations();
	sync();
	chips();

	attachPicker(qi, (s) => ((q.crs = s[0]), go()));
	attachPicker(ti, (s) => ((q.to = s[0]), q.crs && go()));
	ti.addEventListener('input', () => {
		if (!ti.value.trim() && q.to) {
			q.to = '';
			q.crs && go();
		}
	});
	off.addEventListener('change', () => ((q.offset = Number(off.value)), q.crs && go()));
	type.addEventListener('click', (e) => {
		const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
		if (!b) return;
		q.type = b.dataset.v as 'dep' | 'arr';
		sync();
		q.crs && go();
	});
	$('#lv-form', el).addEventListener('submit', (e) => {
		e.preventDefault();
		const s = resolveStation(qi.value);
		if (s) q.crs = s[0];
		else if (qi.value.trim()) return msg('That station was not found.');
		if (ti.value.trim()) {
			const t = resolveStation(ti.value);
			if (!t) return msg('The “calling at” station was not found.');
			q.to = t[0];
		} else q.to = '';
		sync();
		go();
	});
	$('#lv-swap', el).addEventListener('click', () => {
		if (!q.crs || !q.to) return msg('Pick both stations to swap them.');
		[q.crs, q.to] = [q.to, q.crs];
		sync();
		go();
	});
	$('#lv-now', el).addEventListener('click', () => load(true));
	$('#lv-chips', el).addEventListener('click', (e) => {
		const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-crs]');
		if (!b) return;
		q.crs = b.dataset.crs!;
		sync();
		go();
	});
	$('#lv-list', el).addEventListener('click', async (e) => {
		const t = e.target as HTMLElement;
		const act = t.closest<HTMLButtonElement>('button[data-act]');
		if (act) {
			const s: Svc | undefined = data?.trains?.[Number(act.dataset.i)];
			if (!s) return;
			if (act.dataset.act === 'copy') return void ((await copyText(textOf(s))) ? toast('Copied') : toast('Could not copy'));
			const shop = await pickShop();
			if (!shop) return;
			trackSnap(shop, s, q.crs, q.type, fetchedAt || Date.now());
			toast(`Snapshot saved to “${shop.title}”`);
			return;
		}
		const b = t.closest<HTMLButtonElement>('button[data-key]');
		if (!b) return;
		const key = b.dataset.key!;
		const on = !open.has(key);
		on ? open.add(key) : open.delete(key);
		b.setAttribute('aria-expanded', String(on));
		(b.nextElementSibling as HTMLElement).hidden = !on;
	});
	$('#lv-near', el).addEventListener('click', () => {
		if (!('geolocation' in navigator)) return msg('This browser cannot share your location.');
		const btn = $('#lv-near', el);
		btn.textContent = 'Finding you…';
		navigator.geolocation.getCurrentPosition(
			(pos) => {
				const { latitude: la, longitude: lo } = pos.coords;
				const k = Math.cos((la * Math.PI) / 180);
				const near = stationList()
					.map((s) => ({ s, d: Math.hypot((s[2] - la) * 111.32, (s[3] - lo) * 111.32 * k) }))
					.sort((a, b) => a.d - b.d)
					.slice(0, 6);
				btn.textContent = 'Stations near me';
				$('#lv-chips', el).innerHTML =
					`<p class="rl-chips-label">Nearest stations</p>` +
					near.map(({ s, d }) => `<button type="button" data-crs="${s[0]}">${esc(s[1])}<small>${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`}</small></button>`).join('');
			},
			(err) => {
				btn.textContent = 'Stations near me';
				msg(err.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings.' : 'Could not find you just now. Try again.');
			},
			{ enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 },
		);
	});

	clockTick = window.setInterval(tick, 5000);
	if (q.crs && stationByCrs(q.crs)) {
		if (q.crs !== prevCrs || !data) go();
		else {
			draw();
			tick();
			clearInterval(refresh);
			refresh = window.setInterval(() => !document.hidden && load(), 30000);
		}
	}
	document.addEventListener('visibilitychange', onVisible);
}

const onVisible = () => !document.hidden && root && q.crs && load();

export function unmountLive() {
	clearInterval(refresh);
	clearInterval(clockTick);
	document.removeEventListener('visibilitychange', onVisible);
	root = null;
}

// ---------- Used by the shop pages to look up a train again ----------
/** Fetch the board around a booked time and return the matching train, if it is still on it. */
export async function findService(crs: string, mode: 'dep' | 'arr', t: string, toCrs: string, to: string): Promise<{ svc: Svc; at: number } | { error: string }> {
	const m = mins(t);
	if (m == null) return { error: 'No booked time to look for.' };
	let diff = m - nowMins();
	if (diff < -720) diff += 1440;
	if (diff > 720) diff -= 1440;
	if (diff < -115 || diff > 235) return { error: 'The feed only covers a few hours either side of now, so this train is outside it.' };
	const offset = Math.max(-120, Math.min(120, diff - 10));
	const u = new URLSearchParams({ crs, type: mode, offset: String(offset), window: '60', rows: '30' });
	try {
		const res = await fetch(`/api/real/board?${u}`);
		const body: any = await res.json().catch(() => ({}));
		if (!res.ok) return { error: body.error || 'Could not load train times.' };
		const svc = (body.trains as Svc[]).find((s) => s.t === t && ((toCrs && s.toCrs === toCrs) || s.to === to));
		return svc ? { svc, at: Date.now() } : { error: 'That train is not on the board right now.' };
	} catch {
		return { error: navigator.onLine ? 'Could not load train times.' : 'You are offline.' };
	}
}
