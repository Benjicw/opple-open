# Match

`/match`: one display's white against a saved reference white, through the
Light Master III. Code: `lib/match.ts`; tests: `test/match.test.ts`.

## Using it

1. **Reference.** On the reference display, open `/match` and hold the meter
   flat on the middle of the patch. When the average is full (`n 16/16`),
   SAVE AS REFERENCE. Lift the meter, put it back, wait for a full average,
   ADD PLACEMENT; two to four placements (placing the meter is the larger
   error, below).
2. **The display to match.** Open `/match` on it (or PATCH WINDOW, dragged to
   it, on a second screen of the same computer), the meter on its patch.
3. **Its primaries.** READ PRIMARIES: the patch shows red, green, blue and
   white, 8 samples each, the meter held still. The page says whether R + G +
   B came to the white (within 3 % and 0.002 u'v', or read again) and whether
   the reference is made of this display's light.
4. **Follow the gains.** Change the display's R, G and B gains by the % shown,
   wait for a full average, repeat. With primaries read off the display it
   takes about one round; with the assumed ones 3 to 10.
5. **Done** when the badge reads MATCHED TO 0.1 %. WITHIN THE NOISE means
   nothing is left the meter can see at this average: raise Samples averaged
   to the number the page gives, or, when the reference's own ± is the limit
   (the page says so), add placements to the reference.

The gains are changes in light, % of each channel's present gain. A monitor
whose OSD gain scales the signal before its gamma moves light about 2.2 % per
1 % of gain: the next round shows it; scale the presses by what one did.

## Readouts

| Readout | What |
| --- | --- |
| R, G, B gain | the change in each channel's light that puts the white on the reference's chromaticity, %, ±1 σ |
| ΔE2000, ΔE76 | CIEDE2000 and CIE76 with the reference as the Lab white (it reads L\* 100, a\* 0, b\* 0) |
| a\* b\* | where the live white sits from the reference: − a\* greener, − b\* bluer |
| Δu'v' | CIE 1976 |
| Brightness | live Y over the reference's, % |
| MATCHED TO 0.1 % | every channel within 0.1 % and known to ±0.1 % |
| WITHIN THE NOISE | every channel within 0.1 % or twice its ± |
| x, y, CCT, Duv, lux | both whites, as this meter reads them (off by up to 0.04 on screens, below) |

**Hold**: MAX (default) no channel goes up, for a monitor with its gains at
the top; GREEN green stays; BRIGHTNESS the white also lands on the
reference's luminance. The ΔE count brightness only under BRIGHTNESS;
otherwise the live white is scaled to the reference's Y first (colour alone).

## Method

- **XYZ** from the six bands through Opple's general matrix, always. The app's
  switch between three matrices by a guess at the light would put a white and
  its primaries through different matrices.
- **The average** keeps the last N samples (8-256, default 16) of each
  sample's unsmoothed bands; upstream's smoothing is not used. A sample 6 σ
  off the mean, or the last three 4 σ off, starts a new average (the meter
  moved, the screen changed). After the patch changes, answers within 800 ms
  and the next one are dropped.
- **±** per band `sqrt(s²/n + q²)`, `q` a count's rounding while the noise is
  under half a count; carried through every number by moving each band by its
  ±, reference and live; root sum of squares. The reference's share is kept
  apart (`fromRef`): a longer live average does not shrink it, more placements
  do. On the simulated meter the page's
  B readout scattered 0.28 % over 25 averages against ±0.33 % shown.
- **Placements**: each scaled to their mean Y, so brightness scatter is kept
  apart (it adds to Brightness's ±, and to all under BRIGHTNESS); a band's ±
  is the placements' scatter over √k and their noise together.
- **Gains**: `g = k · P⁻¹ · xyz(target, 1)`, `P` the display's matrix (columns
  R, G, B) scaled so `P · (1,1,1)` is the live white; `k = 1/max(g)` (MAX),
  `1/g_G` (GREEN), `Y_ref` (BRIGHTNESS). Shown as `(g − 1) × 100`.
- **Primaries** read off the display are kept as this meter's bands of R, G
  and B (`Display.bands`), their XYZ through the same matrix as the whites:
  through it a narrow blue reads Y below zero, which has no chromaticity, but
  the three add to the white exactly, so the step is exact in the meter's own
  terms. Assumed: Rec.2020's chromaticities. The patch asks for
  `color(rec2020 1 0 0)` and so on: Chrome clips to the screen's own primaries
  at full drive (checked, Chrome 158).
- **Same light**: the reference's six bands fitted with the display's three
  primaries (least squares, each band relative); RMS left over above 3 % warns.

## Limits

| Fact | Size | Source |
| --- | --- | --- |
| Placement, not noise, is the error | 0.0007 u'v', 1.6 % between two placements; ±0.0001 noise each | the office LM3 on this Mac, 12 Dec 2026 |
| Absolute x, y on screens | a D65 XDR read x 0.294 y 0.292; a simulated D65 LCD x 0.299 y 0.294 | the LM3, 12 Dec; `lib/match-sim.ts` |
| Between kinds of screen the meter's match is not a true one | simulated LCD matched to an OLED: ΔE00 17 true; iPhone and this Mac: 22 | `test/match.test.ts`; 13 Dec 2026 |
| A white read beyond Duv ±0.02 is misread light | iPhone OLED read Duv −0.043 | 13 Dec 2026 |
| Assumed primaries | Rec.709's took up to 9 rounds (LCD) or ran away (OLED); Rec.2020's 3-10 | the simulation |
| Noise at a screen | ±0.3 % per channel at 16 samples on the simulated meter (120 lux); the real meter's is unmeasured | `lib/match-fake.ts` |

Between displays of one kind (same panel and backlight), a match the meter
reads is a true one whatever its own error: their whites are mixtures of the
same three lights. Between kinds the meter's matrix error decides; the page
says so (same-light check, Duv flag) and a trim by eye is the remedy.

## Patch

The field left of the panel on a screen 960 px or wider: black, the patch
centred at 100, 50, 25 or 10 % of its area (small for an OLED's brightness
limiter); white, red, green, blue, black. FULL SCREEN shows the numbers along
the bottom, dim. `/patch` is the patch alone: from PATCH WINDOW it follows the
page; by itself (any computer, no meter) click for full screen, W R G B K
colour, 1-4 size.

## Saved state

`localStorage` `olm_settings.match`: references (with their placements'
bands), displays read, the choices. EXPORT writes `olm-match-YYMMDD.json`
(`format: olm-match/1`); IMPORT merges by id, the same id replaced.

## Rejected

- The Python bridge on the Mac (Twin, ADR 0054): replaced by Web Bluetooth in
  the browser on the computer being matched; its LUT loop and item colour are
  in Atlas's history (`cfe38c0c`).
- Standard primaries by the display's gamut (sRGB, P3): the LM3 reads screens
  wide; Rec.709 sent the simulated loop away on an OLED.
- Matching in band space: exact within a kind, meaningless across kinds.
- Upstream's smoothed bands: the low-pass filter's samples are correlated and
  give no ± of their own.
