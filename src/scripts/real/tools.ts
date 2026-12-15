// Tools: backup and restore, and keeping the browser from throwing your shops away.
import { $, dateTime, download, isoDay } from './util';
import { allPhotos, blobToDataUrl, dataUrlToBlob, get, putPhoto, replaceState, type Shop, type State } from './store';
import { toast } from './ui';

export function mountTools(el: HTMLElement) {
	const shops = get().shops.length;
	el.innerHTML = `<section class="rl-tools">
		<div class="rl-head"><h2>Tools</h2></div>
		<div class="rl-card plain">
			<h3>Back up your shops</h3>
			<p>Shops, logs, checks and photos are saved <b>on this device only</b>, so nothing about an assignment is on a server. That also means clearing the browser's data would lose them, so save a backup file now and then.</p>
			<div class="rl-btns"><button type="button" class="rl-btn primary" id="tl-export">Save backup (${shops} shop${shops === 1 ? '' : 's'})</button>
			<label class="rl-btn rl-file">Restore from backup<input type="file" accept="application/json,.json" hidden id="tl-import" /></label></div>
			<p class="rl-sub" id="tl-msg" role="status"></p>
		</div>
		<div class="rl-card plain">
			<h3>Keep it on this phone</h3>
			<p id="tl-persist">Checking…</p>
			<p class="rl-sub" id="tl-usage"></p>
			<p>For use on the platform and on trains, add this page to your Home Screen. Once it has loaded, your shops, log and checklists work with no signal. Live times need a connection.</p>
		</div>
		<div class="rl-card plain">
			<h3>Good to know</h3>
			<ul class="rl-plain">
				<li>All times are UK time, from this device's clock. Check it is set to update automatically.</li>
				<li>The train feed is the same one station screens use. It can be a minute or two behind, and a train with no report shows as on time, so your own logged times and photos are the evidence.</li>
				<li>Only station codes and times go to the server to fetch trains.</li>
			</ul>
			<p class="rl-fine">Train data: National Rail Enquiries (Darwin) via the Rail Data Marketplace. Station list: <a href="https://github.com/davwheat/uk-railway-stations" rel="noopener">uk-railway-stations</a> by David Wheatley, under the Open Database Licence. Personal project, not an official service and not connected to Real Time Trains.</p>
		</div>
	</section>`;

	const msg = (t: string) => ($('#tl-msg', el).textContent = t);

	$('#tl-export', el).addEventListener('click', async () => {
		msg('Gathering photos…');
		const photos = await Promise.all((await allPhotos()).map(async (p) => ({ ...p, blob: await blobToDataUrl(p.blob) })));
		const file = { app: 'real', v: 1, exported: Date.now(), state: get(), photos };
		download(`real backup ${isoDay()}.json`, JSON.stringify(file), 'application/json');
		msg(`Saved ${get().shops.length} shop${get().shops.length === 1 ? '' : 's'} and ${photos.length} photo${photos.length === 1 ? '' : 's'} at ${dateTime(Date.now())}.`);
	});

	$<HTMLInputElement>('#tl-import', el).addEventListener('change', async (e) => {
		const input = e.target as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		try {
			const file = JSON.parse(await f.text());
			if (file?.app !== 'real' || !Array.isArray(file.state?.shops)) throw new Error('That does not look like a Real backup.');
			const inc: State = file.state;
			const cur = get();
			const byId = new Map<string, Shop>(cur.shops.map((s) => [s.id, s]));
			let added = 0;
			let updated = 0;
			for (const s of inc.shops) {
				const mine = byId.get(s.id);
				if (!mine) (byId.set(s.id, s), added++);
				else if ((s.updated ?? 0) > (mine.updated ?? 0)) (byId.set(s.id, s), updated++);
			}
			replaceState({ ...cur, shops: [...byId.values()].sort((a, b) => b.created - a.created), recent: [...new Set([...cur.recent, ...(inc.recent ?? [])])].slice(0, 8) });
			for (const p of file.photos ?? []) await putPhoto({ ...p, blob: await dataUrlToBlob(p.blob) });
			msg(`Restored: ${added} new shop${added === 1 ? '' : 's'}, ${updated} updated, ${(file.photos ?? []).length} photo${(file.photos ?? []).length === 1 ? '' : 's'}. Newer copies on this device were kept.`);
			toast('Backup restored');
		} catch (err: any) {
			msg(err?.message || 'Could not read that file.');
		}
	});

	(async () => {
		const p = $('#tl-persist', el);
		try {
			let ok = (await navigator.storage?.persisted?.()) ?? false;
			if (!ok && navigator.storage?.persist) ok = await navigator.storage.persist();
			p.innerHTML = ok ? 'This browser has agreed to keep your shops, even when it is short of space.' : 'This browser has not promised to keep your shops. Adding this page to your Home Screen usually helps, and so does a backup.';
			const est = await navigator.storage?.estimate?.();
			if (est?.usage != null) $('#tl-usage', el).textContent = `Using ${(est.usage / 1048576).toFixed(1)} MB of this device's storage for Real.`;
		} catch {
			p.textContent = 'Could not check this browser’s storage settings.';
		}
	})();
}

