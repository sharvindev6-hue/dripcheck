# Contributing to DripCheck

Thanks for helping improve DripCheck. This repository is maintained by
[sharvindev6-hue](https://github.com/sharvindev6-hue). It is a private project:
contributions are accepted at the maintainer's discretion.

Read [`AGENTS.md`](AGENTS.md) before you start. Its attribution and
commit-granularity rules apply to humans and automated tools alike.

## Setup

You need Node 22+ (see `.nvmrc`) and Docker for the local Supabase stack.

```bash
git clone https://github.com/sharvindev6-hue/dripcheck.git
cd dripcheck
npm ci
cp .env.example .env.local
```

Start Supabase, put the two `NEXT_PUBLIC_*` values printed by
`npx supabase status` into `.env.local`, then run `npm run dev`. The full
walkthrough is in the [README](README.md#run-it-locally).

## Checks

Run these before opening a pull request:

```bash
npm run check        # lint + typecheck + unit tests
npm run verify:engine
npm run build
```

CI runs the same commands on every pull request. A pull request that fails CI
will not be reviewed.

## Commits

- Commit in small, logically scoped units. A feature should arrive as a series
  of coherent commits (schema or config, core logic, API route, UI, tests,
  docs), not as one large batch.
- Use a conventional prefix: `feat:`, `fix:`, `test:`, `docs:`, `chore:`,
  `refactor:`, `perf:`, or `ci:`.
- Never create empty, whitespace-only, or no-op commits. They do not count on
  the contribution graph and they pollute the history.
- Write the subject in the imperative mood and keep it under about 72
  characters.

## Attribution

This repository intentionally shows only human maintainers in its contributor
list.

- Commit with your own Git identity.
- Do not add `Co-Authored-By` trailers naming an AI tool, `Generated with ...`
  footers, or any similar attribution to commits, pull requests, issues, or
  files.
- Do not push a commit that carries agent attribution. See [`AGENTS.md`](AGENTS.md)
  for the full rule and the pre-push check.

## Pull requests

1. Branch from `main` and keep the branch focused on one change.
2. Add tests for behaviour changes and update the docs that describe them.
3. Describe the problem, the change, and how you verified it.
4. Let CI pass before requesting review.

## Security

Please do not open a public issue for a vulnerability. Report it privately to
the maintainer with reproduction steps and the affected route or file.

## License

This is a private project. All rights reserved. Contributing does not grant a
license to reuse the code.
