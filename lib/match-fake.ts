/**
 * A simulated LM3 for the Match page (`/match?fake`): checks and demonstrations without the
 * meter. It reads two simulated LCDs of one kind (lib/match-sim): A, set up at D65, and B,
 * off it, whose R, G and B gains the page's buttons press. It counts like the real meter: a
 * screen gives a few hundred counts a band, with noise and whole counts, and every time it
 * is put down on a screen it sits a little differently (placement, the larger error).
 */
import { parseMeasurementData } from 'lib/ble/lm3';
import { getGlobalState, setGlobalState } from 'lib/global';
import { LCD, makeDisplay, meterBands } from 'lib/match-sim';
import type { PatchColour } from 'lib/patch';

/** A unit's calibration factors, as the bench LM3's (test/match.test.ts). */
const K = [1.1345, 1.1105, 1.147, 1.2314, 1.1557, 1.1826, 1];

export type FakeScene = 'a' | 'b';

function normal() {
	return Math.sqrt(-2 * Math.log(Math.random() + 1e-12)) * Math.cos(2 * Math.PI * Math.random());
}

export function createFakeLm3() {
	const screens = {
		a: makeDisplay(LCD, [0.3127, 0.329], 120),
		b: makeDisplay(LCD, [0.3045, 0.3215], 126),
	};
	const state = {
		scene: 'a' as FakeScene,
		gains: [1, 1, 1],
		colour: 'white' as PatchColour,
		placement: [0, 0, 0, 0, 0, 0],
		/** Off the screen until then (ms): the meter reads the room. */
		liftedUntil: 0,
	};
	const place = () => {
		state.placement = state.placement.map(() => 0.002 * normal());
	};
	place();
	/** Takes the meter off the screen for a second and puts it down again. */
	const lift = () => {
		state.liftedUntil = Date.now() + 1000;
		place();
	};

	const prevMeas = [0, 0, 0, 0, 0, 0];
	let coeffA = 0;
	let timer: ReturnType<typeof setInterval> | null = null;

	const drive = (): number[] => {
		const g = state.scene === 'a' ? [1, 1, 1] : state.gains;
		const only = { white: [1, 1, 1], red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], black: [0, 0, 0] }[
			state.colour
		];
		return g.map((v, i) => v * only[i]);
	};

	const singleMeasure = async () => {
		const lit = meterBands(screens[state.scene].light(drive()));
		const bands = Date.now() < state.liftedUntil ? lit.map((v) => v * 0.02) : lit;
		const counts = bands.map((v, i) => {
			const c = (v * (1 + state.placement[i])) / K[i];
			return Math.min(65535, Math.max(0, Math.round(c + normal() * (0.6 + 0.004 * c))));
		});
		const data = new Uint8Array(16);
		counts.forEach((c, i) => {
			data[1 + 2 * i] = c >> 8;
			data[2 + 2 * i] = c & 0xff;
		});
		data[13] = 3700 >> 8;
		data[14] = 3700 & 0xff;
		data[15] = 24;
		const res = parseMeasurementData(data, prevMeas, coeffA, K);
		prevMeas.splice(0, 6, res.result.V1, res.result.B1, res.result.G1, res.result.Y1, res.result.O1, res.result.R1);
		setGlobalState('res_lm_measurement', res.result);
		setGlobalState('res_battery_level', 80);
	};

	return {
		fake: true as const,
		startNotifications: async () => {},
		readCal: async () => {},
		singleMeasure,
		startMeasuring: (ms: number, avgPeriod: number) => {
			if (timer) throw new Error('Already measuring');
			coeffA = avgPeriod > 0 ? Math.exp(-(ms / 1000 / avgPeriod)) : 0;
			timer = setInterval(() => {
				if (getGlobalState('running')) singleMeasure();
			}, ms);
		},
		stop: () => {
			if (timer) clearInterval(timer);
			timer = null;
		},
		readFreq: async () => {
			throw new Error('The simulated meter has no flicker capture');
		},
		/** What the patch under the meter shows. */
		show: (colour: PatchColour) => {
			state.colour = colour;
		},
		/** Moves the meter to a screen: it sits a little differently each time. */
		scene: (scene: FakeScene) => {
			state.scene = scene;
			lift();
		},
		/** Lifts the meter and puts it back on the same screen. */
		lift,
		/** Screen B's gain on one channel, by `by` %. */
		press: (channel: 0 | 1 | 2, by: number) => {
			state.gains[channel] *= 1 + by / 100;
		},
		describe: () => ({ scene: state.scene, gains: [...state.gains] }),
	};
}

export type FakeLm3 = ReturnType<typeof createFakeLm3>;

export function isFake(lm3: unknown): lm3 is FakeLm3 {
	return !!lm3 && (lm3 as FakeLm3).fake === true;
}
