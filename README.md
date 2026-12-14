Open Light Master
=================

https://opple-open.vercel.app/

A modified version of the open source web app by https://github.com/OlliV/open-light-master.

Added one tool: "Match"

An open source "web app" for the Opple Light Master 3 (III).

![TM-30 colour vector graphic of a simulated RGB LED, compared with CIE LED-B3](docs/tm30.jpg)

Features
--------

- Exposure meter (ISO, aperture, shutter, EV)
- Lux, ft⋅cd
- CCT, WB, Duv, Tint, CIE 1931
- CRI (Ra, R1-R14), TM-30 (Rf, Rg, CVG), TLCI, SSI
- Colour (CIELAB, Oklab)
- Spectrum (SPD)
- Circadian: melanopic EDI and α-opic quantities (CIE S 026), EML (WELL), blue-light hazard
- Flicker analysis (FFT, flicker index, IEEE 1789 risk)
- CSV Export, graph export, printable reports
- Memory Save/Recall, CIE reference illuminants (D, FL, LED)
- Match: a display's white against a saved reference, the R, G and B gain
  changes (0.1 %, with their uncertainty), ΔE2000 and ΔE76 (this fork; `docs/match.md`)

Usage
-----

Connects to the meter over Web Bluetooth, so use a Chromium based browser
(Chrome, Edge). Safari and Firefox don't support it. On iOS Bluefy works.

To run locally:

```
npm install
npm run dev
```
