# Twin

The office's fork of [open-light-master](https://github.com/OlliV/open-light-master)
(OLM), a web app for the OPPLE Light Master III over Web Bluetooth. Ours adds
**Match** (`/match`): a saved reference white, and the change in R, G and B gain
(to 0.1 %, with its ±), ΔE2000 and ΔE76 that bring another display's white to
it. ADR 0055 (supersedes the Python bridge of ADR 0054).

| | |
| --- | --- |
| Source | `twin/` = `github.com/theglitchco/open-light-master` (public fork, GPL-3.0); `upstream` = `OlliV/open-light-master` |
| Runs in | Chrome or Edge on the computer whose screen is matched (macOS, Windows), or Chrome on Android. Not Safari or Firefox; on iPhone, Bluefy |
| Address | `http://localhost:8790/match` on that computer. Web Bluetooth needs `localhost` or HTTPS |
| Meter | the office's Light Master III. One connection at a time: close the Opple app |
| Saved state | the browser's `localStorage`, key `olm_settings`, field `match`: per browser and per address (`localhost:8790` and `localhost:3000` do not share) |
| Without the meter | `/match?fake`: a simulated LM3 on two simulated LCDs (`lib/match-fake.ts`) |

## Starting

1. `cd ~/lab/twin && npm ci && npm run build && npx next start -p 8790`
   (Node 22 works; upstream asks for 26 and only warns).
2. Open `http://localhost:8790/setup` in Chrome. Parameters: Poll rate 4 Hz
   (read when connecting; the default 1 Hz fills a 16-sample average in 16 s).
3. Wake the meter; Device: connect, pick the Light Master.
4. `http://localhost:8790/match`. How to match: [Match](match.md).

## What the fork changes

| File | What |
| --- | --- |
| `pages/match.tsx`, `components/match/` | the Match page and its patch |
| `pages/patch.tsx`, `lib/patch.ts` | the patch alone, in a window of its own, kept in step by `BroadcastChannel('olm-match')` |
| `lib/match.ts` | the maths: window, uncertainty, references, primaries, gains, ΔE |
| `lib/match-sim.ts`, `lib/match-fake.ts` | a simulated LM3 and displays (the tests and `?fake`) |
| `test/match.test.ts` | 26 tests |
| `lib/ble/lm3.ts` | each sample's unsmoothed bands (`bands`, `bandUnit`); the matrices exported |
| `lib/global.ts` | `match` in the saved settings |
| `pages/_app.js` | a page with `post = false` gets no WebGPU grain, vignette or bloom (the patch must be plain light) |
| `pages/index.tsx` | Match in the menu |

## Checks

- `npm test` (upstream's tests and Match's), `npx tsc --noEmit -p .`,
  `npx biome check` on changed files (upstream's own files carry lint errors
  of their own: `npm run lint` fails on upstream's main too).
- In a browser, on a port of the check's own (`npx next dev -p 3457`):
  `/match?fake` at 1440 x 900 and at phone size (Playwright from
  `backstage/app/node_modules`, the system Chrome).

## Upstream

Our commits sit on `main` above upstream's. To take upstream's work:
`git fetch upstream && git merge upstream/main`, then the checks. Upstream
files touched are few (table above, last four rows) to keep merges small.

## Pages

- [Match](match.md): using it, the method, the numbers' limits.
