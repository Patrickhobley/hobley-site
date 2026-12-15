// Shops: the list, and the page for one shop (overview, log, checks, photos, costs, report).
import { ago, copyText, daysUntil, download, dur, esc, hms, isoDay, londonEpoch, money, niceDate, num, stationName, uid } from './util';
import {
	addLog,
	blobToDataUrl,
	deletePhoto,
	get,
	KINDS,
	listPhotos,
	newShop,
	putPhoto,
	QUICK,
	removeShop,
	running,
	save,
	shopById,
	shrink,
	STATUSES,
	template,
	trackSnap,
	type Kind,
	type Photo,
	type Shop,
	type Status,
} from './store';
import { ask, attachPicker, toast } from './ui';
import { findService, statusOf } from './live';
import { checkTotals, costTotals, reportDocument, reportHTML, reportText } from './report';

let timers: number[] = [];
let urls: string[] = [];
export function unmountShops() {
	timers.forEach(clearInterval);
	timers = [];
	urls.forEach(URL.revokeObjectURL);
	urls = [];
}
const opt = (map: Record<string, string>, cur: string) => Object.entries(map).map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');

// =====================================================================
// List
// =====================================================================
let listFilter: 'open' | 'closed' | 'all' = 'open';

export function mountShopList(el: HTMLElement) {
	const paint = () => {
		const all = get().shops;
		const isOpen = (s: Shop) => s.status === 'planned' || s.status === 'progress' || s.status === 'done';
		const shops = all.filter((s) => (listFilter === 'all' ? true : listFilter === 'open' ? isOpen(s) : !isOpen(s)));
		const owed = all.filter((s) => s.status === 'submitted').reduce((a, s) => a + (s.fee ?? 0) + s.expenses.filter((e) => e.refund).reduce((b, e) => b + e.amount, 0), 0);
		const todo = all.filter((s) => s.status === 'planned' || s.status === 'progress').length;
		const toWrite = all.filter((s) => s.status === 'done').length;
		el.innerHTML = `<section class="rl-shops">
			<div class="rl-head"><h2>Shops</h2><button type="button" class="rl-btn primary" data-act="new">＋ New shop</button></div>
			<p class="rl-stats"><b>${todo}</b> to do · <b>${toWrite}</b> to write up · <b>${money(owed) || '£0.00'}</b> awaiting payment</p>
			<div class="rl-seg" role="group" aria-label="Show">${(['open', 'closed', 'all'] as const).map((f) => `<button type="button" data-f="${f}" aria-pressed="${f === listFilter}">${{ open: 'Open', closed: 'Submitted', all: 'All' }[f]}</button>`).join('')}</div>
			${
				shops.length
					? `<ul class="rl-cards">${shops
							.map((s) => {
								const c = checkTotals(s);
								const dd = s.status === 'submitted' || s.status === 'paid' ? null : daysUntil(s.deadline);
								const due = dd == null ? '' : dd < 0 ? `<span class="rl-pill bad">Overdue ${-dd} day${dd === -1 ? '' : 's'}</span>` : dd === 0 ? '<span class="rl-pill late">Due today</span>' : `<span class="rl-pill${dd <= 2 ? ' late' : ''}">Due in ${dd} day${dd === 1 ? '' : 's'}</span>`;
								return `<li><a class="rl-card" href="#/shop/${s.id}">
									<div class="rl-card-top"><b>${esc(s.title)}</b><span class="rl-pill st-${s.status}">${STATUSES[s.status]}</span></div>
									<p class="rl-sub">${[s.client, KINDS[s.kind], niceDate(s.date)].filter(Boolean).map(esc).join(' · ')}</p>
									<p class="rl-counts">${s.services.length} train${s.services.length === 1 ? '' : 's'} · ${s.log.length} logged · ${c.total - c.open}/${c.total} checks · ${s.photos} photo${s.photos === 1 ? '' : 's'}${s.fee != null ? ` · ${money(s.fee)}` : ''}</p>
									<p>${get().active === s.id ? '<span class="rl-pill on">Active shop</span> ' : ''}${due}</p>
								</a></li>`;
							})
							.join('')}</ul>`
					: `<p class="rl-empty">${all.length ? 'Nothing here.' : 'No shops yet. Start one when you get an assignment, and everything for it lives in one place.'}</p>`
			}
		</section>`;
	};
	paint();
	el.addEventListener('click', async (e) => {
		const t = e.target as HTMLElement;
		const f = t.closest<HTMLButtonElement>('button[data-f]');
		if (f) {
			listFilter = f.dataset.f as typeof listFilter;
			return paint();
		}
		if (!t.closest('[data-act="new"]')) return;
		const a = await ask(
			'New shop',
			[
				{ name: 'title', label: 'Name', required: true, placeholder: 'e.g. Southern 08:42 Brighton to Victoria' },
				{ name: 'client', label: 'Client or company' },
				{ name: 'kind', label: 'Type', type: 'select', options: Object.entries(KINDS) },
				{ name: 'date', label: 'Shop date', type: 'date', value: isoDay() },
				{ name: 'deadline', label: 'Report due by', type: 'date' },
				{ name: 'fee', label: 'Fee (£)', type: 'number' },
			],
			'Start shop',
		);
		if (!a) return;
		const s = newShop({ title: a.title.trim(), client: a.client.trim(), kind: a.kind as Kind, date: a.date || isoDay(), deadline: a.deadline, fee: num(a.fee || '') });
		location.hash = `#/shop/${s.id}`;
	});
}

