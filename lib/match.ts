/**
 * Match: a display's white against a saved reference white, and the change in R, G and B
 * gain that closes the gap. Pure functions, no React and no Bluetooth, so the tests drive
 * them with simulated displays. The method and its limits: docs/match.md.
 *
 * Every number carries its uncertainty (one standard deviation), carried from the bands'
 * own spread through the maths by finite differences.
 */
import { LightMode, tristimulusM } from 'lib/ble/lm3';
import calcCCT from 'lib/cct';
import calcDuv from 'lib/duv';
import { ciede2000 } from 'lib/tlci';

export type Vec3 = [number, number, number];
export type Mat3 = [Vec3, Vec3, Vec3];
export type XY = readonly [number, number];
export type Primaries = readonly [XY, XY, XY];
/** The LM3's six bands, V B G Y O R (450-650 nm): counts x the unit's calibration factor. */
export type Bands = readonly number[];

export const N_BANDS = 6;

/** No light, or none the maths can use: chromaticity is undefined. */
export class Dark extends Error {}

// --- bands to XYZ --------------------------------------------------------------------------

/**
 * Opple's general matrix, always. The app switches between three by guessing the light;
 * a white and its own primaries, or two whites either side of the guess, would then go
 * through different matrices and stop being comparable.
 */
const M = tristimulusM[LightMode.GENERAL - 1].map((row) => row.slice(0, N_BANDS));

export function bandsToXYZ(b: Bands): Vec3 {
	return [0, 1, 2].map((i) => M[i].reduce((s, m, j) => s + m * b[j], 0)) as Vec3;
}

// --- small linear algebra ------------------------------------------------------------------

export function matVec(m: readonly (readonly number[])[], v: readonly number[]): Vec3 {
	return [0, 1, 2].map((i) => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]) as Vec3;
}

export function inv3(m: readonly (readonly number[])[]): Mat3 {
	const [[a, b, c], [d, e, f], [g, h, i]] = m;
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
	if (!Number.isFinite(det) || Math.abs(det) < 1e-15) throw new Dark('singular matrix');
	return [
		[(e * i - f * h) / det, -(b * i - c * h) / det, (b * f - c * e) / det],
		[-(d * i - f * g) / det, (a * i - c * g) / det, -(a * f - c * d) / det],
		[(d * h - e * g) / det, -(a * h - b * g) / det, (a * e - b * d) / det],
	];
}

// --- chromaticity --------------------------------------------------------------------------

export function xyOf(XYZ: readonly number[]): XY {
	const s = XYZ[0] + XYZ[1] + XYZ[2];
	if (!(XYZ[1] > 0) || !(s > 0)) throw new Dark('no light');
	return [XYZ[0] / s, XYZ[1] / s];
}

export function xyToXYZ([x, y]: XY, Y = 1): Vec3 {
	return [(x * Y) / y, Y, ((1 - x - y) * Y) / y];
}

/** CIE 1976 u'v'. */
export function uvp([x, y]: XY): XY {
	const d = -2 * x + 12 * y + 3;
	return [(4 * x) / d, (9 * y) / d];
}

/** Duv (ANSI C78.377), + above the locus (green), - below (magenta). */
export function duvOf([x, y]: XY): number {
	const [u, v] = uvp([x, y]);
	return calcDuv(u, (v * 2) / 3);
}

// --- CIELAB and the two ΔE -----------------------------------------------------------------

const ε = 216 / 24389;
const κ = 24389 / 27;

