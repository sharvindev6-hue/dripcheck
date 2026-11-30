# Agent instructions

## Contribution attribution

This repository must show only human maintainers in its contributor list.

- Never add an agent, assistant, or bot account as an author, co-author, committer, or contributor.
- Never add `Co-Authored-By` trailers naming an AI tool, `🤖 Generated with ...` footers, or any similar attribution to commit messages, pull requests, issues, or files.
- Commit using the repository owner's configured Git identity only. Before every commit, check `git log -1 --format='%B'` and the author line: if an agent name appears, rewrite the commit before it is pushed.
- Never push a commit that carries agent attribution, and never rewrite history in a way that drops a human author's work.
- Before pushing to a shared branch, check history with `git log --format='%an <%ae>%n%B' | grep -iE 'codebuff|opencode|generated with|co-authored-by: .*agent'` and expect no matches.
