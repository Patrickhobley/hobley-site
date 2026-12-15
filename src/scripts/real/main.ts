// /real: live trains and a notebook for mystery shops. Everything about a shop stays in this browser.
import { $, hms } from './util';
import { activeShop, get, save } from './store';
import { mountLive, unmountLive } from './live';
import { mountShop, mountShopList, unmountShops } from './shops';
import { mountTools } from './tools';

const root = document.getElementById('real')!;
root.innerHTML = `
	<header class="rl-top">
		<div class="rl-brand"><h1>Real</h1><p>Live trains and a notebook for mystery shops</p></div>
		<div class="rl-clock" aria-label="UK time"><b id="rl-clock">${hms(Date.now())}</b><small>UK time</small></div>
	</header>
	<nav class="rl-tabs main" aria-label="Sections">
		<a href="#/live" data-t="live">Live</a>
		<a href="#/shops" data-t="shops">Shops</a>
		<a href="#/tools" data-t="tools">Tools</a>
	</nav>
	<div id="rl-active" class="rl-active"></div>
	<div id="rl-view"></div>`;

const view = $('#rl-view', root);
let cleanup = () => {};

function activeBar(section: string) {
	const s = activeShop();
	const bar = $('#rl-active', root);
	if (!s || (section === 'shop' && location.hash.startsWith(`#/shop/${s.id}`))) return (bar.hidden = true), (bar.innerHTML = '');
	bar.hidden = false;
	bar.innerHTML = `<span>Shop: <a href="#/shop/${s.id}">${s.title.replace(/[<>&"]/g, '')}</a></span><span><a href="#/shop/${s.id}/log">Open log</a><button type="button" id="rl-unset" aria-label="Stop using this shop">×</button></span>`;
	$('#rl-unset', bar).addEventListener('click', () => ((get().active = ''), save(), activeBar(section)));
}

function route() {
	cleanup();
	const raw = location.hash.replace(/^#/, '') || '/live';
	const [path, qs = ''] = raw.split('?');
	const parts = path.split('/').filter(Boolean);
	const section = parts[0] || 'live';
	const host = document.createElement('div');
	view.replaceChildren(host);
	root.querySelectorAll<HTMLAnchorElement>('.rl-tabs.main a').forEach((a) => {
		const on = a.dataset.t === (section === 'shop' ? 'shops' : section);
		on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
	});
	cleanup = () => (unmountLive(), unmountShops());
	if (section === 'shops') mountShopList(host);
	else if (section === 'shop') mountShop(host, parts[1] ?? '', parts[2] ?? 'overview');
	else if (section === 'tools') mountTools(host);
	else mountLive(host, new URLSearchParams(qs));
	activeBar(section);
	document.title = `Real | ${section === 'shops' ? 'Shops' : section === 'shop' ? activeShop()?.title ?? 'Shop' : section === 'tools' ? 'Tools' : 'Live trains'}`;
}

window.addEventListener('hashchange', () => (route(), window.scrollTo(0, 0)));
setInterval(() => {
	const c = document.getElementById('rl-clock');
	if (c) c.textContent = hms(Date.now());
}, 1000);
route();

// Work with no signal once it has loaded once. Only in the real build, so editing stays simple.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/real/sw.js', { scope: '/real/' }).catch(() => {});

