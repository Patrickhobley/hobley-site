// Meme sound effects made with the Web Audio API (no sound files to host or license).
// Used by the /alerts overlay to play them, and by /sounds so visitors can preview.

export type FxMap = Record<string, () => number>; // each returns how long it lasts in ms

export function makeFx(ctx: () => AudioContext, vol: () => number): FxMap {
	const out = () => {
		const c = ctx();
		const g = c.createGain();
		g.gain.value = vol();
		g.connect(c.destination);
		return g;
	};
	const now = () => ctx().currentTime;

	function tone(type: OscillatorType, f0: number, f1: number, start: number, dur: number, v: number, dest?: AudioNode) {
		const c = ctx();
		const o = c.createOscillator();
		const g = c.createGain();
		o.type = type;
		o.frequency.setValueAtTime(f0, start);
		if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), start + dur);
		g.gain.setValueAtTime(0, start);
		g.gain.linearRampToValueAtTime(v, start + 0.01);
		g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
		o.connect(g).connect(dest || out());
		o.start(start);
		o.stop(start + dur + 0.05);
	}
	function noise(start: number, dur: number, v: number, freq = 0, type: BiquadFilterType = 'bandpass', q = 1) {
		const c = ctx();
		const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
		const d = buf.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
		const src = c.createBufferSource();
		src.buffer = buf;
		const g = c.createGain();
		g.gain.setValueAtTime(v, start);
		g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
		let node: AudioNode = src;
		if (freq) {
			const f = c.createBiquadFilter();
			f.type = type;
			f.frequency.value = freq;
			f.Q.value = q;
			src.connect(f);
			node = f;
		}
		node.connect(g).connect(out());
		src.start(start);
	}
	const notes = (type: OscillatorType, seq: [number, number, number][], v = 0.15) => {
		const t = now();
		let end = 0;
		seq.forEach(([f, at, len]) => {
			tone(type, f, f, t + at, len, v);
			end = Math.max(end, at + len);
		});
		return end * 1000 + 200;
	};

	// Short synthetic reverb tail, made once
	let verb: ConvolverNode | null = null;
	const reverb = () => {
		const c = ctx();
		if (verb && verb.context === c) return verb;
		verb = c.createConvolver();
		const len = Math.floor(c.sampleRate * 2.2);
		const ir = c.createBuffer(2, len, c.sampleRate);
		for (let ch = 0; ch < 2; ch++) {
			const d = ir.getChannelData(ch);
			for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
		}
		verb.buffer = ir;
		verb.connect(out());
		return verb;
	};
	const wet = (amount: number) => {
		const g = ctx().createGain();
		g.gain.value = amount;
		g.connect(reverb());
		const both = ctx().createGain();
		both.connect(g);
		both.connect(out());
		return both;
	};

	return {
		airhorn() {
			const t = now();
			[0, 0.5, 0.75].forEach((o, i) => [466, 554, 698].forEach((f) => tone('sawtooth', f, f * 0.98, t + o, i === 2 ? 0.9 : 0.4, 0.1)));
			return 1800;
		},
		vineboom() {
			const t = now();
			const dest = wet(0.9);
			tone('sine', 110, 40, t, 1.8, 0.9, dest);
			tone('triangle', 220, 70, t, 0.9, 0.35, dest);
			[523, 741, 1046].forEach((f) => tone('sine', f, f * 0.97, t, 1.2, 0.05, dest)); // metallic ring
			noise(t, 0.08, 0.7, 180, 'lowpass');
			return 2400;
		},
		metalpipe() {
			const t = now();
			const dest = wet(0.6);
			[[431, 1], [1187, 0.6], [2310, 0.45], [3790, 0.3], [5120, 0.2]].forEach(([f, v], i) =>
				tone('triangle', f, f * 0.995, t + i * 0.002, 2.4 - i * 0.3, 0.18 * v, dest),
			);
			noise(t, 0.05, 0.8, 4000, 'highpass');
			// a little bounce
			[0.55, 0.85].forEach((o, j) => [431, 1187, 2310].forEach((f) => tone('triangle', f, f, t + o, 0.5, 0.06 / (j + 1), dest)));
			return 2600;
		},
		sadviolin() {
			const c = ctx();
			const t = now();
			const dest = wet(0.5);
			// slow descending minor line with vibrato
			[[659, 0, 0.7], [622, 0.7, 0.7], [587, 1.4, 0.7], [523, 2.1, 1.6]].forEach(([f, at, len]) => {
				const o = c.createOscillator();
				const vib = c.createOscillator();
				const vg = c.createGain();
				const g = c.createGain();
				const lp = c.createBiquadFilter();
				o.type = 'sawtooth';
				o.frequency.value = f;
				vib.frequency.value = 5.5;
				vg.gain.value = f * 0.012;
				vib.connect(vg).connect(o.frequency);
				lp.type = 'lowpass';
				lp.frequency.value = 2200;
				g.gain.setValueAtTime(0, t + at);
				g.gain.linearRampToValueAtTime(0.09, t + at + 0.25);
				g.gain.linearRampToValueAtTime(0.0001, t + at + len);
				o.connect(lp).connect(g).connect(dest);
				o.start(t + at);
				vib.start(t + at);
				o.stop(t + at + len + 0.05);
				vib.stop(t + at + len + 0.05);
			});
			return 4000;
		},
		scream() {
			const c = ctx();
			const t = now();
			const dest = wet(0.4);
			const o = c.createOscillator();
			const vib = c.createOscillator();
			const vg = c.createGain();
			const g = c.createGain();
			const bp = c.createBiquadFilter();
			o.type = 'sawtooth';
			o.frequency.setValueAtTime(500, t);
			o.frequency.linearRampToValueAtTime(900, t + 0.25);
			o.frequency.exponentialRampToValueAtTime(350, t + 1.1);
			vib.frequency.value = 7;
			vg.gain.value = 25;
			vib.connect(vg).connect(o.frequency);
			bp.type = 'bandpass';
			bp.frequency.value = 1200;
			bp.Q.value = 1.5;
			g.gain.setValueAtTime(0, t);
			g.gain.linearRampToValueAtTime(0.35, t + 0.08);
			g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
			o.connect(bp).connect(g).connect(dest);
			o.start(t);
			vib.start(t);
			o.stop(t + 1.3);
			vib.stop(t + 1.3);
			return 1800;
		},
		whoosh() {
			const c = ctx();
			const t = now();
			const buf = c.createBuffer(1, c.sampleRate, c.sampleRate);
			const d = buf.getChannelData(0);
			for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
			const src = c.createBufferSource();
			src.buffer = buf;
			const bp = c.createBiquadFilter();
			bp.type = 'bandpass';
			bp.Q.value = 2;
			bp.frequency.setValueAtTime(300, t);
			bp.frequency.exponentialRampToValueAtTime(3500, t + 0.35);
			bp.frequency.exponentialRampToValueAtTime(500, t + 0.7);
			const g = c.createGain();
			g.gain.setValueAtTime(0.0001, t);
			g.gain.exponentialRampToValueAtTime(0.8, t + 0.3);
			g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
			src.connect(bp).connect(g).connect(out());
			src.start(t);
			return 800;
		},
		chaching() {
			const t = now();
			noise(t, 0.08, 0.4, 3000);
			tone('square', 2093, 2093, t + 0.12, 0.08, 0.08);
			tone('sine', 2637, 2637, t + 0.2, 0.9, 0.15);
			tone('sine', 3136, 3136, t + 0.2, 0.9, 0.1);
			return 1200;
		},
		thud() {
			const t = now();
			tone('sine', 70, 30, t, 0.5, 0.9);
			noise(t, 0.1, 0.5, 200, 'lowpass');
			return 600;
		},
		suspense() {
			const t = now();
			const dest = wet(0.7);
			[[110, 0], [116.5, 0]].forEach(([f]) => tone('sawtooth', f, f, t, 3, 0.07, dest));
			for (let i = 0; i < 3; i++) tone('square', 1760 + i * 30, 1700, t + 0.2 + i * 0.25, 0.2, 0.05, dest);
			return 3200;
		},
		anime() {
			const t = now();
			const dest = wet(0.5);
			[1046, 1318, 1568, 2093, 2637].forEach((f, i) => tone('sine', f, f, t + i * 0.05, 0.9, 0.08, dest));
			return 1300;
		},
		error() {
			return notes('square', [[880, 0, 0.12], [660, 0.14, 0.25]], 0.12);
		},
		pop() {
			const t = now();
			tone('sine', 900, 200, t, 0.08, 0.5);
			return 200;
		},
		bruhdrop() {
			const t = now();
			tone('sawtooth', 160, 60, t, 0.7, 0.25);
			return 900;
		},
		bonk() {
			const t = now();
			tone('square', 900, 300, t, 0.12, 0.25);
			noise(t, 0.08, 0.5, 2500);
			tone('sine', 520, 500, t + 0.02, 0.5, 0.2);
			return 700;
		},
		rewind() {
			const t = now();
			tone('sawtooth', 2400, 150, t, 0.9, 0.12);
			noise(t, 0.9, 0.2, 3000);
			return 1100;
		},
		scratch() {
			const t = now();
			[0, 0.15, 0.3].forEach((o, i) => {
				noise(t + o, 0.12, 0.5, i % 2 ? 1800 : 900, 'bandpass', 3);
				tone('sawtooth', i % 2 ? 300 : 700, i % 2 ? 700 : 300, t + o, 0.12, 0.1);
			});
			return 600;
		},
		sadtrombone() {
			return notes('sawtooth', [[392, 0, 0.45], [370, 0.45, 0.45], [349, 0.9, 0.45], [330, 1.35, 1.2]], 0.12);
		},
		dundundun() {
			return notes('sawtooth', [[196, 0, 0.35], [185, 0.45, 0.35], [147, 0.9, 1.6]], 0.15);
		},
		tada() {
			return notes('square', [[523, 0, 0.12], [659, 0.12, 0.12], [784, 0.24, 0.12], [1047, 0.36, 0.8]], 0.1);
		},
		wrong() {
			const t = now();
			tone('square', 140, 140, t, 0.8, 0.18);
			tone('square', 147, 147, t, 0.8, 0.12);
			return 900;
		},
		correct() {
			return notes('sine', [[880, 0, 0.15], [1318, 0.12, 0.5]], 0.25);
		},
		ding() {
			const t = now();
			tone('sine', 1318, 1300, t, 1.2, 0.25);
			tone('sine', 2637, 2600, t, 0.8, 0.08);
			return 1400;
		},
		applause() {
			const t = now();
			for (let i = 0; i < 60; i++) noise(t + Math.random() * 2.4, 0.05 + Math.random() * 0.05, 0.4, 1500 + Math.random() * 3000);
			noise(t, 2.6, 0.12, 2500);
			return 2800;
		},
		crickets() {
			const t = now();
			for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) tone('sine', 4400, 4400, t + i * 0.45 + j * 0.035, 0.03, 0.08);
			return 2900;
		},
		laser() {
			const t = now();
			[0, 0.18, 0.36].forEach((o) => tone('square', 1800, 200, t + o, 0.15, 0.12));
			return 700;
		},
		hitmarker() {
			const t = now();
			noise(t, 0.05, 0.6, 5000, 'highpass');
			tone('square', 2200, 1800, t, 0.06, 0.15);
			return 300;
		},
		explosion() {
			const t = now();
			noise(t, 2.2, 0.9, 400, 'lowpass');
			tone('sine', 80, 25, t, 1.5, 0.7);
			return 2400;
		},
		siren() {
			const t = now();
			for (let i = 0; i < 4; i++) tone('sine', i % 2 ? 1000 : 600, i % 2 ? 600 : 1000, t + i * 0.5, 0.5, 0.2);
			return 2200;
		},
		drumroll() {
			const t = now();
			for (let i = 0; i < 40; i++) noise(t + i * 0.06, 0.05, 0.15 + i * 0.012, 400);
			noise(t + 2.5, 0.4, 0.6, 200);
			tone('sine', 120, 40, t + 2.5, 0.5, 0.4);
			return 3200;
		},
		rimshot() {
			const t = now();
			noise(t, 0.1, 0.5, 300);
			noise(t + 0.25, 0.08, 0.5, 300);
			noise(t + 0.5, 1.2, 0.35, 6000, 'highpass');
			tone('triangle', 330, 300, t + 0.5, 0.15, 0.3);
			return 1800;
		},
		bassdrop() {
			const t = now();
			tone('sine', 220, 28, t, 1.6, 0.6);
			tone('sine', 110, 30, t + 0.1, 1.5, 0.4);
			noise(t, 0.15, 0.3, 120);
			return 2000;
		},
		boing() {
			const c = ctx();
			const t = now();
			const o = c.createOscillator();
			const lfo = c.createOscillator();
			const lg = c.createGain();
			const g = c.createGain();
			o.type = 'triangle';
			o.frequency.value = 300;
			lfo.frequency.setValueAtTime(18, t);
			lfo.frequency.linearRampToValueAtTime(6, t + 0.8);
			lg.gain.value = 120;
			lfo.connect(lg).connect(o.frequency);
			g.gain.setValueAtTime(0.3, t);
			g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
			o.connect(g).connect(out());
			o.start(t);
			lfo.start(t);
			o.stop(t + 1);
			lfo.stop(t + 1);
			return 1000;
		},
		slidewhistle() {
			const t = now();
			tone('sine', 400, 1600, t, 0.6, 0.2);
			tone('sine', 1600, 300, t + 0.6, 0.6, 0.2);
			return 1300;
		},
		fart() {
			const c = ctx();
			const t = now();
			const o = c.createOscillator();
			const lfo = c.createOscillator();
			const lg = c.createGain();
			const g = c.createGain();
			const f = c.createBiquadFilter();
			o.type = 'sawtooth';
			o.frequency.setValueAtTime(110, t);
			o.frequency.exponentialRampToValueAtTime(60, t + 0.9);
			lfo.frequency.value = 28;
			lg.gain.value = 30;
			lfo.connect(lg).connect(o.frequency);
			f.type = 'lowpass';
			f.frequency.value = 500;
			g.gain.setValueAtTime(0.0001, t);
			g.gain.linearRampToValueAtTime(0.5, t + 0.05);
			g.gain.exponentialRampToValueAtTime(0.0001, t + 1);
			o.connect(f).connect(g).connect(out());
			o.start(t);
			lfo.start(t);
			o.stop(t + 1.05);
			lfo.stop(t + 1.05);
			return 1100;
		},
		gong() {
			const t = now();
			[110, 165, 220, 293, 377].forEach((f, i) => tone('sine', f, f * 0.99, t, 3.5 - i * 0.4, 0.15));
			noise(t, 0.2, 0.3, 800);
			return 3600;
		},
		bleep() {
			const t = now();
			tone('sine', 1000, 1000, t, 0.7, 0.25);
			return 800;
		},
		heartbeat() {
			const t = now();
			for (let i = 0; i < 4; i++) {
				tone('sine', 70, 40, t + i * 0.8, 0.15, 0.8);
				tone('sine', 60, 35, t + i * 0.8 + 0.22, 0.15, 0.6);
			}
			return 3300;
		},
		coin() {
			return notes('square', [[988, 0, 0.08], [1319, 0.08, 0.4]], 0.12);
		},
		powerup() {
			const seq: [number, number, number][] = [];
			[392, 494, 587, 784, 988, 1175].forEach((f, i) => seq.push([f, i * 0.07, 0.1]));
			return notes('square', seq, 0.1);
		},
		gameover() {
			return notes('square', [[523, 0, 0.25], [392, 0.3, 0.25], [330, 0.6, 0.25], [262, 0.9, 0.9]], 0.12);
		},
	};
}

