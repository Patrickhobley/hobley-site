// Full-screen viewer. Anything with data-view="<group>" opens it; prev, next, arrow keys and swipes
// move through that group's photos in page order.
export function initViewer() {
	const dlg = document.getElementById('viewer') as HTMLDialogElement | null;
	if (!dlg) return;
	const img = document.getElementById('v-img') as HTMLImageElement;
	const count = document.getElementById('v-count')!;
	const title = document.getElementById('v-title')!;
	const cap = document.getElementById('v-cap')!;

	let list: HTMLElement[] = [];
	let at = 0;

	const show = (i: number) => {
		at = (i + list.length) % list.length;
		const el = list[at];
		const d = el.dataset;
		count.textContent = `${d.label || 'Photos'} · ${at + 1} of ${list.length}`;
		title.textContent = d.title ?? '';
		cap.textContent = d.caption ?? '';
		img.alt = d.alt ?? '';
		// Show the small copy at once, then swap in the sharp one when it has loaded.
		img.src = d.thumb ?? d.full ?? '';
		const sharp = new Image();
		sharp.onload = () => list[at] === el && (img.src = sharp.src);
		sharp.src = d.full ?? '';
		for (const n of [at + 1, at - 1]) new Image().src = list[(n + list.length) % list.length].dataset.full ?? '';
	};

	const open = (trigger: HTMLElement) => {
		const group = trigger.dataset.view!;
		list = [...document.querySelectorAll<HTMLElement>(`[data-view="${group}"]`)].filter((el) => el.offsetParent !== null || el === trigger);
		show(Math.max(0, list.indexOf(trigger)));
		if (!dlg.open) dlg.showModal();
	};

	document.addEventListener('click', (e) => {
		const t = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
		if (t && !t.hasAttribute('data-no-open')) {
			e.preventDefault();
			open(t);
		}
	});

	document.getElementById('v-prev')!.onclick = () => show(at - 1);
	document.getElementById('v-next')!.onclick = () => show(at + 1);
	document.getElementById('v-close')!.onclick = () => dlg.close();
	dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
	dlg.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowLeft') show(at - 1);
		if (e.key === 'ArrowRight') show(at + 1);
	});
	dlg.addEventListener('close', () => (img.src = ''));

	let x0 = 0;
	let y0 = 0;
	dlg.addEventListener('touchstart', (e) => ((x0 = e.touches[0].clientX), (y0 = e.touches[0].clientY)), { passive: true });
	dlg.addEventListener('touchend', (e) => {
		const dx = e.changedTouches[0].clientX - x0;
		const dy = e.changedTouches[0].clientY - y0;
		if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) show(at + (dx < 0 ? 1 : -1));
		else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) dlg.close();
	});
}