/** CIELAB of XYZ against a white (any scale, the same as XYZ's). */
export function lab(XYZ: readonly number[], white: readonly number[]): Vec3 {
	const f = (t: number) => (t > ε ? Math.cbrt(t) : (κ * t + 16) / 116);
	const [fx, fy, fz] = [0, 1, 2].map((i) => f(XYZ[i] / white[i]));
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE76(a: readonly number[], b: readonly number[]): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function deltaE00(a: readonly number[], b: readonly number[]): number {
	return ciede2000(a as Vec3, b as Vec3).dE;
}

// --- a display -----------------------------------------------------------------------------

export type Display = {
	id: string;
	name: string;
	/** A standard's R, G and B chromaticities. */
	primaries?: Primaries;
	/**
	 * Read off the display: R, G and B at full drive, each as this meter's six bands, over
	 * the white's Y. Their XYZ, not xy, is what the gains use: through the general matrix a
	 * narrow blue can read Y below zero, which has no chromaticity, while the three still add
	 * up to the white exactly. The bands also tell whether a white is made of this light.
	 */
	bands?: readonly [Bands, Bands, Bands];
	/** When read off the display. */
	created?: number;
	/** Read off the display: R + G + B against its white read the same minute (see readPrimaries). */
	additivity?: { dY: number; duv: number };
};

/**
 * Until a display's primaries are read off it. The LM3 reads a screen's narrow primaries
 * wider than they are (a blue below zero Y, a red below zero Z), so the widest standard's
 * steer best: on simulated LCDs and OLEDs Rec.709's took up to 9 rounds or ran away, Rec.2020's
 * 3 to 10 (test/match.test.ts). Read off the display, one round.
 */
export const ASSUMED: Display = Object.freeze<Display>({
	id: 'assumed',
	name: 'Assumed (Rec.2020)',
	primaries: [
		[0.708, 0.292],
		[0.17, 0.797],
		[0.131, 0.046],
	],
});

/** R, G and B's XYZ, at any scale each. */
export function displayColumns(d: Display): readonly Vec3[] {
	if (d.bands) return d.bands.map((b) => bandsToXYZ(b));
	if (d.primaries) return d.primaries.map((p) => xyToXYZ(p));
	throw new Dark('a display without primaries');
}

/**
 * A display's matrix: columns are the XYZ of R, G and B at their present drive, in the
 * directions `columns` give, their shares chosen so that R + G + B is `white`.
 */
export function rgbMatrix(columns: readonly Vec3[], white: readonly number[]): Mat3 {
	const m: Mat3 = [0, 1, 2].map((i) => [columns[0][i], columns[1][i], columns[2][i]]) as Mat3;
	const s = matVec(inv3(m), white);
	return m.map((row) => row.map((v, j) => v * s[j])) as Mat3;
}

/**
 * What to keep while the white moves. `max`: no channel goes up, so it works on a monitor
 * whose gains are already at the top; `green`: G stays; `brightness`: the white also lands
 * on the reference's luminance.
 */
export type Hold = 'max' | 'green' | 'brightness';

/**
 * Multipliers on R, G and B (linear light, 1 = as now) that put the display's white on the
 * target chromaticity. `P` is scaled to the white as read now (P . (1,1,1) = that white);
 * `targetY`, in the same units, is used by hold `brightness` only.
 */
export function gains(P: Mat3, target: XY, hold: Hold, targetY: number): Vec3 {
	const g = matVec(inv3(P), xyToXYZ(target));
	const k = hold === 'green' ? 1 / g[1] : hold === 'max' ? 1 / Math.max(...g) : targetY;
	return g.map((c) => c * k) as Vec3;
}

// --- the averaging window ------------------------------------------------------------------

const Q = 1 / Math.sqrt(12); // a uniform count's standard deviation

function stats(samples: readonly (readonly number[])[]) {
	const n = samples.length;
	const w = samples[0].length;
	const mean = Array.from({ length: w }, (_, b) => samples.reduce((s, c) => s + c[b], 0) / n);
	const spread = Array.from({ length: w }, (_, b) =>
		n < 2 ? 0 : Math.sqrt(samples.reduce((s, c) => s + (c[b] - mean[b]) ** 2, 0) / (n - 1))
	);
	return { mean, spread };
}

/** The bands' means and the uncertainty of each mean. */
export type Reading = { bands: number[]; u: number[]; n: number };

/**
 * The last `size` samples. A sample that leaves the window's mean by more than its noise
 * (one at 6 sigma, or the last three at 4) starts a new window: the meter was moved or the
 * screen changed, and the old samples would drag the reading.
 */
export class Window {
	size: number;
	samples: number[][] = [];
	/** One count per band, in band units. */
	unit: number[] = [];
	/** When this window began (ms): cleared, or started again by a jump. */
	started = Date.now();

	constructor(size = 16) {
		this.size = size;
	}

	clear() {
		this.samples = [];
		this.started = Date.now();
	}

	resize(size: number) {
		this.size = Math.max(2, Math.min(Math.round(size), 256));
		this.samples = this.samples.slice(-this.size);
	}

	/** Adds a sample; true when it started a new window. */
	add(bands: Bands, unit: Bands): boolean {
		const ok = (v: Bands) => v.length === N_BANDS && v.every(Number.isFinite);
		// before the unit's calibration arrives its factors are missing and the bands NaN
		if (!ok(bands) || !ok(unit) || !unit.every((u) => u > 0)) return false;
		this.unit = [...unit];
		const keep = this.jumped(bands);
		if (keep !== null) {
			this.samples = keep ? this.samples.slice(-keep) : [];
			this.started = Date.now();
		}
		this.samples.push([...bands]);
		if (this.samples.length > this.size) this.samples.shift();
		return keep !== null;
	}

	/** null, or how many of the last samples already belong to the new level. */
	private jumped(ch: Bands): number | null {
		const old = this.samples;
		if (old.length < 4) return null;
		const { mean, spread } = stats(old);
		for (let b = 0; b < N_BANDS; b++) {
			const s = Math.max(spread[b], 0.6 * this.unit[b]);
			if (Math.abs(ch[b] - mean[b]) > 6 * s * Math.sqrt(1 + 1 / old.length)) return 0;
		}
		if (old.length >= 6) {
			const head = old.slice(0, -2);
			const tail = [...old.slice(-2), ch];
			const h = stats(head);
			const sigma = h.spread.map((s, b) => Math.max(s, 0.6 * this.unit[b]));
			const mTail = h.mean.map((_, b) => tail.reduce((s, c) => s + c[b], 0) / 3);
			const moved = mTail.some(
				(m, b) => Math.abs(m - h.mean[b]) > 4 * sigma[b] * Math.sqrt(1 / 3 + 1 / head.length)
			);
			if (moved) {
				// of the two before this one, keep those already away from the old level
				const away = (c: readonly number[]) =>
					c.some(
						(v, b) => (v - h.mean[b]) * (ch[b] - h.mean[b]) > 0 && Math.abs(v - h.mean[b]) > 2 * sigma[b]
					);
				return away(old[old.length - 2]) && away(old[old.length - 1]) ? 2 : away(old[old.length - 1]) ? 1 : 0;
			}
		}
		return null;
	}

	/**
	 * The mean and its uncertainty: sqrt(s²/n + q²), q a count's rounding, kept while the
	 * noise is under half a count (it then doesn't dither the count, so averaging doesn't
	 * take the rounding away). With fewer than 3 samples the spread is taken as one count.
	 */
	reading(): Reading | null {
		const n = this.samples.length;
		if (!n) return null;
		const { mean, spread } = stats(this.samples);
		const u = mean.map((_, b) => {
			const one = this.unit[b];
			const s = n >= 3 ? spread[b] : one;
			return Math.sqrt((s * s) / n + (s < 0.5 * one ? (Q * one) ** 2 : 0));
		});
		return { bands: mean, u, n };
	}
}

// --- carrying the uncertainty --------------------------------------------------------------

type Numbers = Record<string, number>;

/** fn(xs) and each of its numbers' uncertainty: the inputs moved one at a time by theirs. */
export function propagate<T extends Numbers>(fn: (xs: number[]) => T, xs: readonly number[], us: readonly number[]) {
	const value = fn([...xs]);
	const acc: Numbers = Object.fromEntries(Object.keys(value).map((k) => [k, 0]));
	us.forEach((u, i) => {
		if (!u) return;
		const moved = [...xs];
		moved[i] += u;
		let d: T;
		try {
			d = fn(moved);
		} catch {
			return;
		}
		for (const k in acc) if (Number.isFinite(d[k]) && Number.isFinite(value[k])) acc[k] += (d[k] - value[k]) ** 2;
	});
	const unc = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, Math.sqrt(v)])) as Record<keyof T, number>;
	return { value, unc };
}

