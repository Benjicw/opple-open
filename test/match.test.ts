import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMeasurementData } from 'lib/ble/lm3';
import {
	ASSUMED,
	bandsToXYZ,
	compare,
	type Display,
	deltaE00,
	deltaE76,
	exportState,
	type Hold,
	importState,
	lab,
	looksLike,
	type MatchState,
	MISREAD_DUV,
	OTHER_LIGHT,
	otherLight,
	type Reading,
	readPrimaries,
	referenceWhite,
	rgbMatrix,
	samplesFor,
	uvp,
	Window,
	xyOf,
	xyToXYZ,
} from 'lib/match';
import { type Kind, LCD, makeDisplay, meterBands, OLED, trueXYZ } from 'lib/match-sim';

const near = (a: number, b: number, tol: number, what = '') =>
	assert.ok(Math.abs(a - b) <= tol, `${what} ${a} not within ${tol} of ${b}`);

const exact = (bands: number[]): Reading => ({ bands, u: bands.map(() => 0), n: 1 });
const refOf = (bands: number[]) => referenceWhite({ placements: [{ ...exact(bands), at: 0 }] });
const measure = (kind: Kind): Display => {
	const d = makeDisplay(kind);
	const read = (drive: number[]) => exact(meterBands(d.light(drive)));
	return { id: kind.name, name: kind.name, ...readPrimaries(read([1, 0, 0]), read([0, 1, 0]), read([0, 0, 1])) };
};

/** A seeded normal deviate (mulberry32 and Box-Muller), so the noisy tests repeat. */
function rng(seed: number) {
	let a = seed;
	const uniform = () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
}

/**
 * The loop the page asks of a person: read the live white, change R, G and B by what it
 * says, read again. Returns the rounds it took to get every channel within `within` %.
 */
function loop(kind: Kind, ref: Reading, display: Display, hold: Hold, start: number[], within = 0.1, max = 30) {
	const d = makeDisplay(kind);
	let drive = [...start];
	const white = referenceWhite({ placements: [{ ...ref, at: 0 }] });
	for (let round = 0; round <= max; round++) {
		const r = compare(white, exact(meterBands(d.light(drive))), display, hold);
		const { r: dr, g: dg, b: db } = r.value;
		if ([dr, dg, db].every((v) => Math.abs(v) <= within)) return { rounds: round, drive, result: r, display: d };
		drive = drive.map((g, i) => g * (1 + [dr, dg, db][i] / 100));
	}
	return { rounds: Number.POSITIVE_INFINITY, drive, result: null, display: d };
}

