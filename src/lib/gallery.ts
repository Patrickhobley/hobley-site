import { getCollection } from "astro:content";

export interface Photo {
	id: string;
	title: string;
	caption: string;
	alt: string;
	image: string;
	thumb: string;
	width: number;
	height: number;
	ratio: number;
	date: Date | null;
	/** Display date such as "15 Aug 2026" */
	when: string;
	hashtags: string[];
	collection: string;
	section: string;
}

export interface Section {
	name: string;
	photos: Photo[];
}

export interface Collection {
	slug: string;
	title: string;
	blurb: string;
	/** "Aug 2026" or "Jul to Aug 2026" */
	span: string;
	cover: Photo;
	photos: Photo[];
	sections: Section[];
}

// The gallery's collections. A photo belongs to the first one whose tag it carries;
// anything else lands in "Press and events".
const DEFS = [
	{ slug: "vco", tag: "vco", title: "VCO 2026", blurb: "Vegan Camp Out 2026: the big top, the talks and the sets, from JME to Moby.", cover: "vco-2026-jme-jump" },
	{ slug: "gvs", tag: "gvs", title: "Good Vibrations", blurb: "Good Vibrations Society: singers, players and crowds at golden hour and after dark.", cover: "gvs-2026-crowd-joy" },
	{ slug: "itw", tag: "itw", title: "Into the Wild", blurb: "Into the Wild: acoustic sets, tent stages and weather you only get at a festival.", cover: "itw-big-top-crowd" },
	{ slug: "jso", tag: "jso", title: "Just Stop Oil", blurb: "Just Stop Oil: supporters, signs and the police line.", cover: "jso-placard" },
	{ slug: "press", tag: "", title: "Press and events", blurb: "Press work and one-off events, including Euro 2020 and DnB Dom.", cover: "euro-2020-flares" },
] as const;

// VCO photos are grouped by artist, the same way the VCO download page is.
// "Around the festival" comes first, then the artists A to Z.
const AROUND = "Around the festival";
const ARTISTS: [RegExp, string][] = [
	[/^vco-2026-akala/, "Akala"],
	[/^vco-2026-earthling-ed/, "Earthling Ed"],
	[/^vco-2026-feldi/, "Feldi"],
	[/^vco-2026-george-monbiot/, "George Monbiot"],
	[/^vco-2026-high-contrast/, "High Contrast"],
	[/^vco-2026-jme/, "JME"],
	[/^vco-2026-kiri-pritchard/, "Kiri Pritchard-McLean"],
	[/^vco-2026-macka-b/, "Macka B"],
	[/^vco-2026-mcdermott/, "McDermott & North"],
	[/^vco-2026-mike-the-vegan/, "Mike the Vegan"],
	[/^vco-2026-moby/, "Moby"],
	[/^vco-2026-taylor-t/, "Taylor T"],
];

const fmt = (d: Date | null, opts: Intl.DateTimeFormatOptions) =>
	d ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(d) : "";

const hashtag = (title: string) => "#" + title.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function getGallery() {
	const [entries, tagEntries] = await Promise.all([getCollection("gallery"), getCollection("tags")]);
	const tagTitles = new Map(tagEntries.map((t) => [t.id, t.data.title]));

	const photos: Photo[] = entries
		.filter((e) => e.data.kind === "image" && e.data.image)
		.map((e) => {
			const d = e.data;
			const width = d.width ?? 2000;
			const height = d.height ?? 1333;
			const def = DEFS.find((c) => c.tag && d.tags.includes(c.tag)) ?? DEFS[DEFS.length - 1];
			const section = def.slug === "vco" ? (ARTISTS.find(([re]) => re.test(e.id))?.[1] ?? AROUND) : "All photos";
			return {
				id: e.id,
				title: d.title,
				caption: d.caption ?? "",
				alt: d.alt || d.title,
				image: d.image!,
				thumb: d.thumb || d.image!,
				width,
				height,
				ratio: Math.round((width / height) * 1000) / 1000,
				date: d.date ?? null,
				when: fmt(d.date ?? null, { day: "numeric", month: "short", year: "numeric" }),
				hashtags: d.tags.map((t) => hashtag(tagTitles.get(t) ?? t)),
				collection: def.slug,
				section,
			};
		});

	const newest = (a: Photo, b: Photo) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);

	const collections: Collection[] = DEFS.map((def) => {
		const list = photos.filter((p) => p.collection === def.slug).sort(newest);
		const names = [...new Set(list.map((p) => p.section))].sort(
			(a, b) => Number(b === AROUND) - Number(a === AROUND) || a.localeCompare(b),
		);
		const first = list.map((p) => p.date).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime());
		const lo = first[0] ?? null;
		const hi = first[first.length - 1] ?? null;
		const a = fmt(lo, { month: "short", year: "numeric" });
		const b = fmt(hi, { month: "short", year: "numeric" });
		return {
			slug: def.slug,
			title: def.title,
			blurb: def.blurb,
			span: a === b ? a : `${fmt(lo, { month: "short" })} to ${b}`,
			cover: list.find((p) => p.id === def.cover) ?? list[0],
			photos: list,
			sections: names.map((name) => ({ name, photos: list.filter((p) => p.section === name) })),
		};
	}).filter((c) => c.photos.length > 0);

	// Feed order: Vegan Camp Out first, then everything else newest first.
	const feed = [...photos].sort(
		(a, b) => Number(b.collection === "vco") - Number(a.collection === "vco") || newest(a, b),
	);

	return { collections, feed, total: photos.length };
}
