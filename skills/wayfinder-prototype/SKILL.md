---
name: wayfinder-prototype
description: Create or update an independent Wayfinder prototype canvas and make it appear in the Prototypes sidebar. Use for design boards outside a map, including an optional standalone GitHub issue or an issue-free canvas with feedback to the creating T3 Code thread.
---

# Standalone Wayfinder prototypes

Work in the target repository. Use the current task's own thread and GitHub account. A map ticket stays in its map, including when archived. If a ticket has a native parent or is listed in a map, follow the project's map workflow instead. A standalone issue uses its GitHub issue number. Do not create a map or issue just to publish a canvas.

1. Pick a stable lowercase, hyphenated task ID. Use an unnumbered name like `checkout-flow` for an issue-free canvas or `42-checkout-flow` for standalone issue 42. Use branch `prototype/<task-id>` with board `prototypes/<task-id>/index.html` and adjacent `config.js`. Work on the matching existing branch for revisions. Respect unrelated changes, existing boards and project worktree instructions.
2. For a new board run `node <skill-dir>/scripts/create.mjs <task-id>` from the target root. Add `--mobile` for a phone board. If the skill was copied without its assets, pass `--source <trusted-wayfinder-checkout>`. It uses Wayfinder's generator, adds the shared canvas runtime only if missing, and refuses to overwrite a board. For an existing board edit that board directly.
3. Read the board's README. Author the actual options, descriptive title, question, and tradeoffs. Use relative paths and the project's components and design language. For flow comparisons, give the overview and each option its own named page with individual states. Preserve previous rounds. Never put T3 credentials or thread identifiers in the repository.
4. Run `node prototypes/<task-id>/tools/check.mjs`. Verify the actual board at both fitted and actual size and check both themes. Follow the project’s poster instructions. Where available, run `bun run canvas:poster prototypes/<task-id>` after final edits. Never substitute an unrelated poster.
5. Publish only when authorized. Commit the relevant board and any new shared runtime on its prototype branch. Push that branch. Never merge a prototype into the default branch as part of publishing it. On an issue-linked board, use T3 Code's `link_issue` tool for that exact issue in this thread.
6. After every push register the full pushed SHA locally with the current account. Use the actual thread URL from T3 Code, including both identifiers, for an issue-free board. Extract the URL from a Markdown link if needed. Never take a thread from a board, issue body or arbitrary repository file. Omit `--thread` for an issue-linked board.

```sh
node <skill-dir>/scripts/register.mjs --repo OWNER/REPO --branch prototype/checkout-flow --sha FULL_SHA --thread T3_THREAD_URL
node <skill-dir>/scripts/register.mjs --repo OWNER/REPO --branch prototype/42-checkout-flow --sha FULL_SHA
```

Registration checks the remote branch and board, then records the repository locally. An issue-free board can send notes only on a machine with a registration for that exact version and T3 environment. If the original thread is unavailable, report the copy fallback. Do not claim delivery or send test notes.

7. Refresh Prototypes in the running Wayfinder app. Confirm the correct titled board opens from the repository group, then share its actual gallery or board URL. Discover the app's current local origin and use the board link from the gallery. Do not invent a map, ticket or custom link. For an issue-linked board include the GitHub issue fallback. Describe simulated data and any unverified behavior.
