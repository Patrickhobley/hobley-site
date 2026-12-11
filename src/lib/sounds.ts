// Stream soundboard: visitors press a button or type a message on /sounds, and the overlay (/alerts) plays it.
import { sha256Hex } from "./auth";
import { cleanText } from "./donations";

export const SOUNDS = [
	{ id: "airhorn", label: "Air horn", emoji: "📣" },
	{ id: "vineboom", label: "Vine boom", emoji: "💥" },
	{ id: "metalpipe", label: "Metal pipe", emoji: "🔩" },
	{ id: "sadviolin", label: "Sad violin", emoji: "🎻" },
	{ id: "scream", label: "Scream", emoji: "😱" },
	{ id: "suspense", label: "Suspense", emoji: "🕵️" },
	{ id: "anime", label: "Anime sparkle", emoji: "✨" },
	{ id: "whoosh", label: "Whoosh", emoji: "🌬️" },
	{ id: "thud", label: "Thud", emoji: "🪨" },
	{ id: "chaching", label: "Cha-ching", emoji: "💰" },
	{ id: "error", label: "Error", emoji: "⚠️" },
	{ id: "pop", label: "Pop", emoji: "🫧" },
	{ id: "bonk", label: "Bonk", emoji: "🔨" },
	{ id: "bruhdrop", label: "Bruh drop", emoji: "😐" },
	{ id: "sadtrombone", label: "Sad trombone", emoji: "🎺" },
	{ id: "dundundun", label: "Dun dun dun", emoji: "😨" },
	{ id: "tada", label: "Ta-da!", emoji: "🎉" },
	{ id: "wrong", label: "Wrong buzzer", emoji: "❌" },
	{ id: "correct", label: "Correct", emoji: "✅" },
	{ id: "crickets", label: "Crickets", emoji: "🦗" },
	{ id: "rimshot", label: "Ba dum tss", emoji: "🥁" },
	{ id: "drumroll", label: "Drum roll", emoji: "🪘" },
	{ id: "applause", label: "Applause", emoji: "👏" },
	{ id: "rewind", label: "Rewind", emoji: "⏪" },
	{ id: "scratch", label: "Record scratch", emoji: "💿" },
	{ id: "bassdrop", label: "Bass drop", emoji: "🔊" },
	{ id: "explosion", label: "Explosion", emoji: "🧨" },
	{ id: "hitmarker", label: "Hitmarker", emoji: "🎯" },
	{ id: "laser", label: "Laser", emoji: "🔫" },
	{ id: "siren", label: "Siren", emoji: "🚨" },
	{ id: "boing", label: "Boing", emoji: "🌀" },
	{ id: "slidewhistle", label: "Slide whistle", emoji: "🛝" },
	{ id: "fart", label: "Fart", emoji: "💨" },
	{ id: "gong", label: "Gong", emoji: "🔔" },
	{ id: "bleep", label: "Censor bleep", emoji: "🤬" },
	{ id: "heartbeat", label: "Heartbeat", emoji: "💓" },
	{ id: "coin", label: "Coin", emoji: "🪙" },
	{ id: "powerup", label: "Power up", emoji: "🍄" },
	{ id: "gameover", label: "Game over", emoji: "👾" },
	{ id: "ding", label: "Ding!", emoji: "🛎️" },
] as const;

// Spoken one-liners, sent through the text-to-speech voice.
export const VOICE_MEMES = [
	"Bruh.",
	"Emotional damage!",
	"Oh no. Anyway.",
	"Let him cook.",
	"Skill issue.",
	"It's giving main character.",
	"No way!",
	"Sheesh!",
	"We're so back.",
	"Absolute cinema.",
	"Nah, I'd win.",
	"Touch grass.",
	"Oof.",
	"Huh?",
	"What are those?",
	"Nope.",
	"It's over.",
	"Oh hell nah.",
	"Ayo?",
	"Mission failed. We'll get them next time.",
	"Sus.",
	"Okay, I'm done.",
];

// Deepgram Aura voices on Workers AI (British: helios, athena, angus is Irish).
export const VOICES = [
	{ id: "helios", label: "Helios (UK man)" },
	{ id: "athena", label: "Athena (UK woman)" },
	{ id: "angus", label: "Angus (Irish man)" },
	{ id: "orion", label: "Orion (US man)" },
	{ id: "arcas", label: "Arcas (US man)" },
	{ id: "orpheus", label: "Orpheus (US man)" },
	{ id: "perseus", label: "Perseus (US man)" },
	{ id: "zeus", label: "Zeus (US man)" },
	{ id: "asteria", label: "Asteria (US woman)" },
	{ id: "luna", label: "Luna (US woman)" },
	{ id: "stella", label: "Stella (US woman)" },
	{ id: "hera", label: "Hera (US woman)" },
];
export const VOICE_IDS = VOICES.map((v) => v.id);

