// Turns a shop into a report: what was planned, what the feed said, what you logged, how it scored.
import { dateTime, delayOf, dur, esc, hm, hms, isoDay, mins, money, niceDate, stationName } from './util';
import { KINDS, STATUSES, type LogEntry, type Photo, type Shop, type Snap, type Tracked } from './store';
import { statusOf } from './live';

export function checkTotals(shop: Shop) {
	let pass = 0;
	let fail = 0;
	let na = 0;
	let open = 0;
	for (const s of shop.checks)
		for (const i of s.items) {
			if (i.res === 'pass') pass++;
			else if (i.res === 'fail') fail++;
			else if (i.res === 'na') na++;
			else open++;
		}
	const scored = pass + fail;
	return { pass, fail, na, open, total: pass + fail + na + open, pct: scored ? Math.round((pass / scored) * 100) : null };
}

export function costTotals(shop: Shop) {
	const spent = shop.expenses.reduce((a, e) => a + e.amount, 0);
	const back = shop.expenses.filter((e) => e.refund).reduce((a, e) => a + e.amount, 0);
	return { spent, back, left: shop.budget == null ? null : shop.budget - spent };
}

/**
 * Match your logged moments (departed, arrived...) to the trains you tracked. A log entry belongs to the booked
 * train it is nearest to, from a few minutes before it to two hours after, and each train takes its earliest entry.
 */
function assign(shop: Shop, re: RegExp, items: { id: string; planned: string; date: string }[]) {
	const out = new Map<string, LogEntry>();
	for (const e of shop.log) {
		if (!re.test(e.label)) continue;
		const em = mins(hm(e.at));
		if (em == null) continue;
		let best: { id: string; d: number } | undefined;
		for (const it of items) {
			if (it.date !== isoDay(e.at)) continue;
			const d = delayOf(it.planned, hm(e.at));
			if (d == null || em == null || d < -10 || d > 120) continue;
			if (!best || Math.abs(d) < Math.abs(best.d)) best = { id: it.id, d };
		}
		if (best && !out.has(best.id)) out.set(best.id, e);
	}
	return out;
}

export interface Timing {
	tr: Tracked;
	last?: Snap;
	logged?: LogEntry;
	loggedDelay: number | null;
	/** Where it was due to end up (from its calling points), and when you logged arriving. */
	dest?: { name: string; planned: string; logged?: LogEntry; delay: number | null };
}
export function timings(shop: Shop): Timing[] {
	const deps = assign(shop, /depart/i, shop.services.filter((t) => t.mode === 'dep').map((t) => ({ id: t.id, planned: t.t, date: t.date })));
	const arrs = assign(shop, /arriv|alight/i, shop.services.filter((t) => t.mode === 'arr').map((t) => ({ id: t.id, planned: t.t, date: t.date })));
	const ends = shop.services.flatMap((tr) => {
		const call = [...tr.snaps].reverse().flatMap((s) => s.next).find((c) => tr.mode === 'dep' && tr.toCrs && c.crs === tr.toCrs);
		return call?.st ? [{ id: tr.id, planned: call.st, date: tr.date, name: call.name }] : [];
	});
	const ended = assign(shop, /arriv|alight/i, ends);
	return shop.services.map((tr) => {
		const logged = tr.mode === 'arr' ? arrs.get(tr.id) : deps.get(tr.id);
		const end = ends.find((x) => x.id === tr.id);
		const endLog = end ? ended.get(end.id) : undefined;
		return {
			tr,
			last: tr.snaps[tr.snaps.length - 1],
			logged,
			loggedDelay: logged ? delayOf(tr.t, hm(logged.at)) : null,
			dest: end ? { name: end.name, planned: end.planned, logged: endLog, delay: endLog ? delayOf(end.planned, hm(endLog.at)) : null } : undefined,
		};
	});
}

const svcTitle = (tr: Tracked) => `${tr.t} ${tr.mode === 'arr' ? `${stationName(tr.crs)} arrival from ${tr.from}` : `${stationName(tr.crs)} to ${tr.to}`}${tr.operator ? ` (${tr.operator})` : ''}`;
const dlyText = (d: number | null) => (d == null ? '' : d > 0 ? `${d} min late` : d < 0 ? `${-d} min early` : 'on time');
const snapStatus = (s: Snap) => statusOf({ t: s.t, e: s.e, cancelled: s.cancelled });
const res = (r: string) => ({ pass: 'Pass', fail: 'Fail', na: 'N/A', '': 'Not marked' })[r as 'pass'];

