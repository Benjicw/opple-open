/**
 * The patch: the field the meter is held against, on the Match page itself (a screen
 * 960 px or wider) or in its own window on another screen of the same computer (/patch),
 * kept in step over a BroadcastChannel.
 */

export type PatchColour = 'white' | 'red' | 'green' | 'blue' | 'black';

/**
 * Red, green and blue are asked for in Rec.2020, wider than any screen: the browser clips
 * them to the screen's own primaries at full drive (Chrome clips, it does not gamut-map:
 * checked 13 Dec 2026, Chrome 158), which is what the gains act on. White is the screen's
 * white: the colour management maps sRGB white to it.
 */
export const PATCH_CSS: Record<PatchColour, string> = {
	white: '#ffffff',
	red: 'color(rec2020 1 0 0)',
	green: 'color(rec2020 0 1 0)',
	blue: 'color(rec2020 0 0 1)',
	black: '#000000',
};

/** Share of the field's area, %. Small windows keep an OLED's brightness limiter out of it. */
export const PATCH_SIZES = [100, 50, 25, 10] as const;

export type Patch = { colour: PatchColour; size: number };

export const DEFAULT_PATCH: Patch = { colour: 'white', size: 100 };

export type PatchMessage =
	| { type: 'patch'; patch: Patch }
	| { type: 'readout'; lines: string[] }
	/** A patch window that has just opened asks for both. */
	| { type: 'hello' };

const CHANNEL = 'olm-match';

export function patchChannel(): BroadcastChannel | null {
	return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
}

/** The patch's side as a share of the field's, for its area to be `size` %. */
export function patchSide(size: number) {
	return `${Math.sqrt(size / 100) * 100}%`;
}
