import { PATCH_CSS, type Patch, patchSide } from 'lib/patch';
import type { Ref } from 'react';
import css from './match.module.css';

/**
 * The field the meter is held against: black, with the patch centred at its share of the
 * area. In full screen (or the patch window) the numbers run along the bottom, dim.
 */
export default function PatchField({
	patch,
	lines,
	fieldRef,
}: {
	patch: Patch;
	lines?: readonly string[];
	fieldRef?: Ref<HTMLDivElement>;
}) {
	const side = patchSide(patch.size);
	return (
		<div
			ref={fieldRef}
			className={css.field}
			role="img"
			aria-label={`Patch: ${patch.colour}, ${patch.size} % of the field`}
		>
			<div className={css.patch} style={{ background: PATCH_CSS[patch.colour], width: side, height: side }} />
			{lines && lines.length > 0 && (
				<div className={css.strip} aria-hidden>
					{lines.map((l) => (
						<span key={l}>{l}</span>
					))}
				</div>
			)}
		</div>
	);
}
