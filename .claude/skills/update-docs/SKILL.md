---
name: update-docs
description: Checks whether the change of docs/{name}.md makes a page of the docs site (apps/docs) false or brings something users would look up, and edits the site only then; the usual result is no change. Run by ship-feature before the release, or standalone.
argument-hint: "{name}"
allowed-tools: Bash Agent
---

# Update Docs

`.claude/guidance/feature-pipeline.md` applies; `<C>` is its § Subagent contract.

1. `grep -m1 '^Kind:' docs/{name}.md` prints `Kind: chore` → print `OK: no docs change — chore` and stop.
2. `./scripts/diff.sh {name} docs --main -- apps/api apps/web apps/state-worker packages ':!packages/iac' ':!packages/db' ':!packages/demo-video' ':!*/tests/*' ':!*.test.*'` → `OK: <diff path> — <f> files, …`. `0 files` → print `OK: no docs change — nothing users see` and stop; `FAIL:` → print it and stop.
3. Spawn `implementer`: "Check the docs site for run {name}: follow § Brief of `.claude/skills/update-docs/SKILL.md` exactly. Diff: `<diff path>`. Spec: `docs/{name}.md`. Stage: <the ledger's `.stage`, or `./scripts/stage.sh`'s line>. <C>"
4. Print its first line. It is this skill's verdict; commit nothing (ship-feature commits the pages).

## Brief

Input: the diff and the code on disk; the spec is context only. Edit only `apps/docs/`; no change is the usual result.

1. **Decide.** Search the pages for what the diff changes, by its old and its new words (`git grep -niE '<labels, nouns, numbers>' -- apps/docs`), and read each page with a hit. Two reasons to edit, and no third:
   - (a) The change makes a sentence on the site false.
   - (b) With the change, users can do or have to know something they would look up: you can write down the question in their words, no page answers it, and neither does the app where it comes up. Never (b): a fix, a restyle, a renamed or moved control, faster or internal behavior, an edge case, an error text, a retry, a timing or threshold, or that the change is new.

   A change behind a flag, or off in production, isn't there until you can show it is on for everybody.

2. **Edit** only what step 1 calls for.
   - (a): correct the sentence where it stands, at about its old length, on every page that says it; never add an exception below it. Delete what describes something that is gone, a whole page together with its `docs.json` entry.
   - (b): add at most 80 words to the page a user would open first, replacing before adding. Add a page only for a capability with a name people would search for: at most 300 words, listed in `docs.json`.
   - Write as the pages do: one home per fact and a link from elsewhere; app names in bold as the app has them; no click paths, prices, screenshots, "now", "new" or "previously"; nothing about how Huglead works inside, no vendors, models, scoring, tool or field names.
   - Shorten a page that outgrows about 450 words (`wc -w`) in the same edit.
3. **Prove** every sentence you wrote or changed. Open the code that decides it (the handler, condition or constant), never the spec, a comment or UI copy that says the same. Then look for a case where it doesn't hold: another role, way to sign in, lead source, setting or state, or a second cause of the same effect. If there is one, make the sentence more general or drop it; never list the exceptions.
4. **Verify.** `./dx.sh bun run turbo run type-check lint --filter=@huglead/docs`. Fix every failure.

Reply `OK: no docs change — <why>`; or `OK: <pages> — <what> (<added> words)`, then per edit `<page:line> — <the sentence that was false, or the user's question> — <file:line that decides it>`; or `FAIL: <reason>`, with your edits undone.
