import MyHead from 'components/MyHead';
import css from 'components/match/match.module.css';
import PatchField from 'components/match/PatchField';
import { DEFAULT_PATCH, PATCH_SIZES, type Patch, type PatchColour, type PatchMessage, patchChannel } from 'lib/patch';
import { useEffect, useState } from 'react';

const KEYS: Record<string, PatchColour> = { w: 'white', r: 'red', g: 'green', b: 'blue', k: 'black' };

/**
 * The patch alone, for the screen being matched: opened from the Match page (it then follows
 * that page's patch and shows its numbers along the bottom), or by itself on any computer.
 * Click for full screen; W R G B K change the colour, 1-4 the size.
 */
export default function PatchPage() {
	const [patch, setPatch] = useState<Patch>(DEFAULT_PATCH);
	const [lines, setLines] = useState<string[]>([]);
	const [hint, setHint] = useState(true);

	useEffect(() => {
		const ch = patchChannel();
		if (!ch) return;
		ch.onmessage = (e: MessageEvent<PatchMessage>) => {
			if (e.data?.type === 'patch') setPatch(e.data.patch);
			else if (e.data?.type === 'readout') setLines(e.data.lines);
		};
		ch.postMessage({ type: 'hello' } satisfies PatchMessage);
		return () => ch.close();
	}, []);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const k = e.key.toLowerCase();
			if (KEYS[k]) setPatch((p) => ({ ...p, colour: KEYS[k] }));
			const n = Number(k);
			if (n >= 1 && n <= PATCH_SIZES.length) setPatch((p) => ({ ...p, size: PATCH_SIZES[n - 1] }));
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, []);

	useEffect(() => {
		const t = setTimeout(() => setHint(false), 4000);
		return () => clearTimeout(t);
	}, []);

	const toggleFull = () =>
		document.fullscreenElement
			? document.exitFullscreen().catch(() => {})
			: document.documentElement.requestFullscreen?.().catch(() => {});

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled on the window
		// biome-ignore lint/a11y/noStaticElementInteractions: the whole patch is the control
		<div className={css.window} onClick={toggleFull}>
			<MyHead title="Patch" />
			<PatchField patch={patch} lines={lines} />
			{hint && <span className={css.hint}>Click: full screen · W R G B K: colour · 1–4: size</span>}
		</div>
	);
}

/** Plain colour: no grain, vignette or bloom over it (pages/_app.js). */
PatchPage.post = false;
