import MyHead from 'components/MyHead';
import css from 'components/match/match.module.css';
import PatchField from 'components/match/PatchField';
import Title from 'components/Title';
import { Alert, Button, Dialog, IconButton, Page, Segmented, Select, TextField } from 'components/ui';
import downloadBlob from 'lib/download_blob';
import { fmt } from 'lib/format';
import { useGlobalState } from 'lib/global';
import { getDateTime } from 'lib/locale';
import {
	ASSUMED,
	compare,
	type Display,
	exportState,
	type Hold,
	importState,
	looksLike,
	type MatchState,
	newId,
	OTHER_LIGHT,
	otherLight,
	type Reading,
	type Reference,
	type Result,
	readPrimaries,
	referenceWhite,
	samplesFor,
	Window,
} from 'lib/match';
import { createFakeLm3, isFake } from 'lib/match-fake';
import { DEFAULT_PATCH, PATCH_SIZES, type Patch, type PatchColour, type PatchMessage, patchChannel } from 'lib/patch';
import { Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULTS: MatchState = { refs: [], displays: [], ref: null, display: ASSUMED.id, hold: 'max', size: 16 };
/** After the patch changes, answers arriving this soon may hold the old light; the next one too. */
const SETTLE_MS = 800;
/** Samples per patch when reading a display's primaries. */
const PRIMARY_SAMPLES = 8;
const PRIMARY_STEPS: PatchColour[] = ['red', 'green', 'blue', 'white'];

/** A signed number with a true minus, and "0.0" for nought. */
function signed(v: number, digits: number) {
	if (!Number.isFinite(v)) return '—';
	const s = Math.abs(v).toFixed(digits);
	if (Number(s) === 0) return s;
	return `${v < 0 ? '−' : '+'}${s}`;
}
const pm = (u: number, digits: number) => (Number.isFinite(u) ? `±${u.toFixed(digits)}` : '');

function useMatch() {
	const [raw, setRaw] = useGlobalState('match');
	const s: MatchState = { ...DEFAULTS, ...raw };
	const update = useCallback(
		(change: Partial<MatchState> | ((s: MatchState) => Partial<MatchState>)) =>
			setRaw((prev) => {
				const cur = { ...DEFAULTS, ...prev };
				return { ...cur, ...(typeof change === 'function' ? change(cur) : change) };
			}),
		[setRaw]
	);
	return [s, update] as const;
}

/** What it takes to know the match to 0.1 %. */
function toTargetAdvice(result: Result, n: number) {
	const need = samplesFor(result.unc, result.fromRef, n);
	if (!Number.isFinite(need)) {
		const r = result.fromRef;
		return `The reference is known to ±${Math.max(r.r, r.g, r.b).toFixed(1)} % (its placements scatter): add placements to it for 0.1 %.`;
	}
	return need <= 256
		? `For 0.1 % the average needs about ${need} samples (Samples averaged, below).`
		: `0.1 % would take about ${need} samples here: below what this meter repeats at this light. A brighter screen helps.`;
}

/** What the strip in full screen and the patch window show. */
function stripLines(result: Result | null, reading: Reading | null, size: number, status: string | null) {
	if (status) return [status];
	if (!result) return reading ? [`n ${reading.n}/${size}`] : [];
	const v = result.value;
	return [
		`R ${signed(v.r, 1)}   G ${signed(v.g, 1)}   B ${signed(v.b, 1)} %`,
		`ΔE00 ${fmt(v.de00, 2)}   ΔE76 ${fmt(v.de76, 2)}`,
		`n ${reading?.n ?? 0}/${size}${result.toTarget ? '   MATCHED TO 0.1 %' : result.matched ? '   WITHIN THE NOISE' : ''}`,
	];
}

export default function Match() {
	const [meas] = useGlobalState('res_lm_measurement');
	const [lm3, setLm3] = useGlobalState('lm3');
	const [running, setRunning] = useGlobalState('running');
	const [saturated] = useGlobalState('res_lm_saturated');
	const [hz] = useGlobalState('hz');
	const [avg] = useGlobalState('avg');
	const [s, update] = useMatch();

	// --- the window of samples -----------------------------------------------------------
	const win = useRef<Window>(null);
	if (!win.current) win.current = new Window(s.size);
	const [, setTick] = useState(0);
	const lastMeas = useRef<unknown>(null);
	const ignoreUntil = useRef(0);
	const skip = useRef(0);
	const arrivals = useRef<number[]>([]);

	const restart = useCallback(() => {
		win.current.clear();
		ignoreUntil.current = Date.now() + SETTLE_MS;
		skip.current = 1;
		setTick((t) => t + 1);
	}, []);

	useEffect(() => {
		if (win.current.size !== s.size) {
			win.current.resize(s.size);
			setTick((t) => t + 1);
		}
	}, [s.size]);

	useEffect(() => {
		if (meas === lastMeas.current) return;
		lastMeas.current = meas;
		const now = Date.now();
		arrivals.current = [...arrivals.current.slice(-9), now];
		if (!meas.bands || !meas.bandUnit || saturated.length) return;
		if (now < ignoreUntil.current) return;
		if (skip.current > 0) {
			skip.current--;
			return;
		}
		win.current.add(meas.bands, meas.bandUnit);
		setTick((t) => t + 1);
	}, [meas, saturated]);

	const reading = win.current.reading();
	const a = arrivals.current;
	const rate = a.length > 2 ? ((a.length - 1) * 1000) / (a[a.length - 1] - a[0]) : Number.NaN;

	// --- the simulated meter (?fake) -----------------------------------------------------
	const [fakeWanted, setFakeWanted] = useState(false);
	useEffect(() => setFakeWanted(new URLSearchParams(window.location.search).has('fake')), []);
	useEffect(() => {
		if (!fakeWanted || lm3) return;
		const f = createFakeLm3();
		f.startMeasuring(1000 / hz, avg);
		setLm3(f);
		setRunning(true);
	}, [fakeWanted, lm3, hz, avg, setLm3, setRunning]);
	const fake = isFake(lm3) ? lm3 : null;

	// --- the patch, here and in a window of its own ---------------------------------------
	const [patch, setPatch] = useState<Patch>(DEFAULT_PATCH);
	const patchNow = useRef<Patch>(DEFAULT_PATCH);
	const field = useRef<HTMLDivElement>(null);
	const channel = useRef<BroadcastChannel | null>(null);
	const showPatch = useCallback(
		(change: Partial<Patch>) => {
			const was = patchNow.current;
			const next = { ...was, ...change };
			patchNow.current = next;
			setPatch(next);
			if (next.colour !== was.colour) restart();
			channel.current?.postMessage({ type: 'patch', patch: next } satisfies PatchMessage);
			if (fake) fake.show(next.colour);
		},
		[restart, fake]
	);

	// --- reading a display's primaries ----------------------------------------------------
	const [run, setRun] = useState<null | { step: number; got: Reading[] }>(null);
	const [message, setMessage] = useState<string | null>(null);
	useEffect(() => {
		if (!run || !reading || reading.n < PRIMARY_SAMPLES) return;
		if (!looksLike(PRIMARY_STEPS[run.step] as 'red' | 'green' | 'blue' | 'white', reading.bands)) {
			// not the colour asked for: shown late, or the meter is not on the patch; wait for it
			restart();
			return;
		}
		const got = [...run.got, reading];
		if (got.length < PRIMARY_STEPS.length) {
			setRun({ step: got.length, got });
			showPatch({ colour: PRIMARY_STEPS[got.length] });
			return;
		}
		setRun(null);
		showPatch({ colour: 'white' });
		try {
			const read = readPrimaries(got[0], got[1], got[2], got[3]);
			const d: Display = {
				id: newId(),
				name: `Display ${getDateTime(new Date())}`,
				created: Date.now(),
				...read,
			};
			update((m) => ({ displays: [...m.displays, d], display: d.id }));
			setMessage(null);
		} catch {
			setMessage('No light read on one of the patches: is the meter on the patch?');
		}
	}, [run, reading, showPatch, update, restart]);
	const startPrimaries = () => {
		setMessage(null);
		setRun({ step: 0, got: [] });
		showPatch({ colour: PRIMARY_STEPS[0] });
	};
	const cancelPrimaries = () => {
		setRun(null);
		showPatch({ colour: 'white' });
	};

	// --- the comparison -------------------------------------------------------------------
	const ref = s.refs.find((r) => r.id === s.ref) ?? null;
	const display = s.displays.find((d) => d.id === s.display) ?? ASSUMED;
	const refWhite = useMemo(() => {
		try {
			return ref ? referenceWhite(ref) : null;
		} catch {
			return null;
		}
	}, [ref]);
	let result: Result | null = null;
	if (refWhite && reading && reading.n >= 2 && patch.colour === 'white' && !run) {
		try {
			result = compare(refWhite, reading, display, s.hold);
		} catch {
			result = null;
		}
	}
	const light = refWhite ? otherLight(refWhite, display) : null;

	const status = run
		? `Reading ${PRIMARY_STEPS[run.step].toUpperCase()} ${reading?.n ?? 0}/${PRIMARY_SAMPLES}: ${PRIMARY_STEPS[run.step]} under the meter`
		: patch.colour !== 'white'
			? `Patch ${patch.colour}: the comparison is of white`
			: null;
	const lines = stripLines(result, reading, s.size, status);

	useEffect(() => {
		const ch = patchChannel();
		channel.current = ch;
		return () => {
			ch?.close();
			channel.current = null;
		};
	}, []);
	const linesKey = lines.join('\n');
	useEffect(() => {
		const ch = channel.current;
		if (!ch) return;
		ch.postMessage({ type: 'readout', lines: linesKey.split('\n') } satisfies PatchMessage);
		ch.onmessage = (e: MessageEvent<PatchMessage>) => {
			if (e.data?.type !== 'hello') return;
			ch.postMessage({ type: 'patch', patch } satisfies PatchMessage);
			ch.postMessage({ type: 'readout', lines: linesKey.split('\n') } satisfies PatchMessage);
		};
	}, [linesKey, patch]);

	// --- references ------------------------------------------------------------------------
	const [name, setName] = useState('');
	const full = !!reading && reading.n >= s.size;
	const saveReference = () => {
		if (!reading) return;
		let cct = '';
		try {
			const w = referenceWhite({ placements: [{ ...reading, at: 0 }] });
			cct = ` ${fmt(compare(w, reading, display, 'max').value.refCCT)} K`;
		} catch {
			// no light: saved all the same, the comparison will say so
		}
		const r: Reference = {
			id: newId(),
			name: name.trim() || `${getDateTime(new Date())}${cct}`,
			created: Date.now(),
			placements: [{ ...reading, at: Date.now() }],
		};
		update((m) => ({ refs: [...m.refs, r], ref: r.id }));
		setName('');
	};
	const lastPlaced = ref ? Math.max(...ref.placements.map((p) => p.at)) : 0;
	const placedSinceLift = !!ref && win.current.started <= lastPlaced;
	const addPlacement = () => {
		if (!ref || !reading) return;
		update((m) => ({
			refs: m.refs.map((r) =>
				r.id === ref.id ? { ...r, placements: [...r.placements, { ...reading, at: Date.now() }] } : r
			),
		}));
	};
	const [confirmDelete, setConfirmDelete] = useState<null | { kind: 'ref' | 'display'; id: string; name: string }>(
		null
	);
	const doDelete = () => {
		if (!confirmDelete) return;
		const { kind, id } = confirmDelete;
		if (kind === 'ref')
			update((m) => ({ refs: m.refs.filter((r) => r.id !== id), ref: m.ref === id ? null : m.ref }));
		else
			update((m) => ({
				displays: m.displays.filter((d) => d.id !== id),
				display: m.display === id ? ASSUMED.id : m.display,
			}));
		setConfirmDelete(null);
	};
	const fileInput = useRef<HTMLInputElement>(null);
	const doExport = () => {
		const day = new Date().toISOString().slice(2, 10).replaceAll('-', '');
		downloadBlob(
			new Blob([JSON.stringify(exportState(s), null, 1)], { type: 'application/json' }),
			`olm-match-${day}.json`
		);
	};
	const doImport = async (file: File) => {
		try {
			const r = importState(s, JSON.parse(await file.text()));
			update(r.state);
			setMessage(`Imported ${r.refs} reference(s) and ${r.displays} display(s).`);
		} catch (e) {
			setMessage(e instanceof Error ? e.message : 'Not a Match export');
		}
	};

	const openWindow = () => window.open('/patch', 'olm-patch', 'popup=yes,width=960,height=640');
	const fullScreen = () => field.current?.requestFullscreen?.().catch(() => {});

	const v = result?.value;
	const u = result?.unc;
	const words: string[] = [];
	if (v && u) {
		if (Math.abs(v.bb) > Math.max(0.1, 2 * u.bb)) words.push(v.bb < 0 ? 'bluer' : 'yellower');
		if (Math.abs(v.a) > Math.max(0.1, 2 * u.a)) words.push(v.a < 0 ? 'greener' : 'more magenta');
	}

	return (
		<Page data-fit="">
			<MyHead title="Match" />
			<Title jp="色合わせ">OLM - Match</Title>
			<div className={css.layout}>
				<PatchField patch={patch} lines={lines} fieldRef={field} />
				<div className={css.panel}>
					{!lm3 && (
						<Alert severity="info">
							Connect the meter in <Link href="/setup">Setup</Link>, or try a{' '}
							<a href="/match?fake">simulated meter</a>.
						</Alert>
					)}
					{lm3 && !running && <Alert severity="info">Press ▶ in the bar to start measuring.</Alert>}
					{saturated.length > 0 && (
						<Alert severity="warning">Saturated at {saturated.join(', ')} nm: turn the screen down.</Alert>
					)}
					{message && (
						<Alert severity="info" onClose={() => setMessage(null)}>
							{message}
						</Alert>
					)}

					<div className={css.readouts}>
						<div className={css.state}>
							<span>
								n {reading?.n ?? 0}/{s.size}
							</span>
							<span>{Number.isFinite(rate) ? `${rate.toFixed(1)} samples/s` : ''}</span>
							{status && <span>{status}</span>}
							{result?.toTarget && <span className={css.matched}>MATCHED TO 0.1 %</span>}
							{result?.matched && !result.toTarget && (
								<span className={css.matched}>WITHIN THE NOISE</span>
							)}
						</div>

						<section className={css.channels} aria-label="Change each channel needs">
							{(['r', 'g', 'b'] as const).map((c) => (
								<div className={css.channel} key={c}>
									<span className={css.label}>{c.toUpperCase()} gain</span>
									<span className={css.big}>{v ? `${signed(v[c], 1)}` : '—'}</span>
									<span className={css.pm}>{u ? `${pm(u[c], 1)} %` : '%'}</span>
								</div>
							))}
						</section>
						<div className={css.deltas}>
							<div className={css.channel}>
								<span className={css.label}>ΔE2000</span>
								<span className={css.mid}>{v ? fmt(v.de00, 2) : '—'}</span>
								<span className={css.pm}>{u ? pm(u.de00, 2) : ''}</span>
							</div>
							<div className={css.channel}>
								<span className={css.label}>ΔE76</span>
								<span className={css.mid}>{v ? fmt(v.de76, 2) : '—'}</span>
								<span className={css.pm}>{u ? pm(u.de76, 2) : ''}</span>
							</div>
						</div>
						<div className={css.facts}>
							<div>
								<span className={css.label}>a* b*</span>
								<span>{v ? `${signed(v.a, 2)} ${signed(v.bb, 2)}` : '—'}</span>
								<span className={css.pm}>{words.join(', ')}</span>
							</div>
							<div>
								<span className={css.label}>Δu′v′</span>
								<span>{v ? fmt(v.duv, 4) : '—'}</span>
								<span className={css.pm}>{u ? pm(u.duv, 4) : ''}</span>
							</div>
							<div>
								<span className={css.label}>Brightness</span>
								<span>{v ? `${signed(v.dY, 1)} %` : '—'}</span>
								<span className={css.pm}>{u ? pm(u.dY, 1) : ''}</span>
							</div>
						</div>
					</div>
					{result?.matched && !result.toTarget && reading && (
						<p className={css.note}>{toTargetAdvice(result, reading.n)}</p>
					)}
					<p className={css.note}>
						{s.hold === 'brightness'
							? 'ΔE count brightness too. '
							: 'ΔE count colour alone: the live white is scaled to the reference’s brightness first. '}
						The gains are changes in light, % of each channel as it is now; the ± is the meter’s noise and
						the reference’s placements, not where the meter sits on this screen.
					</p>
					{result && result.misread.length > 0 && (
						<Alert severity="warning">
							The meter misreads the {result.misread.join(' and the ')} white (Duv{' '}
							{fmt(result.misread[0] === 'reference' ? v.refDuv : v.liveDuv, 3)}): no display’s white sits
							that far from the locus. Between screens of different kinds the match can be far from a true
							one.
						</Alert>
					)}

					<section className={css.section} aria-label="Reference">
						<span className={css.label}>Reference</span>
						<div className={css.row}>
							<Select
								label="Reference"
								value={s.ref ?? ''}
								options={[
									{ value: '', label: 'None' },
									...s.refs.map((r) => ({
										value: r.id,
										label: `${r.name}${r.placements.length > 1 ? ` (${r.placements.length} placements)` : ''}`,
									})),
								]}
								onValueChange={(id) => update({ ref: id || null })}
								width="100%"
							/>
						</div>
						<div className={css.row}>
							<TextField
								label="Name"
								value={name}
								onValueChange={setName}
								width="16ch"
								style={{ margin: 0 }}
							/>
							<Button
								variant="primary"
								sfx="confirm"
								disabled={!reading || reading.n < 4 || patch.colour !== 'white' || !!run}
								onClick={saveReference}
							>
								Save as reference
							</Button>
							<Button
								disabled={!ref || !full || placedSinceLift || patch.colour !== 'white' || !!run}
								onClick={addPlacement}
								title="Lift the meter, put it back, wait for a full window, then add: placing it is the larger error"
							>
								Add placement
							</Button>
							{ref && (
								<IconButton
									label={`Delete ${ref.name}`}
									size="small"
									onClick={() => setConfirmDelete({ kind: 'ref', id: ref.id, name: ref.name })}
								>
									<Trash2 />
								</IconButton>
							)}
						</div>
						{refWhite && (
							<p className={css.note}>
								{refWhite.placements} placement{refWhite.placements > 1 ? 's' : ''}, {refWhite.n}{' '}
								samples
								{refWhite.placements > 1
									? `; they scatter ${fmt(refWhite.scatter, 4)} u′v′ and ${fmt(refWhite.uYrel * Math.sqrt(refWhite.placements) * 100, 1)} % in brightness`
									: '; lift and put back to add placements: placing the meter is the larger error'}
								.
							</p>
						)}
						{ref && placedSinceLift && refWhite && (
							<p className={css.note}>For another placement, lift the meter and put it back first.</p>
						)}
						<div className={css.row}>
							<Button onClick={doExport} disabled={!s.refs.length && !s.displays.length}>
								Export
							</Button>
							<Button onClick={() => fileInput.current?.click()}>Import</Button>
							<input
								ref={fileInput}
								className={css.hidden}
								type="file"
								accept="application/json,.json"
								onChange={(e) => {
									const f = e.target.files?.[0];
									if (f) doImport(f);
									e.target.value = '';
								}}
							/>
						</div>
					</section>

					<section className={css.section} aria-label="This display">
						<span className={css.label}>This display’s primaries</span>
						<div className={css.row}>
							<Select
								label="Primaries"
								value={display.id}
								options={[
									{ value: ASSUMED.id, label: ASSUMED.name },
									...s.displays.map((d) => ({ value: d.id, label: d.name })),
								]}
								onValueChange={(id) => update({ display: id })}
								width="100%"
							/>
						</div>
						<div className={css.row}>
							{run ? (
								<Button variant="emergency" onClick={cancelPrimaries}>
									Stop
								</Button>
							) : (
								<Button disabled={!lm3 || !running} onClick={startPrimaries}>
									Read primaries
								</Button>
							)}
							{display.bands && (
								<IconButton
									label={`Delete ${display.name}`}
									size="small"
									onClick={() =>
										setConfirmDelete({ kind: 'display', id: display.id, name: display.name })
									}
								>
									<Trash2 />
								</IconButton>
							)}
						</div>
						{!display.bands && (
							<p className={css.note}>
								Assumed primaries steer in 3 to 10 rounds. Read them off this display (red, green, blue,
								white on the patch, {PRIMARY_SAMPLES} samples each, the meter held still) and about one
								round does it.
							</p>
						)}
						{display.additivity && (
							<p className={css.note}>
								R + G + B came to the white within {fmt(Math.abs(display.additivity.dY), 1)} % and{' '}
								{fmt(display.additivity.duv, 4)} u′v′
								{Math.abs(display.additivity.dY) > 3 || display.additivity.duv > 0.002
									? ': too far. Read them again with the meter held still.'
									: '.'}
							</p>
						)}
						{light !== null &&
							(light > OTHER_LIGHT ? (
								<Alert severity="warning">
									The reference is not made of this display’s light (its bands fit to{' '}
									{fmt(light * 100, 0)} %): the meter’s match between kinds of screen can be far from
									a true one.
								</Alert>
							) : (
								<p className={css.note}>
									The reference is made of this display’s light (fits to {fmt(light * 100, 1)} %): a
									match here is a true one.
								</p>
							))}
					</section>

					<section className={css.section} aria-label="Settings">
						<span className={css.label}>Hold</span>
						<Segmented<Hold>
							label="Hold"
							value={s.hold}
							onValueChange={(hold) => update({ hold })}
							options={[
								{ value: 'max', label: 'Max' },
								{ value: 'green', label: 'Green' },
								{ value: 'brightness', label: 'Brightness' },
							]}
						/>
						<p className={css.note}>
							{
								{
									max: 'No channel goes up: for a monitor whose gains are at the top.',
									green: 'Green stays; red and blue move.',
									brightness: 'The white lands on the reference’s brightness too.',
								}[s.hold]
							}
						</p>
						<div className={css.row}>
							<Select
								label="Samples averaged"
								value={String(s.size)}
								options={[8, 16, 32, 64, 128, 256].map((n) => ({ value: String(n), label: String(n) }))}
								onValueChange={(n) => update({ size: Number(n) })}
								width="12ch"
							/>
							<Button onClick={restart}>Restart average</Button>
						</div>
						{Number.isFinite(rate) && rate < 1.5 && (
							<p className={css.note}>
								{rate.toFixed(1)} samples a second: a faster Poll rate (Setup, before connecting) fills
								the average sooner.
							</p>
						)}
					</section>

					<section className={css.section} aria-label="Patch">
						<span className={css.label}>Patch</span>
						<Segmented<PatchColour>
							label="Patch colour"
							value={patch.colour}
							onValueChange={(colour) => showPatch({ colour })}
							options={(['white', 'red', 'green', 'blue', 'black'] as PatchColour[]).map((c) => ({
								value: c,
								label: c[0].toUpperCase() + c.slice(1),
							}))}
						/>
						<Segmented<string>
							label="Patch size"
							value={String(patch.size)}
							onValueChange={(n) => showPatch({ size: Number(n) })}
							options={PATCH_SIZES.map((n) => ({ value: String(n), label: `${n} %` }))}
						/>
						<div className={css.row}>
							<Button onClick={fullScreen}>Full screen</Button>
							<Button onClick={openWindow}>Patch window</Button>
						</div>
						<p className={css.note}>
							Hold the meter flat on the middle of the patch. Patch window: drag it to the screen being
							matched, click it for full screen. On a phone, open /patch on the screen being matched.
						</p>
					</section>

					{fake && <FakePanel fake={fake} />}

					{v && u && (
						<table className={css.details}>
							<thead>
								<tr>
									<th />
									<th>x</th>
									<th>y</th>
									<th>CCT</th>
									<th>Duv</th>
									<th>lux</th>
								</tr>
							</thead>
							<tbody>
								<tr>
									<td>Reference</td>
									<td>{fmt(v.refX, 4)}</td>
									<td>{fmt(v.refY, 4)}</td>
									<td>{fmt(v.refCCT)}</td>
									<td>{fmt(v.refDuv, 4)}</td>
									<td>{fmt(v.refLux, 1)}</td>
								</tr>
								<tr>
									<td>Live</td>
									<td>{fmt(v.liveX, 4)}</td>
									<td>{fmt(v.liveY, 4)}</td>
									<td>{fmt(v.liveCCT)}</td>
									<td>{fmt(v.liveDuv, 4)}</td>
									<td>{fmt(v.liveLux, 1)}</td>
								</tr>
								<tr>
									<td>±</td>
									<td>{fmt(u.liveX, 4)}</td>
									<td>{fmt(u.liveY, 4)}</td>
									<td>{fmt(u.liveCCT)}</td>
									<td>{fmt(u.liveDuv, 4)}</td>
									<td>{fmt(u.liveLux, 1)}</td>
								</tr>
							</tbody>
						</table>
					)}
					{v && (
						<p className={css.note}>
							The meter’s own x, y on a screen are off by up to 0.04 (it reads screens’ narrow primaries
							wide); differences between screens of one kind are what it reads well.
						</p>
					)}
				</div>
			</div>
			<Dialog
				open={!!confirmDelete}
				onOpenChange={(open) => !open && setConfirmDelete(null)}
				title={`Delete ${confirmDelete?.name ?? ''}?`}
				actions={
					<>
						<Button onClick={() => setConfirmDelete(null)}>Keep</Button>
						<Button variant="emergency" onClick={doDelete}>
							Delete
						</Button>
					</>
				}
			/>
		</Page>
	);
}

/** The patch is plain colour: no grain, vignette or bloom over it (pages/_app.js). */
Match.post = false;

function FakePanel({ fake }: { fake: ReturnType<typeof createFakeLm3> }) {
	const [, setTick] = useState(0);
	const [step, setStep] = useState('0.1');
	const d = fake.describe();
	const act = (f: () => void) => () => {
		f();
		setTick((t) => t + 1);
	};
	return (
		<section className={css.section} aria-label="Simulated meter">
			<span className={css.label}>Simulated meter</span>
			<div className={css.row}>
				<Segmented<'a' | 'b'>
					label="Screen under the meter"
					value={d.scene}
					onValueChange={(sc) => act(() => fake.scene(sc))()}
					options={[
						{ value: 'a', label: 'Screen A' },
						{ value: 'b', label: 'Screen B' },
					]}
				/>
				<Button onClick={act(fake.lift)}>Lift and put back</Button>
			</div>
			<div className={css.row}>
				<Segmented<string>
					label="Step"
					value={step}
					onValueChange={setStep}
					options={['0.1', '1'].map((v) => ({ value: v, label: `${v} %` }))}
				/>
				{(['R', 'G', 'B'] as const).map((c, i) => (
					<span key={c}>
						<Button onClick={act(() => fake.press(i as 0 | 1 | 2, -Number(step)))}>{c} −</Button>
						<Button onClick={act(() => fake.press(i as 0 | 1 | 2, Number(step)))}>{c} +</Button>
					</span>
				))}
			</div>
			<p className={css.note}>
				Screen A is a D65 LCD; screen B one of its kind, off it. B’s gains:{' '}
				{d.gains.map((g) => `${((g - 1) * 100).toFixed(1)} %`).join(', ')}.
			</p>
		</section>
	);
}
