# Twin: agent rules

The office's fork of open-light-master. Start at `docs/index.md`; the
decision is ADR 0055 in Atlas.

- Keep upstream mergeable: Match lives in its own files (`lib/match*.ts`,
  `lib/patch.ts`, `pages/match.tsx`, `pages/patch.tsx`, `components/match/`);
  touch upstream files only where the table in `docs/index.md` says.
- Test before handing over: `npm test`, `npx tsc --noEmit -p .`,
  `npx biome check` on the files changed. Look at `/match?fake` at 1440 x 900
  and phone size, on a dev server on a port of your own (`npx next dev -p
  3457`): 8790 may be the owner's, with the meter on it.
- Every number Match shows carries its ±. No target tighter than the meter
  repeats; facts about the real meter go in `docs/match.md`, Limits, dated.
- Opple's general matrix for everything; never upstream's three-matrix
  switch in Match.
- The patch is plain light: a page showing one sets `post = false`.
- The fork is public: no office addresses, names or credentials in it.
