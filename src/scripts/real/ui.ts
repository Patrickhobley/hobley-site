// Shared bits of interface: toasts, small forms in a dialog, and the station search box.
import { esc, POPULAR, stationList, type Station } from './util';
import { activeShop, get, newShop, save, shopById, type Shop } from './store';

let toastTimer = 0;
export function toast(msg: string) {
	let t = document.getElementById('rl-toast');
	if (!t) {
		t = document.createElement('div');
		t.id = 'rl-toast';
		t.setAttribute('role', 'status');
		document.body.append(t);
	}
	t.textContent = msg;
	t.classList.add('on');
	clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => t!.classList.remove('on'), 2600);
}

export interface Field {
	name: string;
	label: string;
	type?: 'text' | 'number' | 'date' | 'time' | 'select' | 'textarea';
	value?: string | number | null;
	options?: [string, string][];
	required?: boolean;
	placeholder?: string;
	step?: string;
}

/** A small form in a dialog. Resolves with the answers, or null if cancelled. */
export function ask(title: string, fields: Field[], ok = 'Save', intro = ''): Promise<Record<string, string> | null> {
	return new Promise((resolve) => {
		const d = document.createElement('dialog');
		d.className = 'rl-dialog';
		const input = (f: Field) => {
			const v = f.value ?? '';
			const common = `name="${f.name}" ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}`;
			if (f.type === 'select') return `<select ${common}>${(f.options ?? []).map(([val, text]) => `<option value="${esc(val)}"${String(v) === val ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
			if (f.type === 'textarea') return `<textarea ${common} rows="3">${esc(v)}</textarea>`;
			const step = f.type === 'number' ? `inputmode="decimal" step="${f.step ?? 'any'}"` : f.step ? `step="${f.step}"` : '';
			return `<input type="${f.type ?? 'text'}" ${step} ${common} value="${esc(v)}" />`;
		};
		d.innerHTML = `<form method="dialog">
			<h3>${esc(title)}</h3>
			${intro ? `<p class="rl-dialog-intro">${esc(intro)}</p>` : ''}
			${fields.map((f) => `<label class="rl-f"><span>${esc(f.label)}</span>${input(f)}</label>`).join('')}
			<div class="rl-dialog-actions"><button type="button" class="rl-btn" data-cancel>Cancel</button><button type="submit" class="rl-btn primary">${esc(ok)}</button></div>
		</form>`;
		let answer: Record<string, string> | null = null;
		const form = d.querySelector('form')!;
		form.addEventListener('submit', (e) => {
			e.preventDefault();
			answer = Object.fromEntries(new FormData(form) as any) as Record<string, string>;
			d.close();
		});
		d.querySelector('[data-cancel]')!.addEventListener('click', () => d.close());
		d.addEventListener('close', () => (d.remove(), resolve(answer)));
		document.body.append(d);
		d.showModal();
		(d.querySelector('input,textarea,select') as HTMLElement | null)?.focus();
	});
}

/** Which shop is this for? Uses the active one, otherwise asks (or starts a new one). */
export async function pickShop(): Promise<Shop | null> {
	const act = activeShop();
	if (act) return act;
	const shops = get().shops;
	if (!shops.length) {
		const a = await ask('Start a shop for this', [{ name: 'title', label: 'Name it', required: true, placeholder: 'e.g. Southern Brighton to Victoria' }], 'Start shop');
		return a ? newShop({ title: a.title.trim() || 'New shop' }) : null;
	}
	const a = await ask(
		'Which shop is this for?',
		[{ name: 'shop', label: 'Shop', type: 'select', options: [...shops.map((s) => [s.id, s.title] as [string, string]), ['', 'Start a new shop…']] }],
		'Use this shop',
	);
	if (!a) return null;
	let s = shopById(a.shop);
	if (!s) {
		const n = await ask('New shop', [{ name: 'title', label: 'Name it', required: true }], 'Start shop');
		if (!n) return null;
		s = newShop({ title: n.title.trim() || 'New shop' });
	}
	get().active = s.id;
	save();
	return s;
}

/** Station search box: type a name or a three-letter code, pick from the list. */
export function attachPicker(input: HTMLInputElement, onPick: (s: Station) => void, opts: { clear?: boolean } = {}) {
	const wrap = input.parentElement!;
	const list = document.createElement('ul');
	list.className = 'rl-pick';
	list.id = `${input.id || 'pick'}-list`;
	list.hidden = true;
	list.setAttribute('role', 'listbox');
	wrap.append(list);
	input.setAttribute('role', 'combobox');
	input.setAttribute('aria-controls', list.id);
	input.setAttribute('aria-autocomplete', 'list');
	input.setAttribute('aria-expanded', 'false');
	input.autocomplete = 'off';
	input.spellcheck = false;

	let shown: Station[] = [];
	let active = -1;
	const close = () => {
		list.hidden = true;
		input.setAttribute('aria-expanded', 'false');
		active = -1;
	};
	const paint = () => [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
	const pick = (s: Station) => {
		close();
		input.value = opts.clear ? '' : s[1];
		onPick(s);
	};
	const open = () => {
		const t = input.value.trim().toLowerCase();
		if (!t) return close();
		const all = stationList();
		const code = all.filter((s) => s[0].toLowerCase() === t);
		const starts = all.filter((s) => !code.includes(s) && s[1].toLowerCase().startsWith(t)).sort((a, b) => Number(POPULAR.includes(b[0])) - Number(POPULAR.includes(a[0])));
		const has = all.filter((s) => !code.includes(s) && !starts.includes(s) && s[1].toLowerCase().includes(t));
		shown = [...code, ...starts, ...has].slice(0, 8);
		list.replaceChildren(
			...shown.map((s) => {
				const li = document.createElement('li');
				li.setAttribute('role', 'option');
				li.innerHTML = `<b>${esc(s[1])}</b><span>${s[0]}</span>`;
				li.addEventListener('mousedown', (e) => (e.preventDefault(), pick(s)));
				return li;
			}),
		);
		list.hidden = !shown.length;
		input.setAttribute('aria-expanded', String(!!shown.length));
		active = shown.length ? 0 : -1;
		paint();
	};
	input.addEventListener('input', open);
	input.addEventListener('focus', () => input.select());
	input.addEventListener('blur', () => setTimeout(close, 120));
	input.addEventListener('keydown', (e) => {
		if (list.hidden || !shown.length) return;
		if (e.key === 'ArrowDown') (e.preventDefault(), (active = (active + 1) % shown.length), paint());
		else if (e.key === 'ArrowUp') (e.preventDefault(), (active = (active - 1 + shown.length) % shown.length), paint());
		else if (e.key === 'Enter' && active >= 0) (e.preventDefault(), pick(shown[active]));
		else if (e.key === 'Escape') close();
	});
}

/** Turn whatever is in a station box into a station: a code, an exact name, or the first match. */
export function resolveStation(text: string): Station | undefined {
	const t = text.trim().toLowerCase();
	if (!t) return undefined;
	const all = stationList();
	return all.find((s) => s[0].toLowerCase() === t) ?? all.find((s) => s[1].toLowerCase() === t) ?? all.find((s) => s[1].toLowerCase().startsWith(t));
}
