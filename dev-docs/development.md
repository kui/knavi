# Development

## Setup

Tool versions are managed by [mise](https://mise.jdx.dev/). Run `mise install`
and `npm ci` first. Also point Git at the hooks in `.githooks/` so the
pre-commit hook runs: `git config core.hooksPath .githooks`.

## Lock files

`mise.lock` locks the tools in `mise.toml`. Dependabot does not update it:

- Node: `mise lock --bump`
- arbitre: `mise lock arbitre@<version>`, which also updates `mise.toml`

The mise version that CI installs is the `version` input of every
`jdx/mise-action` step in `.github/workflows/`. Update all of them together.

`.github/workflows/actions.lock` locks the actions that the workflows use. It
is written by the [`gh actions-lock`](https://github.com/github/gh-actions-lock)
extension of the GitHub CLI
(`gh extension install github/gh-actions-lock`). The workflows name actions by
version tag, and the lock file holds the commit that runs. After adding a
workflow or changing a `uses:`, run:

```sh
gh actions-lock
```

## Build

| Command         | Output                                                              |
| --------------- | ------------------------------------------------------------------- |
| `npm run build` | Debug build in `build/`                                             |
| `npm run watch` | Rebuilds `build/` on changes in `src/` and serves `docs/` over HTTP |
| `npm run zip`   | Minified build in `build/`, packed into `knavi-<version>.zip`       |

Load `build/` with "Load unpacked" on `chrome://extensions` (Developer mode).

## Checks

- `npm run lint`: oxlint (with type-aware rules), Prettier, `tsc`, the changelog
  fragment check, ast-grep, and
  [arbitre](https://arbitre.jdx.dev) (GitHub Actions workflows, their lock file
  and `dependabot.yml`; installed by `mise install`). `npm run fix` applies the
  oxlint and Prettier fixes.
- `npm run test`: unit tests under `test/` (except `test/browser/` and
  `test/e2e/`), run with `node:test`.
- `npm run check`: both of the above, as CI runs them.
- `npm run test:e2e`: Playwright tests: the browser unit tests in
  `test/browser/`, and the tests in `test/e2e/` against the extension in
  `build/`, so run `npm run build` first. The first run needs
  `npx playwright install chromium`. The test pages are in `docs/tests/`,
  served at `http://127.0.0.1:8787/tests/` during the run. The run fails if
  the port is already in use, for example by an E2E run in another worktree;
  set `KNAVI_E2E_PORT` to run on another port.
- `npm run test:coverage`: unit tests with a coverage report over all of
  `src/`.

Before writing or changing a test, read [testing.md](testing.md): which layer
a test belongs in, what may be faked, and how to wait in Playwright tests.

## Code conventions

- Event-hook wiring belongs in the entry-point files (`src/background.ts`,
  `src/content-all.ts`, `src/content-root.ts`, `src/options.ts`,
  `src/popup.ts`); the ast-grep rule `entry-point-event-wiring` enforces it
  (see [ast-grep/rules/README.md](../ast-grep/rules/README.md)). Modules under
  `src/{name}/` export handler functions or objects, and the entry point wires
  them up.
- Comment only on project-specific reasons that the code and the platform's
  documentation cannot convey. Do not explain what an API, manifest key, or
  platform feature does (e.g. what `match_origin_as_fallback` covers), even
  with a `WHY:` prefix. The `require-comment-rationale` lint rules check only
  the form of a comment; see
  [ast-grep/rules/README.md](../ast-grep/rules/README.md) for the prefixes and
  exemptions.
- Model values (data that is copied, spread, compared, or sent in messages or
  storage, such as `RectJSON` and the helpers in `src/dom/rects.ts`) as plain
  objects typed by interfaces, with helper functions, not classes. Use a class
  for a component that owns mutable state, DOM nodes, listeners, or timers, or
  takes its dependencies in its constructor, and where the platform requires
  one (`extends Error`, `extends HTMLElement`).
- Build and release scripts are TypeScript files in `scripts/`, run with
  `tsx` from `package.json`, so they also work on Windows, where npm runs
  scripts through `cmd`; do not add shell scripts. A script that exports
  functions for other scripts or tests runs its own work only under
  `if (import.meta.main)`.

## DOM changes after hinting starts

Hints are a snapshot of the page taken when hinting starts: the frames whose
content script is running when the hint session starts, and the DOM each of
them sees when it collects its elements. Changes after that are not followed,
whether they happen while hints are being collected, while they are shown, or
after they are removed:

- Elements or iframes added, removed, reordered, or moved.
- A frame whose content script starts after the session started. It does not
  hear that the session started, so it gets no hints in that session.
- A frame whose document is replaced, such as an iframe's initial
  `about:blank` document replaced by the page it loads.

Hints may then be misplaced, point at empty space, or be missing. This is the
intended behavior; do not add code to handle it.

Following DOM changes would mean tracking targets, hints, and frames as they
change, which adds a lot of state to manage for little benefit: hinting
sessions are short, and starting a new one picks up the current DOM.

## Changelog

For a user-visible change, add a changelog fragment as described in
[changelog/unreleased/README.md](../changelog/unreleased/README.md).

## Release

1. Check the version in [package.json](../package.json)
2. Run `npm run changelog` to combine the fragments in `changelog/unreleased/`
   into `changelog/<Version>.md`, and replace the TODO on its line 3 with a
   one-line digest of the release. Reorder entries within a section if needed
3. Open a pull request with them and merge it
4. Create and push the release tag by either:
   - Running the [tag-for-release workflow](https://github.com/kui/knavi/actions/workflows/tag-for-release.yaml)
     on GitHub Actions ("Run workflow" button, or `gh workflow run tag-for-release.yaml`)
   - Running `npm run tag` locally and pushing the tag
5. Bump minor version in [package.json](../package.json) for next release
