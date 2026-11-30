# Agent instructions

## Contribution attribution

This repository must show only human maintainers in its contributor list.

- Never add an agent, assistant, or bot account as an author, co-author, committer, or contributor.
- Never add `Co-Authored-By` trailers naming an AI tool, `🤖 Generated with ...` footers, or any similar attribution to commit messages, pull requests, issues, or files.
- Commit using the repository owner's configured Git identity only. Before every commit, check `git log -1 --format=%B` and the author line: if an agent name appears, rewrite the commit before it is pushed.
- Never push a commit that carries agent attribution, and never force a rewrite that drops a human author's work.
- Check history with `git log --format='%an <%ae>%n%B' | grep -iE 'codebuff|generated with|co-authored-by: .*agent'` before pushing to a shared branch.

## Commit granularity

The owner wants a steady, visible commit history on the default branch.

- Never land a batch of work as one large commit. Split it into small, logically scoped commits and land them one at a time.
- A substantial feature or fix should produce at least 5 commits, each a coherent unit: schema or config, core logic, API route, UI, tests, docs.
- Commit as each piece is finished instead of saving everything for a single commit at the end.
- Every commit must be a real change that builds on its own. Never create empty, whitespace-only, or no-op commits to raise the count: they do not count on the contribution graph and they damage the history.