// ---------- Plain text (for pasting into a client's form) ----------
export function reportText(shop: Shop): string {
	const L: string[] = [];
	const c = checkTotals(shop);
	const k = costTotals(shop);
	L.push(shop.title.toUpperCase());
	L.push([shop.client, shop.ref && `Ref ${shop.ref}`, KINDS[shop.kind], niceDate(shop.date)].filter(Boolean).join(' | '));
	if (shop.rating) L.push(`Overall impression: ${shop.rating}/5`);
	if (shop.brief) L.push('', 'BRIEF', shop.brief);

	if (shop.services.length) {
		L.push('', 'TRAINS');
		for (const t of timings(shop)) {
			L.push(svcTitle(t.tr));
			if (t.last) {
				const st = snapStatus(t.last);
				L.push(`  Feed at ${hms(t.last.at)}: ${st.text}${t.last.platform ? `, platform ${t.last.platform}` : ''}${t.last.length ? `, ${t.last.length} coaches` : ''}${t.last.reason ? ` (${t.last.reason})` : ''}`);
			}
			if (t.logged) L.push(`  Logged "${t.logged.label}" at ${hms(t.logged.at)} against ${t.tr.t} booked${t.loggedDelay != null ? ` (${dlyText(t.loggedDelay)})` : ''}`);
			if (t.dest) L.push(`  Due at ${t.dest.name} ${t.dest.planned}${t.dest.logged ? `; logged "${t.dest.logged.label}" at ${hms(t.dest.logged.at)}${t.dest.delay != null ? ` (${dlyText(t.dest.delay)})` : ''}` : ''}`);
			for (const s of t.tr.snaps) L.push(`  Snapshot ${hms(s.at)}: expected ${s.e || 'n/a'}${s.platform ? `, plat ${s.platform}` : ''}`);
		}
	}
	if (shop.log.length) {
		L.push('', 'TIMELINE (UK time)');
		for (const e of shop.log) L.push(`${hms(e.at)}  ${e.label}${e.ms != null ? ` (${dur(e.ms)})` : ''}${e.note ? ` - ${e.note}` : ''}`);
	}
	if (c.total) {
		L.push('', `CHECKS: ${c.pass} pass, ${c.fail} fail, ${c.na} n/a, ${c.open} not marked${c.pct != null ? ` (${c.pct}% of scored)` : ''}`);
		for (const s of shop.checks) {
			if (!s.items.length) continue;
			L.push('', s.title);
			for (const i of s.items) L.push(`  [${res(i.res)}] ${i.text}${i.note ? ` - ${i.note}` : ''}`);
		}
	}
	if (shop.expenses.length) {
		L.push('', 'COSTS');
		for (const e of shop.expenses) L.push(`  ${money(e.amount)}  ${e.label}${e.refund ? ' (reimbursable)' : ''}${e.note ? ` - ${e.note}` : ''}`);
		L.push(`  Total ${money(k.spent)}${shop.budget != null ? `, budget ${money(shop.budget)}` : ''}`);
	}
	if (shop.photos) L.push('', `${shop.photos} photo${shop.photos === 1 ? '' : 's'} kept with this shop.`);
	if (shop.notes) L.push('', 'COMMENTS', shop.notes);
	return L.join('\n');
}