export const VOICE_FX_LIST = [
	{ id: "normal", label: "Normal" },
	{ id: "chipmunk", label: "Chipmunk" },
	{ id: "demon", label: "Demon" },
	{ id: "robot", label: "Robot" },
	{ id: "alien", label: "Alien" },
	{ id: "radio", label: "Walkie-talkie" },
	{ id: "echo", label: "Echo" },
	{ id: "slowmo", label: "Slow-mo" },
];
const FX_IDS = VOICE_FX_LIST.map((f) => f.id);

// Ready-made original characters: a voice plus an effect.
export const CHARACTERS = [
	{ label: "Movie trailer guy", voice: "zeus", fx: "slowmo" },
	{ label: "Tough guy", voice: "orion", fx: "demon" },
	{ label: "Sports announcer", voice: "perseus", fx: "echo" },
	{ label: "Old wizard", voice: "angus", fx: "slowmo" },
	{ label: "Space pilot", voice: "athena", fx: "radio" },
	{ label: "Tiny gremlin", voice: "luna", fx: "chipmunk" },
	{ label: "Evil robot", voice: "helios", fx: "robot" },
	{ label: "Martian", voice: "stella", fx: "alien" },
];

export const SOUND_IDS: string[] = SOUNDS.map((s) => s.id);
export const MAX_TTS = 120;

const HOURLY_LIMIT = 120; // per visitor, so one person can't run up the voice bill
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
	// Columns added for spoken messages (ignore "duplicate column" once they exist)
	for (const col of ["text TEXT", "voice TEXT", "fx TEXT"]) {
		try {
			await db.prepare(`ALTER TABLE sound_events ADD COLUMN ${col}`).run();
		} catch {}
	}
	ready = true;
}

export type SoundRequest = { sound?: string; text?: string; voice?: string; fx?: string; voiceNote?: boolean };

export const MAX_NOTE_SECONDS = 15;
export const MAX_NOTE_BYTES = 400_000;

/** Queues one sound or spoken message. Returns an error message and wait time if the visitor is over the limit. */
export async function queueSound(db: any, req: SoundRequest, ip: string, salt: string) {
	const isTts = typeof req.text === "string";
	let sound = "tts";
	let text: string | null = null;
	let voice: string | null = null;
	let fx: string | null = null;
	if (req.voiceNote) {
		sound = "voice";
	} else if (isTts) {
		text = cleanText(req.text, MAX_TTS);
		if (!text) return { ok: false as const, status: 400, error: "Type something to say.", wait: 0 };
		voice = VOICE_IDS.includes(req.voice || "") ? req.voice! : "helios";
		fx = FX_IDS.includes(req.fx || "") ? req.fx! : "normal";
	} else {
		sound = String(req.sound || "");
		if (!SOUND_IDS.includes(sound)) return { ok: false as const, status: 400, error: "Unknown sound.", wait: 0 };
	}

	await ensureSoundTable(db);
	const now = Date.now();
	const who = (await sha256Hex(`${salt}:${ip}`)).slice(0, 24); // visitors are stored as a hash, not an address

	await db.prepare("DELETE FROM sound_events WHERE created_at < ?").bind(now - 24 * 3600_000).run();

	const hour: any = await db.prepare("SELECT COUNT(*) AS n FROM sound_events WHERE who = ? AND created_at > ?").bind(who, now - 3600_000).first();
	if ((hour?.n ?? 0) >= HOURLY_LIMIT) {
		return { ok: false as const, status: 429, error: "That's plenty for now. Try again later.", wait: 600 };
	}
	const waiting: any = await db.prepare("SELECT COUNT(*) AS n FROM sound_events WHERE played_at IS NULL").first();
	if ((waiting?.n ?? 0) >= MAX_WAITING) {
		return { ok: false as const, status: 429, error: "The stream is busy. Try again in a moment.", wait: 10 };
	}
	const id = crypto.randomUUID();
	await db
		.prepare("INSERT INTO sound_events (id, sound, who, created_at, text, voice, fx) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.bind(id, sound, who, now, text, voice, fx)
		.run();
	return { ok: true as const, wait: 0, id };
}