// Voice effects applied to the spoken text-to-speech clip.
export const VOICE_FX = ['normal', 'chipmunk', 'demon', 'robot', 'alien', 'radio', 'echo', 'slowmo'] as const;

export function playVoice(c: AudioContext, buf: AudioBuffer, fx: string, volume: number): Promise<void> {
	return new Promise((resolve) => {
		const src = c.createBufferSource();
		src.buffer = buf;
		const master = c.createGain();
		master.gain.value = volume;
		master.connect(c.destination);
		let chainIn: AudioNode = master;
		const rates: Record<string, number> = { chipmunk: 1.6, demon: 0.65, alien: 1.25, slowmo: 0.75 };
		src.playbackRate.value = rates[fx] ?? 1;

		if (fx === 'robot' || fx === 'alien') {
			// ring modulation gives the metallic robot / alien sound
			const ring = c.createGain();
			ring.gain.value = 0;
			const osc = c.createOscillator();
			osc.frequency.value = fx === 'robot' ? 50 : 280;
			osc.connect(ring.gain);
			osc.start();
			ring.connect(master);
			chainIn = ring;
			src.addEventListener('ended', () => osc.stop());
		} else if (fx === 'radio') {
			const hp = c.createBiquadFilter();
			hp.type = 'highpass';
			hp.frequency.value = 600;
			const lp = c.createBiquadFilter();
			lp.type = 'lowpass';
			lp.frequency.value = 2800;
			const shaper = c.createWaveShaper();
			const curve = new Float32Array(256);
			for (let i = 0; i < 256; i++) {
				const x = (i / 128) - 1;
				curve[i] = Math.tanh(x * 4);
			}
			shaper.curve = curve;
			hp.connect(lp).connect(shaper).connect(master);
			chainIn = hp;
		} else if (fx === 'echo' || fx === 'demon') {
			const delay = c.createDelay(1);
			delay.delayTime.value = fx === 'echo' ? 0.28 : 0.09;
			const fb = c.createGain();
			fb.gain.value = fx === 'echo' ? 0.45 : 0.3;
			delay.connect(fb).connect(delay);
			delay.connect(master);
			src.connect(delay);
		}
		src.connect(chainIn);
		const longest = (buf.duration / src.playbackRate.value) * 1000 + (fx === 'echo' ? 1500 : 300);
		src.start();
		setTimeout(resolve, longest);
	});
}