// --- a saved white -------------------------------------------------------------------------

/** One placing of the meter: its window's mean. */
export type Placement = Reading & { at: number };

export type Reference = {
	id: string;
	name: string;
	created: number;
	/** Each time the meter was put down on the reference and read. */
	placements: Placement[];
};

/** A reference's white: its placements' mean, and how sure it is of it. */
export type RefWhite = Reading & {
	/** The placements' brightness scatter, as a fraction of the mean (0 with one placement). */
	uYrel: number;
	placements: number;
	/** The placements' chromatic scatter, u'v' (0 with one placement). */
	scatter: number;
};

/**
 * Placing the meter, not its noise, is the larger error: lifted and put back on the same
 * white it read 0.0007 u'v' and 1.6 % apart while each reading carried ±0.0001 (12 Dec 2026).
 * Several placements average it out. Each is scaled to their mean brightness first, so the
 * brightness scatter (kept apart, uYrel) does not read as colour; the bands' uncertainty is
 * then the placements' scatter over sqrt(k) and their own noise, together.
 */
export function referenceWhite(ref: Pick<Reference, 'placements'>): RefWhite {
	const ps = ref.placements;
	const k = ps.length;
	if (!k) throw new Dark('no placements');
	const Ys = ps.map((p) => bandsToXYZ(p.bands)[1]);
	const Ybar = Ys.reduce((s, y) => s + y, 0) / k;
	if (!(Ybar > 0)) throw new Dark('no light');
	const scaled = ps.map((p, j) => p.bands.map((v) => (v * Ybar) / Ys[j]));
	const { mean, spread } = stats(scaled);
	const u = mean.map((_, b) =>
		Math.sqrt(
			(k > 1 ? spread[b] ** 2 / k : 0) + ps.reduce((s, p, j) => s + ((p.u[b] * Ybar) / Ys[j]) ** 2, 0) / k ** 2
		)
	);
	const sY = k > 1 ? Math.sqrt(Ys.reduce((s, y) => s + (y - Ybar) ** 2, 0) / (k - 1)) : 0;
	let scatter = 0;
	if (k > 1) {
		const uv = scaled.map((b) => uvp(xyOf(bandsToXYZ(b))));
		const c = uvp(xyOf(bandsToXYZ(mean)));
		scatter = Math.sqrt(uv.reduce((s, p) => s + (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2, 0) / (k - 1));
	}
	return {
		bands: mean,
		u,
		n: ps.reduce((s, p) => s + p.n, 0),
		uYrel: sY / Ybar / Math.sqrt(k),
		placements: k,
		scatter,
	};
}

// --- the comparison ------------------------------------------------------------------------

/** No display's white sits this far off the locus (DCI's, the greenest, is about +0.009). */
export const MISREAD_DUV = 0.02;
/** The target per channel, %: the owner's (13 Dec 2026). */
export const DONE_PERCENT = 0.1;

type RGB = { r: number; g: number; b: number };

/**
 * Samples the live average needs for every channel's uncertainty to reach DONE_PERCENT, from
 * what `n` gave: the live part falls as 1/sqrt(n), the reference's part (`fromRef`) does not.
 * Infinity when the reference alone is not known to DONE_PERCENT: it needs placements.
 */
export function samplesFor(unc: RGB, fromRef: RGB, n: number): number {
	let need = n;
	for (const k of ['r', 'g', 'b'] as const) {
		if (unc[k] <= DONE_PERCENT) continue;
		const room = DONE_PERCENT ** 2 - fromRef[k] ** 2;
		if (room <= 0) return Number.POSITIVE_INFINITY;
		need = Math.max(need, Math.ceil((n * (unc[k] ** 2 - fromRef[k] ** 2)) / room));
	}
	return need;
}

export type Comparison = {
	/** The change each channel needs, % of its present gain (linear light). */
	r: number;
	g: number;
	b: number;
	de76: number;
	de00: number;
	/** CIELAB of the live white with the reference's as the white: L* 100, a* 0, b* 0 is a match. */
	L: number;
	a: number;
	bb: number;
	/** Δu'v'. */
	duv: number;
	/** Brightness against the reference, %. */
	dY: number;
	refX: number;
	refY: number;
	refCCT: number;
	refDuv: number;
	refLux: number;
	liveX: number;
	liveY: number;
	liveCCT: number;
	liveDuv: number;
	liveLux: number;
};

export type Result = {
	value: Comparison;
	unc: Record<keyof Comparison, number>;
	/** Every channel within DONE_PERCENT, or within twice its uncertainty: nothing left the meter can see. */
	matched: boolean;
	/** Every channel within DONE_PERCENT and known to it (±DONE_PERCENT or better). */
	toTarget: boolean;
	/** The part of R, G and B's uncertainty that is the reference's: more live samples leave it. */
	fromRef: RGB;
	/** Whose white reads further off the locus than any display's: the meter misreads that light. */
	misread: ('reference' | 'live')[];
};

/**
 * The live white against the reference: the R, G and B changes through the display's
 * primaries (the matrix scaled to the white as read now, so primaries a little off cost a
 * round, not the match), ΔE76 and CIEDE2000 with the reference as the Lab white. With hold
 * `brightness` the ΔE count brightness too; otherwise the live white is scaled to the
 * reference's luminance first, and they measure colour alone.
 */
export function compare(ref: RefWhite, live: Reading, display: Display, hold: Hold): Result {
	const n = N_BANDS;
	const columns = displayColumns(display);
	const fn = (xs: number[]): Comparison => {
		const XYZr = bandsToXYZ(xs.slice(0, n));
		const XYZl = bandsToXYZ(xs.slice(n));
		const t = xyOf(XYZr);
		const l = xyOf(XYZl);
		const [tu, tv] = uvp(t);
		const [lu, lv] = uvp(l);
		const shown = hold === 'brightness' ? XYZl : (XYZl.map((c) => (c * XYZr[1]) / XYZl[1]) as Vec3);
		const L = lab(shown, XYZr);
		const g = gains(rgbMatrix(columns, XYZl), t, hold, XYZr[1]);
		return {
			r: (g[0] - 1) * 100,
			g: (g[1] - 1) * 100,
			b: (g[2] - 1) * 100,
			de76: deltaE76(L, [100, 0, 0]),
			de00: deltaE00(L, [100, 0, 0]),
			L: L[0],
			a: L[1],
			bb: L[2],
			duv: Math.hypot(lu - tu, lv - tv),
			dY: (XYZl[1] / XYZr[1] - 1) * 100,
			refX: t[0],
			refY: t[1],
			refCCT: calcCCT(t[0], t[1]),
			refDuv: duvOf(t),
			refLux: XYZr[1],
			liveX: l[0],
			liveY: l[1],
			liveCCT: calcCCT(l[0], l[1]),
			liveDuv: duvOf(l),
			liveLux: XYZl[1],
		};
	};
	const { value, unc } = propagate(fn, [...ref.bands, ...live.bands], [...ref.u, ...live.u]);
	const refOnly = propagate(fn, [...ref.bands, ...live.bands], [...ref.u, ...live.u.map(() => 0)]).unc;
	const fromRef: RGB = { r: refOnly.r, g: refOnly.g, b: refOnly.b };
	// the placements' brightness scatter, which the bands' own uncertainty leaves out
	unc.dY = Math.hypot(unc.dY, ref.uYrel * (value.dY + 100));
	if (hold === 'brightness') {
		// it moves every channel alike; L* moves 116/3 per unit of relative Y near 100
		const dL = (116 / 3) * ref.uYrel;
		for (const k of ['r', 'g', 'b'] as const) {
			unc[k] = Math.hypot(unc[k], ref.uYrel * (value[k] + 100));
			fromRef[k] = Math.hypot(fromRef[k], ref.uYrel * (value[k] + 100));
		}
		for (const k of ['de76', 'de00', 'L'] as const) unc[k] = Math.hypot(unc[k], dL);
	}
	const rgb = ['r', 'g', 'b'] as const;
	const matched = rgb.every((k) => Math.abs(value[k]) <= Math.max(DONE_PERCENT, 2 * unc[k]));
	const toTarget = rgb.every((k) => Math.abs(value[k]) <= DONE_PERCENT && unc[k] <= DONE_PERCENT);
	const misread: Result['misread'] = [];
	if (Math.abs(value.refDuv) > MISREAD_DUV) misread.push('reference');
	if (Math.abs(value.liveDuv) > MISREAD_DUV) misread.push('live');
	return { value, unc: unc as Result['unc'], matched, toTarget, fromRef, misread };
}

// --- primaries read off a display ----------------------------------------------------------

/**
 * A display's primaries as this meter reads them, from its red, green and blue patches at
 * full drive; with its white read the same minute, whether R + G + B adds up to it (a
 * display that doesn't, or a meter moved between the patches, shows there). Read through
 * the same meter as the whites, the gains come out right in one round between two displays
 * of the same kind, whatever the meter's own error.
 */
export function readPrimaries(
	r: Reading,
	g: Reading,
	b: Reading,
	white?: Reading
): Pick<Display, 'bands' | 'additivity'> {
	const XYZ = [r, g, b].map((p) => bandsToXYZ(p.bands));
	const sum = [0, 1, 2].map((i) => XYZ[0][i] + XYZ[1][i] + XYZ[2][i]);
	const W = white ? bandsToXYZ(white.bands) : sum;
	if (!(W[1] > 0)) throw new Dark('no light');
	const bands = [r, g, b].map((p) => p.bands.map((v) => v / W[1])) as unknown as [Bands, Bands, Bands];
	if (!white) return { bands };
	const [su, sv] = uvp(xyOf(sum));
	const [wu, wv] = uvp(xyOf(W));
	return { bands, additivity: { dY: (sum[1] / W[1] - 1) * 100, duv: Math.hypot(su - wu, sv - wv) } };
}

/** Above this the reference's light is not this display's (RMS of the bands, relative). */
export const OTHER_LIGHT = 0.03;

/**
 * Whether a white is made of a display's light: the reference's six bands fitted with the
 * display's three primaries (least squares, each band relative to the reference's), and
 * what is left over, RMS. Near 0 the display can make the reference's very light, and a
 * match the meter reads is a true one; well above it, it can't, and the meter's own error
 * between kinds of light decides (a simulated LCD matched to an OLED's white by this meter
 * read ΔE00 17 apart to the 1931 observer; an iPhone and this Mac, 22).
 */
export function otherLight(ref: Reading, d: Display): number | null {
	if (!d.bands) return null;
	const rows = ref.bands.map((v, i) => [0, 1, 2].map((c) => d.bands[c][i] / v));
	const AtA = [0, 1, 2].map((a) => [0, 1, 2].map((c) => rows.reduce((s, r) => s + r[a] * r[c], 0)));
	const Atb = [0, 1, 2].map((a) => rows.reduce((s, r) => s + r[a], 0));
	const g = matVec(inv3(AtA), Atb);
	const res = rows.map((r) => 1 - (r[0] * g[0] + r[1] * g[1] + r[2] * g[2]));
	return Math.sqrt(res.reduce((s, v) => s + v * v, 0) / res.length);
}

/**
 * Whether a reading is of the patch colour asked for, by where its light falls in the bands
 * (V B G Y O R): red in O and R, green in B G Y, blue in V and B; white in none of them alone.
 * A reading of the wrong patch (shown late, on another computer) waits instead of being kept.
 */
export function looksLike(colour: 'red' | 'green' | 'blue' | 'white', b: Bands): boolean {
	const sum = b.reduce((s, v) => s + v, 0);
	if (!(sum > 0)) return false;
	const share = (...i: number[]) => i.reduce((s, j) => s + b[j], 0) / sum;
	const red = share(4, 5);
	const green = share(1, 2, 3);
	const blue = share(0, 1);
	if (colour === 'red') return red > 0.6;
	if (colour === 'green') return green > 0.6 && red < 0.3;
	if (colour === 'blue') return blue > 0.6 && b[0] > b[2];
	return red < 0.6 && blue < 0.6 && green < 0.8;
}

/** A column's chromaticity, or null where it has none (Y at or below zero as this meter reads it). */
export function columnXY(c: readonly number[]): XY | null {
	try {
		return xyOf(c);
	} catch {
		return null;
	}
}

// --- saved state ---------------------------------------------------------------------------

export type MatchState = {
	refs: Reference[];
	/** Displays whose primaries were read off them. */
	displays: Display[];
	/** The reference in use. */
	ref: string | null;
	/** The display being matched: ASSUMED's id or a saved one's. */
	display: string;
	hold: Hold;
	/** Samples in the window. */
	size: number;
};

export const EXPORT_FORMAT = 'olm-match/1';

export function exportState(s: MatchState, only?: string) {
	return {
		format: EXPORT_FORMAT,
		refs: only ? s.refs.filter((r) => r.id === only) : s.refs,
		displays: only ? [] : s.displays,
	};
}

const isNums = (v: unknown, n: number) =>
	Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const isXY = (v: unknown) => isNums(v, 2);

type Loose = Record<string, unknown> | null | undefined;

function validRef(v: unknown): v is Reference {
	const r = v as Loose;
	return (
		!!r &&
		typeof r.id === 'string' &&
		typeof r.name === 'string' &&
		typeof r.created === 'number' &&
		Array.isArray(r.placements) &&
		r.placements.length > 0 &&
		r.placements.every(
			(p: Loose) => !!p && isNums(p.bands, N_BANDS) && isNums(p.u, N_BANDS) && typeof p.n === 'number'
		)
	);
}

function validDisplay(v: unknown): v is Display {
	const d = v as Loose;
	const three = (x: unknown, each: (y: unknown) => boolean) => Array.isArray(x) && x.length === 3 && x.every(each);
	return (
		!!d &&
		typeof d.id === 'string' &&
		typeof d.name === 'string' &&
		(three(d.primaries, isXY) || three(d.bands, (c) => isNums(c, N_BANDS)))
	);
}

/** Merges an export into the state: same id replaces, new ones are added. Throws on a file that isn't one. */
export function importState(s: MatchState, data: unknown): { state: MatchState; refs: number; displays: number } {
	const d = data as Loose;
	if (!d || d.format !== EXPORT_FORMAT) throw new Error(`Not a Match export (format ${EXPORT_FORMAT})`);
	const refs = (Array.isArray(d.refs) ? d.refs : []).filter(validRef) as Reference[];
	const displays = (Array.isArray(d.displays) ? d.displays : []).filter(validDisplay) as Display[];
	const merge = <T extends { id: string }>(old: T[], add: T[]) => [
		...old.filter((o) => !add.some((a) => a.id === o.id)),
		...add,
	];
	return {
		state: { ...s, refs: merge(s.refs, refs), displays: merge(s.displays, displays) },
		refs: refs.length,
		displays: displays.length,
	};
}

export function newId() {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