// =====================================================================
// One shop
// =====================================================================
const TABS: [string, string][] = [
	['overview', 'Overview'],
	['log', 'Log'],
	['checks', 'Checks'],
	['photos', 'Photos'],
	['costs', 'Costs'],
	['report', 'Report'],
];

export function mountShop(el: HTMLElement, id: string, tab: string) {
	const first = shopById(id);
	if (!first) {
		el.innerHTML = `<p class="rl-empty">That shop is not on this device. <a href="#/shops">Back to shops</a></p>`;
		return;
	}
	if (!TABS.some(([k]) => k === tab)) tab = 'overview';
	const cur = () => shopById(id)!;
	let withPhotos = true;

	const paint = () => {
		const y = window.scrollY;
		unmountShops();
		const s = cur();
		el.innerHTML = `<section class="rl-shop">
			<div class="rl-shop-head rl-noprint">
				<a class="rl-back" href="#/shops">‹ Shops</a>
				<h2>${esc(s.title)}</h2>
				<div class="rl-shop-bar">
					<select data-f="status" aria-label="Status">${opt(STATUSES, s.status)}</select>
					<button type="button" class="rl-btn small${get().active === s.id ? ' on' : ''}" data-act="active" aria-pressed="${get().active === s.id}">${get().active === s.id ? '● Active shop' : '○ Make active'}</button>
				</div>
			</div>
			<nav class="rl-tabs sub rl-noprint" aria-label="Shop sections">${TABS.map(([k, t]) => `<a href="#/shop/${id}/${k}"${k === tab ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
			<div id="sh-body">${body(s)}</div>
		</section>`;
		after(s);
		window.scrollTo(0, y);
	};

	// ---------------- tab bodies ----------------
	const field = (label: string, name: string, val: unknown, type = 'text', extra = '') =>
		`<label class="rl-f"><span>${label}</span><input data-f="${name}" type="${type}" value="${esc(val ?? '')}" ${extra} /></label>`;

	function body(s: Shop): string {
		switch (tab) {
			case 'log':
				return logTab(s);
			case 'checks':
				return checksTab(s);
			case 'photos':
				return `<div class="rl-btns rl-noprint">
					<label class="rl-btn primary rl-file">📷 Take photo<input type="file" accept="image/*" capture="environment" hidden data-add /></label>
					<label class="rl-btn rl-file">＋ From gallery<input type="file" accept="image/*" multiple hidden data-add /></label>
					<select id="ph-tag" aria-label="What is it?">${['Ticket', 'Receipt', 'Platform', 'Train', 'Station', 'Screen', 'Other'].map((t) => `<option>${t}</option>`).join('')}</select>
				</div>
				<p class="rl-hint">Photos are shrunk and kept in this browser only. They go into the report and your backup.</p>
				<div class="rl-photos" id="ph-grid"><p class="rl-sub">Loading…</p></div>`;
			case 'costs':
				return costsTab(s);
			case 'report':
				return `<div class="rl-btns rl-noprint">
						<button type="button" class="rl-btn primary" data-act="copyrep">Copy as text</button>
						<button type="button" class="rl-btn" data-act="print">Print or save PDF</button>
						<button type="button" class="rl-btn" data-act="dlrep">Download report</button>
					</div>
					<label class="rl-f rl-noprint"><span>Final comments for the report</span><textarea data-f="notes" rows="5" placeholder="The overall story: what went well, what did not, anything the client should know.">${esc(s.notes)}</textarea></label>
					<label class="rl-check rl-noprint"><input type="checkbox" data-act="withphotos" ${withPhotos ? 'checked' : ''}/> Include photos</label>
					<div class="rl-btns rl-noprint">${s.status === 'submitted' || s.status === 'paid' ? '' : '<button type="button" class="rl-btn" data-act="submitted">Mark as submitted</button>'}</div>
					<div id="rp">${reportHTML(s, [], false)}</div>`;
			default:
				return overviewTab(s);
		}
	}

	function overviewTab(s: Shop) {
		return `<div class="rl-grid">
			${field('Title', 'title', s.title)}
			${field('Client or company', 'client', s.client)}
			${field('Reference', 'ref', s.ref)}
			<label class="rl-f"><span>Type</span><select data-f="kind">${opt(KINDS, s.kind)}</select></label>
			${field('Shop date', 'date', s.date, 'date')}
			${field('Report due by', 'deadline', s.deadline, 'date')}
			${field('Fee (£)', 'fee', s.fee ?? '', 'number', 'inputmode="decimal" step="any"')}
			${field('Expenses budget (£)', 'budget', s.budget ?? '', 'number', 'inputmode="decimal" step="any"')}
		</div>
		<label class="rl-f"><span>Brief</span><textarea data-f="brief" rows="5" placeholder="Paste the instructions here: what to do, what to look for, what to avoid.">${esc(s.brief)}</textarea></label>

		<h3>Stations</h3>
		<div class="rl-tags">${s.stations.map((c) => `<span class="rl-tag"><a href="#/live?c=${c}">${esc(stationName(c))}</a><button type="button" data-act="rmst" data-c="${c}" aria-label="Remove ${esc(stationName(c))}">×</button></span>`).join('') || '<span class="rl-sub">None yet.</span>'}</div>
		<div class="rl-pickwrap rl-noprint"><input id="sh-addst" type="text" placeholder="Add a station" autocapitalize="off" /></div>

		<h3>Trains</h3>
		${
			s.services.length
				? `<ul class="rl-trk">${s.services
						.map((tr) => {
							const l = tr.snaps[tr.snaps.length - 1];
							const st = l ? statusOf({ t: l.t, e: l.e, cancelled: l.cancelled }) : null;
							return `<li><div><b>${esc(tr.t)} ${tr.mode === 'arr' ? `${esc(stationName(tr.crs))} arrival from ${esc(tr.from)}` : `${esc(stationName(tr.crs))} → ${esc(tr.to)}`}</b><small>${esc(tr.operator)} · ${esc(niceDate(tr.date))} · ${tr.snaps.length} snapshot${tr.snaps.length === 1 ? '' : 's'}</small></div>
								${l && st ? `<p class="rl-snap"><span class="rl-st ${st.cls}">${esc(st.text)}</span>${l.platform ? ` · Plat ${esc(l.platform)}` : ''} · captured ${hms(l.at)} (${ago(l.at)})</p>` : ''}
								<div class="rl-btns rl-noprint"><button type="button" class="rl-btn small" data-act="check" data-id="${tr.id}">Check now</button><a class="rl-btn small" href="#/live?c=${tr.crs}${tr.toCrs && tr.mode === 'dep' ? `&to=${tr.toCrs}` : ''}${tr.mode === 'arr' ? '&t=arr' : ''}">Open board</a><button type="button" class="rl-btn small" data-act="rmtrk" data-id="${tr.id}">Remove</button></div></li>`;
						})
						.join('')}</ul>`
				: '<p class="rl-hint">No trains yet. Find the train on the Live tab, open it and tap “Save snapshot to shop”. Each snapshot keeps exactly what the feed said, with the time, as evidence.</p>'
		}
		<div class="rl-danger rl-noprint"><button type="button" class="rl-btn small" data-act="delete">Delete this shop</button></div>`;
	}

	function logTab(s: Shop) {
		const run = running(s);
		const live = new Set(run.map((r) => r.timer));
		return `<div class="rl-clockbig"><b id="lg-clock">${hms(Date.now())}</b><small>UK time · tap the moment it happens</small></div>
		<div id="lg-run" class="rl-run">${run.map((r) => `<span class="rl-pill on">${esc(r.timer)} <b data-since="${r.at}">${dur(Date.now() - r.at)}</b></span>`).join('')}</div>
		<div class="rl-quick">${QUICK.map((q, i) => `<button type="button" data-act="quick" data-i="${i}"${q.role === 'stop' && !live.has(q.timer!) ? ' class="dim"' : q.role === 'start' && live.has(q.timer!) ? ' class="on"' : ''}>${esc(q.label)}</button>`).join('')}</div>
		<form id="lg-form" class="rl-custom rl-noprint"><input name="label" placeholder="Something else happened…" required autocomplete="off" /><input name="time" type="time" step="1" title="Leave blank for now, or backdate it" aria-label="Time (optional)" /><button class="rl-btn primary">Log</button></form>
		${
			s.log.length
				? `<ol class="rl-timeline">${[...s.log]
						.reverse()
						.map((e) => `<li><time>${hms(e.at)}</time><div><b>${esc(e.label)}</b>${e.ms != null ? ` <span class="rl-pill on">${dur(e.ms)}</span>` : ''}${e.note ? `<p>${esc(e.note)}</p>` : ''}</div><div class="rl-mini rl-noprint"><button type="button" data-act="editlog" data-id="${e.id}">Edit</button><button type="button" data-act="dellog" data-id="${e.id}" aria-label="Delete">×</button></div></li>`)
						.join('')}</ol>`
				: '<p class="rl-hint">Nothing logged yet. Your own times are the evidence, so tap as things happen.</p>'
		}`;
	}

	function checksTab(s: Shop) {
		const c = checkTotals(s);
		return `<div class="rl-score">
			<div class="rl-stars" role="group" aria-label="Overall impression">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="rate" data-v="${n}" aria-pressed="${s.rating >= n}" aria-label="${n} out of 5">★</button>`).join('')}<small>Overall impression</small></div>
			<p><b>${c.pass}</b> pass · <b>${c.fail}</b> fail · <b>${c.na}</b> n/a · <b>${c.open}</b> to do${c.pct != null ? ` · <b>${c.pct}%</b>` : ''}</p>
		</div>
		${s.checks
			.map((sec) => {
				const marked = sec.items.filter((i) => i.res).length;
				return `<section class="rl-sec"><div class="rl-sec-h"><h3>${esc(sec.title)}</h3><span>${marked}/${sec.items.length}</span><button type="button" class="rl-btn small rl-noprint" data-act="addchk" data-s="${sec.id}">＋ Item</button><button type="button" class="rl-btn small rl-noprint" data-act="rmsec" data-s="${sec.id}">Remove</button></div>
				<ul>${sec.items
					.map(
						(i) => `<li class="rl-chk r-${i.res || 'none'}"><p>${esc(i.text)}</p>
					<div class="rl-tri" role="group" aria-label="Result">${(['pass', 'fail', 'na'] as const).map((r) => `<button type="button" data-act="res" data-s="${sec.id}" data-i="${i.id}" data-v="${r}" aria-pressed="${i.res === r}">${{ pass: 'Pass', fail: 'Fail', na: 'N/A' }[r]}</button>`).join('')}<button type="button" class="x" data-act="rmchk" data-s="${sec.id}" data-i="${i.id}" aria-label="Remove item">×</button></div>
					<input class="rl-note" data-f="cnote" data-s="${sec.id}" data-i="${i.id}" placeholder="Note" value="${esc(i.note)}" /></li>`,
					)
					.join('')}</ul></section>`;
			})
			.join('')}
		<div class="rl-btns rl-noprint"><button type="button" class="rl-btn" data-act="addsec">＋ Section</button><button type="button" class="rl-btn" data-act="loadtpl">Add a template…</button></div>`;
	}

	function costsTab(s: Shop) {
		const k = costTotals(s);
		return `<div class="rl-score"><p>Spent <b>${money(k.spent) || '£0.00'}</b>${s.budget != null ? ` · budget <b>${money(s.budget)}</b> · left <b class="${k.left! < 0 ? 'bad' : ''}">${money(k.left!)}</b>` : ''}${s.fee != null ? ` · fee <b>${money(s.fee)}</b>` : ''}</p><p class="rl-sub">${money(k.back) || '£0.00'} to claim back</p></div>
		${s.expenses.length ? `<ul class="rl-exp">${s.expenses.map((e) => `<li><div><b>${esc(e.label)}</b>${e.refund ? ' <span class="rl-pill on">claim back</span>' : ''}${e.note ? `<small>${esc(e.note)}</small>` : ''}</div><b>${money(e.amount)}</b><div class="rl-mini rl-noprint"><button type="button" data-act="editexp" data-id="${e.id}">Edit</button><button type="button" data-act="delexp" data-id="${e.id}" aria-label="Delete">×</button></div></li>`).join('')}</ul>` : '<p class="rl-hint">No costs yet. Add the ticket price, and keep the receipt photo in the Photos tab.</p>'}
		<div class="rl-btns rl-noprint"><button type="button" class="rl-btn primary" data-act="addexp">＋ Add a cost</button></div>`;
	}

	// ---------------- things to do after a tab is on screen ----------------
	function after(s: Shop) {
		if (tab === 'overview') {
			const inp = document.getElementById('sh-addst') as HTMLInputElement | null;
			if (inp)
				attachPicker(
					inp,
					(st) => {
						const sh = cur();
						if (!sh.stations.includes(st[0])) sh.stations.push(st[0]);
						save(sh);
						paint();
					},
					{ clear: true },
				);
		}
		if (tab === 'log') {
			timers.push(
				window.setInterval(() => {
					const c = document.getElementById('lg-clock');
					if (c) c.textContent = hms(Date.now());
					document.querySelectorAll<HTMLElement>('[data-since]').forEach((n) => (n.textContent = dur(Date.now() - Number(n.dataset.since))));
				}, 1000),
			);
		}
		if (tab === 'photos') drawPhotos();
		if (tab === 'report') drawReport(s);
	}

	async function photoUrls(shopId: string) {
		const ps = await listPhotos(shopId);
		return ps.map((p) => {
			const url = URL.createObjectURL(p.blob);
			urls.push(url);
			return { p, url };
		});
	}

	async function drawPhotos() {
		const grid = document.getElementById('ph-grid');
		if (!grid) return;
		const list = await photoUrls(id);
		if (!document.getElementById('ph-grid')) return;
		grid.innerHTML = list.length
			? list.map(({ p, url }) => `<figure><button type="button" class="rl-ph" data-act="view" data-url="${url}" aria-label="View photo"><img src="${url}" alt="${esc(p.caption || p.tag)}" loading="lazy" /></button><figcaption><b>${esc(p.tag)}</b> <time>${hms(p.at)}</time>${p.caption ? `<p>${esc(p.caption)}</p>` : ''}<span class="rl-mini"><button type="button" data-act="capph" data-id="${p.id}">Caption</button><button type="button" data-act="delph" data-id="${p.id}" aria-label="Delete photo">×</button></span></figcaption></figure>`).join('')
			: '<p class="rl-hint">No photos yet.</p>';
	}

	async function drawReport(s: Shop) {
		const rp = document.getElementById('rp');
		if (!rp) return;
		const list = withPhotos && s.photos ? await photoUrls(id) : [];
		if (document.getElementById('rp')) document.getElementById('rp')!.innerHTML = reportHTML(cur(), list, withPhotos);
	}

	// ---------------- events ----------------
	el.addEventListener('change', async (e) => {
		const t = e.target as HTMLInputElement;
		const s = cur();
		if (t.dataset.act === 'withphotos') {
			withPhotos = t.checked;
			return drawReport(s);
		}
		if (t.matches('input[data-add]')) {
			const files = [...(t.files ?? [])];
			t.value = '';
			if (!files.length) return;
			const tag = (document.getElementById('ph-tag') as HTMLSelectElement).value;
			let n = 0;
			for (const f of files) {
				try {
					const { blob, w, h } = await shrink(f);
					const p: Photo = { id: uid(), shop: id, at: f.lastModified && Math.abs(Date.now() - f.lastModified) < 864e5 * 365 ? f.lastModified : Date.now(), tag, caption: '', blob, w, h };
					await putPhoto(p);
					n++;
				} catch (err: any) {
					toast(err?.message || 'Could not add that picture.');
				}
			}
			s.photos = (await listPhotos(id)).length;
			save(s);
			if (n) toast(`${n} photo${n === 1 ? '' : 's'} added`);
			return drawPhotos();
		}
		const f = t.dataset.f;
		if (!f) return;
		if (f === 'cnote') {
			const it = s.checks.find((x) => x.id === t.dataset.s)?.items.find((x) => x.id === t.dataset.i);
			if (it) (it.note = t.value), save(s);
			return;
		}
		if (f === 'status') (s.status = t.value as Status), save(s);
		else if (f === 'fee' || f === 'budget') (s[f] = num(t.value)), save(s);
		else if (f === 'kind') {
			s.kind = t.value as Kind;
			if (s.checks.every((sec) => sec.items.every((i) => !i.res && !i.note))) s.checks = template(s.kind);
			save(s);
		} else if (f === 'title') {
			s.title = t.value.trim() || 'Untitled shop';
			save(s);
			const h = el.querySelector('.rl-shop-head h2');
			if (h) h.textContent = s.title;
		} else if (f in s) {
			(s as any)[f] = t.value;
			save(s);
		}
		if (f === 'status') toast(`Marked ${STATUSES[s.status].toLowerCase()}`);
	});

	el.addEventListener('submit', (e) => {
		const form = e.target as HTMLFormElement;
		if (form.id !== 'lg-form') return;
		e.preventDefault();
		const d = new FormData(form);
		const s = cur();
		const time = String(d.get('time') || '');
		const at = time ? londonEpoch(isoDay(), time) : Date.now();
		addLog(s, String(d.get('label')).trim(), { at });
		paint();
	});

	el.addEventListener('click', async (e) => {
		const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
		if (!b) return;
		const act = b.dataset.act!;
		const s = cur();
		const sec = () => s.checks.find((x) => x.id === b.dataset.s);
		switch (act) {
			case 'active': {
				get().active = get().active === s.id ? '' : s.id;
				save();
				return paint();
			}
			case 'delete': {
				if (!confirm(`Delete “${s.title}” and its photos from this device? This cannot be undone.`)) return;
				await removeShop(s.id);
				location.hash = '#/shops';
				return;
			}
			case 'rmst':
				s.stations = s.stations.filter((c) => c !== b.dataset.c);
				save(s);
				return paint();
			case 'rmtrk':
				if (!confirm('Remove this train and its snapshots?')) return;
				s.services = s.services.filter((t) => t.id !== b.dataset.id);
				save(s);
				return paint();
			case 'check': {
				const tr = s.services.find((t) => t.id === b.dataset.id);
				if (!tr) return;
				b.textContent = 'Checking…';
				const r = await findService(tr.crs, tr.mode, tr.t, tr.toCrs, tr.to);
				if ('error' in r) {
					toast(r.error);
					return paint();
				}
				tr.snaps.push({ at: r.at, station: tr.crs, mode: tr.mode, t: r.svc.t, e: r.svc.e, platform: r.svc.platform, length: r.svc.length, cancelled: r.svc.cancelled, reason: r.svc.reason, prev: r.svc.prev, next: r.svc.next });
				save(s);
				toast('Snapshot saved');
				return paint();
			}
			// ---- log ----
			case 'quick': {
				const q = QUICK[Number(b.dataset.i)];
				const entry = addLog(s, q.label, { timer: q.timer, role: q.role });
				navigator.vibrate?.(30);
				toast(`${q.label} · ${hms(entry.at)}${entry.ms != null ? ` · ${dur(entry.ms)}` : ''}`);
				return paint();
			}
			case 'editlog': {
				const en = s.log.find((x) => x.id === b.dataset.id);
				if (!en) return;
				const a = await ask('Edit entry', [
					{ name: 'label', label: 'What happened', value: en.label, required: true },
					{ name: 'time', label: 'Time (UK)', type: 'time', step: '1', value: hms(en.at) },
					{ name: 'note', label: 'Note', type: 'textarea', value: en.note },
				]);
				if (!a) return;
				en.label = a.label.trim() || en.label;
				en.note = a.note.trim();
				if (a.time) en.at = londonEpoch(isoDay(en.at), a.time);
				s.log.sort((x, y) => x.at - y.at);
				save(s);
				return paint();
			}
			case 'dellog':
				s.log = s.log.filter((x) => x.id !== b.dataset.id);
				save(s);
				return paint();
			// ---- checks ----
			case 'rate':
				s.rating = s.rating === Number(b.dataset.v) ? 0 : Number(b.dataset.v);
				save(s);
				return paint();
			case 'res': {
				const it = sec()?.items.find((x) => x.id === b.dataset.i);
				if (!it) return;
				it.res = it.res === b.dataset.v ? '' : (b.dataset.v as 'pass');
				save(s);
				return paint();
			}
			case 'rmchk': {
				const se = sec();
				if (!se) return;
				se.items = se.items.filter((x) => x.id !== b.dataset.i);
				save(s);
				return paint();
			}
			case 'rmsec':
				if (!confirm('Remove this whole section?')) return;
				s.checks = s.checks.filter((x) => x.id !== b.dataset.s);
				save(s);
				return paint();
			case 'addchk': {
				const a = await ask('Add a check', [{ name: 'text', label: 'What to check', required: true }], 'Add');
				if (!a) return;
				sec()?.items.push({ id: uid(), text: a.text.trim(), res: '', note: '' });
				save(s);
				return paint();
			}
			case 'addsec': {
				const a = await ask('New section', [{ name: 'title', label: 'Title', required: true, placeholder: 'e.g. Bike storage' }], 'Add');
				if (!a) return;
				s.checks.push({ id: uid(), title: a.title.trim(), items: [] });
				save(s);
				return paint();
			}
			case 'loadtpl': {
				const a = await ask('Add a template', [{ name: 'kind', label: 'Template', type: 'select', options: Object.entries(KINDS).filter(([k]) => k !== 'other') }], 'Add', 'Adds its sections below your current checks.');
				if (!a) return;
				s.checks.push(...template(a.kind as Kind));
				save(s);
				return paint();
			}
			// ---- photos ----
			case 'view': {
				const d = document.createElement('dialog');
				d.className = 'rl-view';
				d.innerHTML = `<img src="${esc(b.dataset.url)}" alt="" /><button type="button" class="rl-btn">Close</button>`;
				d.addEventListener('click', () => d.close());
				d.addEventListener('close', () => d.remove());
				document.body.append(d);
				return d.showModal();
			}
			case 'capph': {
				const p = (await listPhotos(id)).find((x) => x.id === b.dataset.id);
				if (!p) return;
				const a = await ask(
					'Photo details',
					[
						{ name: 'tag', label: 'What is it?', type: 'select', value: p.tag, options: ['Ticket', 'Receipt', 'Platform', 'Train', 'Station', 'Screen', 'Other'].map((t) => [t, t] as [string, string]) },
						{ name: 'caption', label: 'Caption', value: p.caption },
					],
				);
				if (!a) return;
				await putPhoto({ ...p, tag: a.tag, caption: a.caption.trim() });
				return drawPhotos();
			}
			case 'delph':
				if (!confirm('Delete this photo from the shop?')) return;
				await deletePhoto(b.dataset.id!);
				s.photos = (await listPhotos(id)).length;
				save(s);
				return drawPhotos();
			// ---- costs ----
			case 'addexp':
			case 'editexp': {
				const ex = act === 'editexp' ? s.expenses.find((x) => x.id === b.dataset.id) : undefined;
				const a = await ask(ex ? 'Edit cost' : 'Add a cost', [
					{ name: 'label', label: 'What for', required: true, value: ex?.label, placeholder: 'e.g. Ticket Brighton to Victoria' },
					{ name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: ex?.amount },
					{ name: 'refund', label: 'Claim back from the client?', type: 'select', value: ex ? (ex.refund ? 'yes' : 'no') : 'yes', options: [['yes', 'Yes'], ['no', 'No']] },
					{ name: 'note', label: 'Note', value: ex?.note },
				]);
				if (!a) return;
				const amount = num(a.amount) ?? 0;
				if (ex) Object.assign(ex, { label: a.label.trim(), amount, refund: a.refund === 'yes', note: a.note.trim() });
				else s.expenses.push({ id: uid(), label: a.label.trim(), amount, refund: a.refund === 'yes', note: a.note.trim() });
				save(s);
				return paint();
			}
			case 'delexp':
				s.expenses = s.expenses.filter((x) => x.id !== b.dataset.id);
				save(s);
				return paint();
			// ---- report ----
			case 'copyrep':
				return void ((await copyText(reportText(s))) ? toast('Report copied') : toast('Could not copy'));
			case 'print':
				return window.print();
			case 'dlrep': {
				const list = await Promise.all((await listPhotos(id)).map(async (p) => ({ p, url: await blobToDataUrl(p.blob) })));
				const name = `${s.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'shop'} report.html`;
				download(name, reportDocument(s, withPhotos ? list : []), 'text/html');
				return;
			}
			case 'submitted':
				s.status = 'submitted';
				save(s);
				toast('Marked as submitted');
				return paint();
		}
	});

	paint();
}
