// Instagram-style stories for the highlight circles. Tap right or left to move, hold to pause,
// swipe down to close. Each collection plays in turn and the ring goes grey once it has been seen.
interface Slide { src: string; full: string; title: string; caption: string; when: string }
interface Story { title: string; href: string; cover: string; count: number; slides: Slide[] }

export function initStories() {
	const dlg = document.getElementById('stories') as HTMLDialogElement | null;
	const raw = document.getElementById('stories-data')?.textContent;
	if (!dlg || !raw) return;
	const data: Record<string, Story> = JSON.parse(raw);
	const order = Object.keys(data);
	const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
	const bars = $('st-bars');
	const img = $<HTMLImageElement>('st-img');
	const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

	let seen = new Set<string>();
	try {
		seen = new Set(JSON.parse(localStorage.getItem('hobley:seen') || '[]'));
	} catch {}
	const paintSeen = () =>
		document.querySelectorAll<HTMLElement>('[data-story]').forEach((a) => a.classList.toggle('seen', seen.has(a.dataset.story!)));
	paintSeen();
	const markSeen = (slug: string) => {
		seen.add(slug);
		try {
			localStorage.setItem('hobley:seen', JSON.stringify([...seen]));
		} catch {}
		paintSeen();
	};

	let slug = '';
	let at = 0;
	let token = 0;

	const show = (i: number): void => {
		const story = data[slug];
		if (i < 0) {
			// Back past the first photo: previous collection, or restart this one.
			const prev = order.indexOf(slug) - 1;
			return prev >= 0 ? open(order[prev], 'last') : show(0);
		}
		if (i >= story.slides.length) {
			const next = order.indexOf(slug) + 1;
			return next < order.length ? open(order[next]) : dlg.close();
		}
		at = i;
		const s = story.slides[i];
		const mine = ++token;
		[...bars.children].forEach((b, n) => {
			b.classList.remove('active', 'done');
			(b as HTMLElement).classList.toggle('done', n < i);
		});
		$('st-sub').textContent = `${story.title} · ${s.when}`;
		$('st-cap').textContent = s.caption ? `${s.title}. ${s.caption}` : s.title;
		$<HTMLAnchorElement>('st-more').textContent = `See all ${story.count} photos`;
		$('st-bg').style.backgroundImage = `url("${s.src}")`;
		img.alt = s.title;
		img.onload = () => {
			// The bar only starts filling once the photo is on screen.
			if (mine !== token) return;
			const bar = bars.children[i] as HTMLElement;
			bar.classList.add('active');
			if (calm) bar.classList.add('still');
		};
		img.src = s.src;
		const nxt = story.slides[i + 1];
		if (nxt) new Image().src = nxt.src;
	};

	function open(which: string, from: 'first' | 'last' = 'first') {
		slug = which;
		const story = data[slug];
		markSeen(slug);
		bars.replaceChildren(
			...story.slides.map(() => {
				const bar = document.createElement('span');
				bar.className = 'st-bar';
				bar.appendChild(document.createElement("i"));
				return bar;
			}),
		);
		$<HTMLAnchorElement>('st-more').href = story.href;
		if (!dlg!.open) dlg!.showModal();
		show(from === 'last' ? story.slides.length - 1 : 0);
	}

	bars.addEventListener('animationend', (e) => {
		if ((e.target as HTMLElement).closest('.st-bar')?.classList.contains('active')) show(at + 1);
	});

	// Tap a circle to watch; with scripts off the circle is still a link to the collection page.
	document.addEventListener('click', (e) => {
		const a = (e.target as HTMLElement).closest<HTMLElement>('[data-story]');
		if (!a || !data[a.dataset.story!]) return;
		e.preventDefault();
		open(a.dataset.story!);
	});

	// Press and hold anywhere on the photo to pause; a quick tap moves on.
	let downAt = 0;
	let held = false;
	const wrap = dlg.querySelector<HTMLElement>('.st-wrap')!;
	wrap.addEventListener('pointerdown', (e) => {
		if ((e.target as HTMLElement).closest('a, #st-close')) return;
		downAt = Date.now();
		held = false;
		dlg.classList.add('paused');
	});
	const release = () => {
		if (downAt && Date.now() - downAt > 250) held = true;
		downAt = 0;
		dlg.classList.remove('paused');
	};
	wrap.addEventListener('pointerup', release);
	wrap.addEventListener('pointercancel', release);
	wrap.addEventListener('pointerleave', release);
	$('st-prev').onclick = () => (held ? (held = false) : show(at - 1));
	$('st-next').onclick = () => (held ? (held = false) : show(at + 1));
	$('st-close').onclick = () => dlg.close();
	dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
	dlg.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowLeft') show(at - 1);
		if (e.key === 'ArrowRight') show(at + 1);
	});
	dlg.addEventListener('close', () => {
		token++;
		img.removeAttribute('src');
		dlg.classList.remove('paused');
	});
	let y0 = 0;
	dlg.addEventListener('touchstart', (e) => (y0 = e.touches[0].clientY), { passive: true });
	dlg.addEventListener('touchend', (e) => e.changedTouches[0].clientY - y0 > 110 && dlg.close());
}