// ---------- HTML ----------
export function reportHTML(shop: Shop, photos: { p: Photo; url: string }[] = [], withPhotos = true): string {
	const c = checkTotals(shop);
	const k = costTotals(shop);
	const out: string[] = [];
	out.push(`<header class="rp-head"><h1>${esc(shop.title)}</h1><p>${[shop.client, shop.ref && `Ref ${shop.ref}`, KINDS[shop.kind], niceDate(shop.date), STATUSES[shop.status]].filter(Boolean).map(esc).join(' · ')}</p>${shop.rating ? `<p class="rp-rate">Overall impression: <b>${shop.rating}/5</b></p>` : ''}</header>`);
	if (shop.brief) out.push(`<section><h2>Brief</h2><p class="rp-pre">${esc(shop.brief)}</p></section>`);

	if (shop.services.length) {
		out.push('<section><h2>Trains</h2>');
		for (const t of timings(shop)) {
			out.push(`<h3>${esc(svcTitle(t.tr))}</h3>`);
			const rows: string[] = [];
			if (t.last) {
				const st = snapStatus(t.last);
				rows.push(`<tr><th>Latest feed</th><td>${esc(st.text)}${t.last.reason ? ` (${esc(t.last.reason)})` : ''} at ${hms(t.last.at)}</td></tr>`);
				if (t.last.platform) rows.push(`<tr><th>Platform</th><td>${esc(t.last.platform)}</td></tr>`);
				if (t.last.length) rows.push(`<tr><th>Coaches</th><td>${t.last.length}</td></tr>`);
			}
			if (t.logged) rows.push(`<tr><th>${esc(t.logged.label)} (logged)</th><td>${hms(t.logged.at)} against ${esc(t.tr.t)} booked${t.loggedDelay != null ? ` — <b>${dlyText(t.loggedDelay)}</b>` : ''}</td></tr>`);
			if (t.dest) rows.push(`<tr><th>Due at ${esc(t.dest.name)}</th><td>${esc(t.dest.planned)}${t.dest.logged ? ` — logged ${esc(t.dest.logged.label)} at ${hms(t.dest.logged.at)}${t.dest.delay != null ? ` (<b>${dlyText(t.dest.delay)}</b>)` : ''}` : ''}</td></tr>`);
			if (rows.length) out.push(`<table class="rp-kv">${rows.join('')}</table>`);
			if (t.tr.snaps.length)
				out.push(
					`<table><thead><tr><th>Captured (UK)</th><th>Booked</th><th>Feed said</th><th>Plat</th></tr></thead><tbody>${t.tr.snaps
						.map((s) => `<tr><td>${esc(dateTime(s.at))}</td><td>${esc(s.t)}</td><td>${esc(snapStatus(s).text)}</td><td>${esc(s.platform || '–')}</td></tr>`)
						.join('')}</tbody></table>`,
				);
		}
		out.push('</section>');
	}

	if (shop.log.length)
		out.push(
			`<section><h2>Timeline <small>UK time</small></h2><table><thead><tr><th>Time</th><th>Event</th><th>Note</th></tr></thead><tbody>${shop.log
				.map((e) => `<tr><td class="nw">${hms(e.at)}</td><td>${esc(e.label)}${e.ms != null ? ` <b>(${dur(e.ms)})</b>` : ''}</td><td>${esc(e.note)}</td></tr>`)
				.join('')}</tbody></table></section>`,
		);

	if (c.total) {
		out.push(`<section><h2>Checks</h2><p>${c.pass} pass · ${c.fail} fail · ${c.na} n/a · ${c.open} not marked${c.pct != null ? ` · <b>${c.pct}%</b> of scored items passed` : ''}</p>`);
		for (const s of shop.checks) {
			if (!s.items.length) continue;
			out.push(`<h3>${esc(s.title)}</h3><table><tbody>${s.items.map((i) => `<tr class="r-${i.res || 'none'}"><td>${esc(i.text)}</td><td class="nw"><b>${res(i.res)}</b></td><td>${esc(i.note)}</td></tr>`).join('')}</tbody></table>`);
		}
		out.push('</section>');
	}

	if (shop.expenses.length)
		out.push(
			`<section><h2>Costs</h2><table><tbody>${shop.expenses.map((e) => `<tr><td>${esc(e.label)}${e.refund ? ' <small>reimbursable</small>' : ''}</td><td class="nw">${money(e.amount)}</td><td>${esc(e.note)}</td></tr>`).join('')}<tr><td><b>Total</b></td><td class="nw"><b>${money(k.spent)}</b></td><td>${shop.budget != null ? `Budget ${money(shop.budget)}` : ''}</td></tr></tbody></table></section>`,
		);

	if (withPhotos && photos.length)
		out.push(`<section><h2>Photos</h2><div class="rp-photos">${photos.map(({ p, url }) => `<figure><img src="${url}" alt="${esc(p.caption || p.tag)}" /><figcaption>${esc(p.tag)}${p.caption ? ` — ${esc(p.caption)}` : ''} <small>${esc(hms(p.at))}</small></figcaption></figure>`).join('')}</div></section>`);

	if (shop.notes) out.push(`<section><h2>Comments</h2><p class="rp-pre">${esc(shop.notes)}</p></section>`);
	return `<article class="rl-report">${out.join('')}</article>`;
}

export const REPORT_CSS = `
body{font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;background:#fff;margin:0;padding:24px;max-width:860px;margin-inline:auto}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:26px 0 8px;border-bottom:2px solid #111;padding-bottom:4px}h3{font-size:15px;margin:16px 0 6px}
h2 small{font-weight:400;color:#555;font-size:13px}p{margin:4px 0}.rp-pre{white-space:pre-wrap}
table{width:100%;border-collapse:collapse;margin:6px 0 12px;font-size:14px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top}
thead th{background:#f2f2f2}.rp-kv th{width:34%;background:none;font-weight:600}.nw{white-space:nowrap}
.r-fail td{background:#fdeaea}.r-pass td:nth-child(2){color:#17703f}.r-fail td:nth-child(2){color:#b3201f}
.rp-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.rp-photos img{width:100%;height:auto;border-radius:6px}.rp-photos figcaption{font-size:12px;color:#444}
@media print{body{padding:0}h2{break-after:avoid}table,figure{break-inside:avoid}}`;

export function reportDocument(shop: Shop, photos: { p: Photo; url: string }[]): string {
	return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(shop.title)}</title><style>${REPORT_CSS}</style></head><body>${reportHTML(shop, photos)}</body></html>`;
}
