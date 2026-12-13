/**
 * A simulated LM3 reading simulated displays, for the Match tests and the simulated meter (?fake). Light is a spectrum
 * (380-780 nm, 5 nm); the LM3's six channels are Gaussians at 450-650 nm, 40 nm wide at half
 * height (its AS7262-type sensor), scaled per channel so that Opple's general matrix reads
 * broadband lights right, the way the unit's own calibration does. The truth is the CIE 1931
 * observer. Narrow display primaries then read off the way the real meter's do (docs/match.md).
 */
import { CIE1931_2DEG_CMF } from 'lib/CMF';
import { bandsToXYZ, inv3, matVec, type Vec3 } from 'lib/match';
import { SPDofA, SPDofD, SPDofFL2, SPDofFL11, SPDofLED_B3, SPDofLED_B5 } from 'lib/spdIlluminants';

export const WL = Array.from({ length: 81 }, (_, i) => 380 + 5 * i);
export type Spectrum = Float64Array;

const gauss = (l: number, c: number, s: number) => Math.exp(-0.5 * ((l - c) / s) ** 2);
const CHANNELS = [450, 500, 550, 570, 600, 650].map((c) => WL.map((l) => gauss(l, c, 40 / 2.3548)));

export function trueXYZ(spd: Spectrum): Vec3 {
	const out: Vec3 = [0, 0, 0];
	spd.forEach((v, i) => {
		for (let k = 0; k < 3; k++) out[k] += v * CIE1931_2DEG_CMF[i * 3 + k];
	});
	return out;
}

const raw = (spd: Spectrum) => CHANNELS.map((ch) => ch.reduce((s, c, i) => s + c * spd[i], 0));

/** Solves A x = b by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
	const n = b.length;
	const m = A.map((row, i) => [...row, b[i]]);
	for (let c = 0; c < n; c++) {
		let p = c;
		for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
		[m[c], m[p]] = [m[p], m[c]];
		for (let r = c + 1; r < n; r++) {
			const f = m[r][c] / m[c][c];
			for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
		}
	}
	const x = new Array(n).fill(0);
	for (let r = n - 1; r >= 0; r--)
		x[r] = (m[r][n] - m[r].slice(r + 1, n).reduce((s, v, k) => s + v * x[r + 1 + k], 0)) / m[r][r];
	return x;
}

/**
 * Per-channel factors fitted (least squares, a little ridge towards their mean) so that
 * M . (k x raw) is each broadband light's XYZ.
 */
const K = (() => {
	const lights = [SPDofD(6500), SPDofD(5000), SPDofA, SPDofFL2, SPDofFL11, SPDofLED_B3, SPDofLED_B5].map((spd) => {
		const Y = trueXYZ(spd)[1];
		return spd.map((v) => (v * 100) / Y);
	});
	const AtA = Array.from({ length: 6 }, () => new Array(6).fill(0));
	const Atb = new Array(6).fill(0);
	for (const spd of lights) {
		const r = raw(spd);
		const T = trueXYZ(spd);
		for (let i = 0; i < 3; i++) {
			const e = [0, 1, 2, 3, 4, 5].map((j) => {
				const b = [0, 0, 0, 0, 0, 0];
				b[j] = r[j];
				return bandsToXYZ(b)[i];
			});
			for (let a = 0; a < 6; a++) {
				Atb[a] += e[a] * T[i];
				for (let c = 0; c < 6; c++) AtA[a][c] += e[a] * e[c];
			}
		}
	}
	const ridge = (1e-3 * AtA.reduce((s, row, i) => s + row[i], 0)) / 6;
	for (let i = 0; i < 6; i++) AtA[i][i] += ridge;
	return solve(AtA, Atb);
})();

export const SIM_K = K;

/** The six bands the simulated meter reads for a light. */
export function meterBands(spd: Spectrum): number[] {
	return raw(spd).map((v, i) => v * K[i]);
}

export type Kind = { name: string; peaks: [number, number][] };

/** Gaussian primaries: an LCD's broad ones, an OLED's narrow ones. [centre nm, sigma nm] */
export const LCD: Kind = {
	name: 'LCD',
	peaks: [
		[620, 18],
		[535, 22],
		[450, 10],
	],
};
export const OLED: Kind = {
	name: 'OLED',
	peaks: [
		[628, 9],
		[528, 12],
		[462, 9],
	],
};

/**
 * A display of a kind, its primaries' amplitudes set so that full white is the given
 * chromaticity (true, CIE 1931) at Y; `drive` are its gains (1 = as set up).
 */
export function makeDisplay(kind: Kind, white: [number, number] = [0.3127, 0.329], Y = 300) {
	const shapes = kind.peaks.map(([c, s]) => Float64Array.from(WL, (l) => gauss(l, c, s)));
	const cols = shapes.map((s) => trueXYZ(s));
	const m = [0, 1, 2].map((i) => [cols[0][i], cols[1][i], cols[2][i]]);
	const W: Vec3 = [(white[0] * Y) / white[1], Y, ((1 - white[0] - white[1]) * Y) / white[1]];
	const amp = matVec(inv3(m), W);
	const primaries = shapes.map((s, i) => s.map((v) => v * amp[i]));
	const primary = (i: number) => primaries[i];
	const light = (drive: readonly number[]) =>
		Float64Array.from(
			WL,
			(_, j) => drive[0] * primaries[0][j] + drive[1] * primaries[1][j] + drive[2] * primaries[2][j]
		);
	return { kind, primary, light };
}