describe('Match: colour maths', () => {
	it('CIEDE2000 agrees with Sharma, Wu and Dalal (2005), both ways round', () => {
		const pairs: [number[], number[], number][] = [
			[[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
			[[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
			[[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
			[[50, 0, 0], [50, -1, 2], 2.3669],
			[[50, 2.5, 0], [73, 25, -18], 27.1492],
			[[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
			[[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
			[[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
		];
		for (const [a, b, want] of pairs) {
			near(deltaE00(a, b), want, 1e-4, 'ΔE00');
			near(deltaE00(b, a), want, 1e-4, 'ΔE00 reversed');
		}
	});

	it('ΔE76 is the distance in L*a*b*', () => {
		near(deltaE76([100, 0, 0], [99, 3, -4]), Math.sqrt(26), 1e-12);
	});

	it("builds the sRGB matrix from Rec.709's primaries and D65", () => {
		const rec709: [number, number][] = [
			[0.64, 0.33],
			[0.3, 0.6],
			[0.15, 0.06],
		];
		const m = rgbMatrix(
			rec709.map((p) => xyToXYZ(p)),
			xyToXYZ([0.3127, 0.329])
		);
		const want = [
			[0.4124, 0.3576, 0.1805],
			[0.2126, 0.7152, 0.0722],
			[0.0193, 0.1192, 0.9505],
		];
		for (const [i, row] of want.entries())
			for (const [j, v] of row.entries()) near(m[i][j], v, 1e-3, `sRGB[${i}][${j}]`);
	});

	it('reads a white with itself as the Lab white as L* 100, a* 0, b* 0', () => {
		const L = lab([95.05, 100, 108.9], [95.05, 100, 108.9]);
		near(L[0], 100, 1e-9);
		near(L[1], 0, 1e-9);
		near(L[2], 0, 1e-9);
	});
});

describe('Match: the LM3 itself', () => {
	// A Light Master III under a 4000 K LED at 100 %, beside an LM4 that read x 0.3787 y 0.3698
	// (natmart-in/sunday-light-meter, MIT, test/fixtures/bench-2026-11-04.json).
	const cal = '0000000000010000000a05000038913fa1268e3f27d1923ffc9d9d3f99ec933fae60973f0000803f0d8e';
	const meas = '0000000000510000000a0100074a08b60d060eb7115115a30d9e1b';
	const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) as string[], (h) => Number.parseInt(h, 16));

	it('keeps each sample unsmoothed and reads that lamp through the general matrix', () => {
		const c = bytes(cal);
		const k = Array.from({ length: 7 }, (_, i) =>
			new DataView(c.slice(12 + 4 * i, 16 + 4 * i).buffer).getFloat32(0, true)
		);
		near(k[0], 1.1345, 1e-4, 'k[0]');
		const { result } = parseMeasurementData(bytes(meas).subarray(11), [0, 0, 0, 0, 0, 0], 0.9, k);
		assert.deepEqual(
			result.bands.map((v, i) => Math.round(v / k[i])),
			[0x074a, 0x08b6, 0x0d06, 0x0eb7, 0x1151, 0x15a3]
		);
		assert.deepEqual(result.bandUnit, k.slice(0, 6));
		const [x, y] = xyOf(bandsToXYZ(result.bands));
		near(x, 0.3787, 0.01, 'x');
		near(y, 0.3698, 0.01, 'y');
	});
});

describe('Match: the gains', () => {
	const kinds = [LCD, OLED];
	const starts = [
		[0.96, 1, 1.03],
		[1.04, 0.97, 0.98],
		[1, 1.05, 0.94],
	];

	it('reads primaries off a display that add up to its white', () => {
		for (const kind of kinds) {
			const d = makeDisplay(kind);
			const read = (drive: number[]) => exact(meterBands(d.light(drive)));
			const p = readPrimaries(read([1, 0, 0]), read([0, 1, 0]), read([0, 0, 1]), read([1, 1, 1]));
			near(p.additivity.dY, 0, 1e-9, 'additivity Y');
			near(p.additivity.duv, 0, 1e-9, 'additivity u′v′');
			// a narrow blue reads below zero in Y through the general matrix: kept as XYZ, it still adds up
			const blueY = bandsToXYZ(p.bands[2])[1];
			assert.ok(blueY < 0, `${kind.name} blue's Y reads ${blueY}`);
		}
	});

	it("knows a patch's colour from its bands, so a late patch is waited for, not kept", () => {
		for (const kind of kinds) {
			const d = makeDisplay(kind);
			const at = (drive: number[]) => meterBands(d.light(drive));
			const patches = { red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], white: [1, 1, 1] } as const;
			for (const [asked, drive] of Object.entries(patches))
				for (const [shown, other] of Object.entries(patches))
					assert.equal(
						looksLike(asked as keyof typeof patches, at([...other])),
						asked === shown,
						`${kind.name}: ${shown} read as ${asked}? ${drive}`
					);
		}
	});

	for (const kind of kinds)
		for (const hold of ['max', 'green', 'brightness'] as Hold[])
			it(`matches a ${kind.name} to one of its kind in one round, through primaries read off it (hold ${hold})`, () => {
				const d = makeDisplay(kind);
				const measured = measure(kind);
				for (const start of starts) {
					const ref = exact(meterBands(d.light([1, 1, 1])));
					const run = loop(kind, ref, measured, hold, start, 0.01);
					assert.equal(run.rounds, 1, `${start} took ${run.rounds} rounds`);
					// what the meter calls a match is a true match between displays of one kind
					const t = xyOf(trueXYZ(d.light(run.drive)));
					near(t[0], 0.3127, 2e-5, 'true x');
					near(t[1], 0.329, 2e-5, 'true y');
					if (hold === 'max')
						near(Math.max(...run.drive.map((g, i) => g / start[i])), 1, 1e-6, 'no channel up');
					if (hold === 'green') near(run.drive[1], start[1], 1e-9, 'green kept');
					if (hold === 'brightness') near(trueXYZ(d.light(run.drive))[1], 300, 0.05, 'brightness');
				}
			});

	for (const kind of kinds)
		it(`gets a ${kind.name} within 0.1 % through assumed primaries, in more rounds`, () => {
			const d = makeDisplay(kind);
			const ref = exact(meterBands(d.light([1, 1, 1])));
			for (const start of starts) {
				const run = loop(kind, ref, ASSUMED, 'max', start);
				assert.ok(run.rounds <= 10, `${kind.name} from ${start}: ${run.rounds} rounds`);
				assert.ok(run.result.matched);
				// 0.1 % on a channel is a few hundredths of a ΔE00
				assert.ok(run.result.value.de00 < 0.15, `ΔE00 ${run.result.value.de00}`);
			}
		});

	it('says the white moved the way the gains say: a redder display is told to take red away', () => {
		const d = makeDisplay(LCD);
		const ref = refOf(meterBands(d.light([1, 1, 1])));
		const r = compare(ref, exact(meterBands(d.light([1.02, 1, 1]))), measure(LCD), 'green');
		near(r.value.r, (1 / 1.02 - 1) * 100, 1e-6, 'R');
		near(r.value.b, 0, 1e-6, 'B');
		assert.ok(r.value.a > 0, `a* ${r.value.a} should read redder`);
		assert.equal(r.matched, false);
	});

	it("tells a reference made of this display's light from one that is not", () => {
		const lcd = makeDisplay(LCD);
		const oled = makeDisplay(OLED);
		const lcdWhite = exact(meterBands(lcd.light([0.97, 1, 1.02])));
		const oledWhite = exact(meterBands(oled.light([1, 1, 1])));
		near(otherLight(lcdWhite, measure(LCD)), 0, 1e-9, 'LCD on LCD');
		near(otherLight(oledWhite, measure(OLED)), 0, 1e-9, 'OLED on OLED');
		assert.ok(
			otherLight(oledWhite, measure(LCD)) > OTHER_LIGHT,
			`OLED on LCD ${otherLight(oledWhite, measure(LCD))}`
		);
		assert.ok(
			otherLight(lcdWhite, measure(OLED)) > OTHER_LIGHT,
			`LCD on OLED ${otherLight(lcdWhite, measure(OLED))}`
		);
		assert.equal(otherLight(lcdWhite, ASSUMED), null);
	});

	it('ΔE76 and ΔE00 count colour alone unless the hold is brightness', () => {
		const d = makeDisplay(LCD);
		const ref = refOf(meterBands(d.light([1, 1, 1])));
		const dimmer = exact(meterBands(d.light([0.9, 0.9, 0.9])));
		const colourOnly = compare(ref, dimmer, ASSUMED, 'max');
		near(colourOnly.value.de76, 0, 1e-9);
		near(colourOnly.value.dY, -10, 1e-9);
		const both = compare(ref, dimmer, ASSUMED, 'brightness');
		assert.ok(both.value.de76 > 3, `ΔE76 ${both.value.de76}`);
		for (const c of ['r', 'g', 'b'] as const)
			near(both.value[c], 100 / 0.9 - 100, 1e-6, `${c} up to the reference`);
	});

	it('across kinds the meter still closes its own gap, but its match is not a true one', () => {
		// an OLED reference, an LCD matched to it: what the 1931 observer sees differs
		const oled = makeDisplay(OLED);
		const ref = exact(meterBands(oled.light([1, 1, 1])));
		const lcd = makeDisplay(LCD);
		const measured = measure(LCD);
		const run = loop(LCD, ref, measured, 'max', [1, 1, 1], 0.01);
		assert.equal(run.rounds, 1);
		const a = uvp(xyOf(trueXYZ(oled.light([1, 1, 1]))));
		const b = uvp(xyOf(trueXYZ(lcd.light(run.drive))));
		// 0.026 u′v′, ΔE00 17, in this simulation
		assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01, 'a true match would be a coincidence');
		// and the OLED's white reads off the locus, as a real one did (Duv -0.043, 13 Dec 2026)
		const r = compare(referenceWhite({ placements: [{ ...ref, at: 0 }] }), ref, measured, 'max');
		assert.ok(Math.abs(r.value.refDuv) > MISREAD_DUV, `OLED white Duv ${r.value.refDuv}`);
		assert.deepEqual(r.misread, ['reference', 'live']);
	});
});

describe('Match: how sure', () => {
	/** Samples of a light as the meter counts them: noise, then whole counts. */
	function sampler(bands: number[], unit: number[], seed: number, rel = 0.004) {
		const n = rng(seed);
		return () =>
			bands.map((v, i) => Math.max(0, Math.round(v / unit[i] + n() * (0.6 + rel * (v / unit[i])))) * unit[i]);
	}
	const unit = [1.13, 1.11, 1.15, 1.23, 1.16, 1.18];

	it('starts a new window when the light jumps, and keeps the samples already at the new level', () => {
		const d = makeDisplay(LCD);
		const a = sampler(meterBands(d.light([1, 1, 1])), unit, 1);
		const b = sampler(meterBands(d.light([0.9, 1, 1])), unit, 2);
		const w = new Window(16);
		for (let i = 0; i < 16; i++) assert.equal(w.add(a(), unit), false, `steady sample ${i}`);
		assert.equal(w.add(b(), unit), true);
		assert.equal(w.samples.length, 1);
		for (let i = 0; i < 5; i++) w.add(b(), unit);
		near(w.reading().bands[5], meterBands(d.light([0.9, 1, 1]))[5], 5, 'new level');
	});

	it("keeps a count's rounding when the noise is too small to dither it", () => {
		const w = new Window(64);
		for (let i = 0; i < 64; i++) w.add([100, 200, 300, 400, 500, 600], [1, 1, 1, 1, 1, 1]);
		near(w.reading().u[0], 1 / Math.sqrt(12), 1e-12);
	});

	it('the ± on R, G and B is the scatter they really have from one window to the next', () => {
		const d = makeDisplay(LCD, [0.3127, 0.329], 120);
		const refBands = meterBands(d.light([1, 1, 1]));
		const ref = refOf(refBands);
		const liveBands = meterBands(d.light([0.99, 1, 1.01]));
		const rs: number[] = [];
		const us: number[] = [];
		for (let t = 0; t < 300; t++) {
			const s = sampler(liveBands, unit, 100 + t);
			const w = new Window(16);
			for (let i = 0; i < 16; i++) w.add(s(), unit);
			const r = compare(ref, w.reading(), measure(LCD), 'max');
			rs.push(r.value.b);
			us.push(r.unc.b);
		}
		const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
		const sd = Math.sqrt(rs.reduce((s, v) => s + (v - mean) ** 2, 0) / (rs.length - 1));
		const said = us.reduce((s, v) => s + v, 0) / us.length;
		assert.ok(said / sd > 0.7 && said / sd < 1.4, `said ±${said.toFixed(3)} %, scattered ${sd.toFixed(3)} %`);
	});

	it('calls it matched to 0.1 % only when it knows the channels to 0.1 %', () => {
		const d = makeDisplay(LCD);
		const ref = refOf(meterBands(d.light([1, 1, 1])));
		const close = meterBands(d.light([1, 0.9995, 0.9993]));
		const sure = compare(ref, exact(close), measure(LCD), 'max');
		assert.equal(sure.toTarget, true);
		const noisy = compare(ref, { bands: close, u: close.map((v) => v * 0.004), n: 16 }, measure(LCD), 'max');
		assert.equal(noisy.toTarget, false);
		assert.equal(noisy.matched, true, 'inside its noise');
		const none = { r: 0, g: 0, b: 0 };
		near(samplesFor({ r: 0.3, g: 0, b: 0.2 }, none, 16), 144, 0);
		near(samplesFor({ r: 0.05, g: 0, b: 0.1 }, none, 16), 16, 0);
		// the reference's own part stays however long the live average
		near(
			samplesFor({ r: 0.3, g: 0, b: 0 }, { r: 0.06, g: 0, b: 0 }, 16),
			Math.ceil((16 * (0.09 - 0.0036)) / (0.01 - 0.0036)),
			0
		);
		assert.equal(samplesFor({ r: 0.3, g: 0, b: 0 }, { r: 0.12, g: 0, b: 0 }, 16), Number.POSITIVE_INFINITY);
		near(noisy.fromRef.r, 0, 1e-12, 'an exact reference adds nothing');
	});

	it('averages placements, counting their brightness apart from their colour', () => {
		const d = makeDisplay(LCD);
		const bands = meterBands(d.light([1, 1, 1]));
		const at = (k: number, drive = [1, 1, 1]) => ({
			...exact(meterBands(d.light(drive.map((g) => g * k)))),
			at: 0,
		});
		const same = referenceWhite({ placements: [at(1), at(1.016), at(0.99)] });
		near(same.scatter, 0, 1e-12, 'chromatic scatter');
		assert.ok(same.uYrel > 0.004 && same.uYrel < 0.02, `brightness ${same.uYrel}`);
		for (const [i, u] of same.u.entries()) near(u, 0, 1e-9 * bands[i], `band ${i}`);
		const apart = referenceWhite({ placements: [at(1), at(1, [1.003, 1, 0.997])] });
		assert.ok(apart.scatter > 0, 'a colour difference between placements shows');
		assert.ok(apart.u[5] > 0);
	});
});

describe('Match: saved state', () => {
	const state: MatchState = { refs: [], displays: [], ref: null, display: 'rec709', hold: 'max', size: 16 };
	const ref = {
		id: 'a',
		name: 'Eizo',
		created: 1,
		placements: [{ bands: [1, 2, 3, 4, 5, 6], u: [0, 0, 0, 0, 0, 0], n: 16, at: 1 }],
	};
	const display: Display = {
		id: 'd',
		name: 'Dell',
		bands: [
			[0, 0, 0.1, 0.2, 1, 1],
			[0, 0.5, 1, 0.6, 0.1, 0],
			[1, 0.1, 0, 0, 0, 0],
		],
	};

	it('round-trips through an export', () => {
		const out = JSON.parse(JSON.stringify(exportState({ ...state, refs: [ref], displays: [display] })));
		const back = importState(state, out);
		assert.equal(back.refs, 1);
		assert.equal(back.displays, 1);
		assert.deepEqual(back.state.refs[0], ref);
	});

	it('replaces a reference of the same id and refuses what is not an export', () => {
		const once = importState(
			{ ...state, refs: [ref] },
			{ format: 'olm-match/1', refs: [{ ...ref, name: 'Eizo 2' }] }
		);
		assert.equal(once.state.refs.length, 1);
		assert.equal(once.state.refs[0].name, 'Eizo 2');
		assert.throws(() => importState(state, { refs: [ref] }));
		const bad = importState(state, { format: 'olm-match/1', refs: [{ ...ref, placements: [{ bands: [1] }] }] });
		assert.equal(bad.refs, 0);
	});
});
