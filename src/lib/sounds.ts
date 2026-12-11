// Stream soundboard: visitors press a button on /sounds, and the OBS overlay (/alerts) plays it.
import { sha256Hex } from "./auth";

export const SOUNDS = [
	{ id: "airhorn", label: "Air horn", emoji: "📣" },
	{ id: "rewind", label: "Rewind", emoji: "⏪" },
	{ id: "applause", label: "Applause", emoji: "👏" },
	{ id: "laser", label: "Laser", emoji: "🔫" },
	{ id: "siren", label: "Siren", emoji: "🚨" },
	{ id: "drumroll", label: "Drum roll", emoji: "🥁" },
	{ id: "bassdrop", label: "Bass drop", emoji: "🔊" },
	{ id: "ding", label: "Ding!", emoji: "🔔" },
] as const;

export const SOUND_IDS: string[] = SOUNDS.map((s) => s.id);

const COOLDOWN_MS = 8_000; // one press per visitor every 8 seconds
const HOURLY_LIMIT = 30; // per visitor
const MAX_WAITING = 12; // total queue length, so a crowd can't bury the stream

let ready = false;
export async function ensureSoundTable(db: any) {
	if (ready) return;
	await db
		.prepare(
			`CREATE TABLE IF NOT EXISTS sound_events (
				id TEXT PRIMARY KEY,
				sound TEXT NOT NULL,
				who TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				played_at INTEGER
			)`,
		)
		.run();
	await db.prepare("CREATE INDEX IF NOT EXISTS sound_queue ON sound_events (played_at, created_at)").run();
	ready = true;
}

/** Queues one sound. Returns an error message and wait time if the visitor is going too fast. */
export async function queueSound(db: any, sound: string, ip: string, salt: string) {
	await ensureSoundTable(db);
	const now = Date.now();
	const who = (await sha256Hex(`${salt}:${ip}`)).slice(0, 24); // visitors are stored as a hash, not an address

	await db.prepare("DELETE FROM sound_events WHERE created_at < ?").bind(now - 24 * 3600_000).run();

	const last: any = await db.prepare("SELECT MAX(created_at) AS t FROM sound_events WHERE who = ?").bind(who).first();
	if (last?.t && now - last.t < COOLDOWN_MS) {
		return { ok: false as const, status: 429, error: "Easy! Wait a few seconds.", wait: Math.ceil((COOLDOWN_MS - (now - last.t)) / 1000) };
	}
	const hour: any = await db.prepare("SELECT COUNT(*) AS n FROM sound_events WHERE who = ? AND created_at > ?").bind(who, now - 3600_000).first();
	if ((hour?.n ?? 0) >= HOURLY_LIMIT) {
		return { ok: false as const, status: 429, error: "That's plenty for now. Try again later.", wait: 600 };
	}
	const waiting: any = await db.prepare("SELECT COUNT(*) AS n FROM sound_events WHERE played_at IS NULL").first();
	if ((waiting?.n ?? 0) >= MAX_WAITING) {
		return { ok: false as const, status: 429, error: "The stream is busy. Try again in a moment.", wait: 10 };
	}
	await db
		.prepare("INSERT INTO sound_events (id, sound, who, created_at) VALUES (?, ?, ?, ?)")
		.bind(crypto.randomUUID(), sound, who, now)
		.run();
	return { ok: true as const, wait: COOLDOWN_MS / 1000 };
}
