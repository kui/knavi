# Testing

How to decide where a test goes and what makes it trustworthy. For the
commands, see [development.md](development.md#checks).

## What each layer covers

| Layer                                      | Runs in                           | Covers                                                                                                                                                            |
| ------------------------------------------ | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit (`test/*/`, `node:test`)              | Node, no DOM                      | Logic that does not depend on browser behavior: glob matching, frame path bookkeeping, rect aggregation, hinter state transitions                                 |
| Browser unit (`test/browser/`, Playwright) | Chromium without the extension    | One module of `src/` whose result depends on the DOM or layout of one document: hit testing, clipping, open shadow roots, slots                                   |
| E2E (`test/e2e/`, Playwright)              | Chromium with the built extension | Behavior that needs the extension or several modules together: iframes, closed shadow roots, focus, storage events, where a hint is drawn, what selecting it does |

Pick the layer by asking whether the behavior under test is the browser's or
ours. If a unit test would need a fake that reproduces browser behavior
(layout, `elementFromPoint`, slot assignment, the composed tree), write a
browser unit test instead. Write an E2E test when the behavior also needs
extension APIs, messages between frames, or the path from a key press to a hint
and its action.

When one module decides many cases, test each case in a browser unit test and
keep an E2E test or two that show the result reaches the hints. For example,
`test/browser/rect-detector.spec.ts` has the cases of clipped, covered and small
elements, and `test/e2e/visibility.spec.ts` checks that a clipped link's hint is
at its visible corner and that a covered button gets no hint.

### Browser unit tests

`loadModule()` in `test/browser/harness.ts` bundles one module of `src/` and
returns a handle to its exports, which a test passes to `evaluate()` together
with the elements to call them on. To test another module, add it to `Modules`
there. Set up the DOM first, with `page.setContent()` or by opening a page in
`docs/tests/`, and call `loadModule()` after that.

There is no extension in the page, so the only extension API is a stand-in for
`chrome.dom.openOrClosedShadowRoot()` that finds open shadow roots only. Do not
add stand-ins for other `chrome.*` APIs; a module that needs them belongs in
another layer.

These tests run as the `browser-unit` project of `npm run test:e2e`. They do not
need `build/`, so while working on one you can run them alone:

```sh
npx playwright test --project=browser-unit
```

### Fakes in unit tests

Fake only at the boundary between knavi's own parts: `chrome.runtime`
messages, `chrome.storage`, and the views that a controller drives (as
`test/content-root/hinter.test.ts` does for `HintView`). A fake there encodes
knavi's own contract, which the test can own.

Do not fake browser semantics. A fake DOM encodes what the test author
believes the browser does, so it cannot catch a bug that comes from that
belief being wrong, and most frame, shadow-root and slot bugs so far were of
that kind. Existing fakes such as `FakeNode` in
`test/content-all/hint-dedupe.test.ts` stay, but do not extend them to model
more browser behavior; cover that in a browser unit test.

Type a fake with the helpers in `test/support/fakes.ts` instead of a cast,
which `typescript/no-unsafe-type-assertion` rejects: `partial<T>()` checks the
names and types of the members, and `fake<T>()` only the names, for members
that are fakes themselves.

### Message ordering across frames

Hint session messages between frames, the background and content-root
arrive in no fixed order. `test/protocol/fake-bus.ts` wires several
`HinterClient` and `KeyboardHandlerContentAll` instances, the background hint
router and `HinterContentRoot` through a fake `chrome.runtime` /
`chrome.tabs`, and a bus decides when each message is delivered. Two tests use
it:

- `test/protocol/hint-session.test.ts` lets a fast-check scheduler
  (`schedulerBus`) pick the order of every delivery, reply and key event.
  After each run it checks that the frames agree with content-root, that every
  hint letter typed reaches the session the frame's input went to
  (`test/protocol/letter-invariant.ts`), and that the session can still be
  ended and restarted.
- `test/protocol/hint-session-regressions.test.ts` delivers by hand
  (`ManualBus`): each test is one named delivery order that broke, or could
  break, a session.

When a change touches that protocol (session ids, `SyncHintingState`,
`HinterClient`'s queue), extend the scheduler test with the invariant the
change relies on. When a bug comes from one known order, also add that order
to the regression file: random runs find a rare order only some of the time,
while a named case checks it on every run. To search harder, raise the run
count with `KNAVI_PROTOCOL_RUNS`:

```sh
KNAVI_PROTOCOL_RUNS=50000 npx tsx --test test/protocol/hint-session.test.ts
```

A failure prints the shrunk key events and delivery order, and the seed and
path to replay it with `fc.assert`'s `seed` and `path` options.

The fake delivers in any order, so it cannot catch a change that only delays
a message (for example, broadcasting `SyncHintingState(false)` after
`RemoveHintsInTab` settles instead of before); cover those in the
regression file.

### Property tests

For logic with an invariant that holds for any input, add a
[fast-check](https://fast-check.dev/) property in a `*.property.test.ts` file,
such as `test/lib/glob-trie.property.test.ts`. Compare with a simpler
reference (an equivalent `RegExp`, the shortest possible hint lengths) rather
than repeating the implementation, and keep the generated alphabet small so
that collisions and matches actually happen.

Before trusting a new property, break the code it covers and confirm that it
fails. A failure prints the shrunk counterexample, and the seed and path to
replay it with `fc.assert`'s `seed` and `path` options.

### Generated DOMs

`test/e2e/generated-dom.spec.ts` hints small DOM trees built by fast-check from
the parts in `test/e2e/generated-dom/dom.ts`: links, buttons, covers, clipping,
scrolled and transformed containers, fixed and sticky elements, open shadow
roots with and without slots, and same-origin iframes, plain and transformed.
It finds combinations that nobody wrote a fixture page for.
`test/e2e/generated-dom/probe.ts` judges the hints with `elementFromPoint` in
the page, and must not use code of `src/`:
every hint is on a target that can be pointed at there, no target has two hints,
and every link or button that shows enough of itself has one. Whether a hinted
target can be pointed at is judged without what a parent page draws over its
iframe ([#334](https://github.com/kui/knavi/issues/334)). Hinting the same tree
inside an open shadow root, an iframe and a scrolled container must give the
same targets. A tree with a fixed element skips the scrolled container, because
the element does not move with it.

CI runs a few trees from a fixed seed. After changing hint detection, placement
or the frame protocol, search new trees by raising the run count, which also
makes the seed random:

```sh
KNAVI_GENERATED_DOM_RUNS=300 npx playwright test generated-dom.spec
```

A failure prints the shrunk tree, the HTML it was rendered to, and the seed and
path to replay it with `fc.assert`'s `seed` and `path` options. Save the HTML as
a fixture page with its own test, so that the case is checked on every run.

When a case is missing, choose between the generator and a fixture page:

- Add a part to the generator when it can be nested with the others and the
  existing checks still say what is right, such as another way to clip, move or
  nest elements.
- Write a fixture page when the case needs its own expected result (which of two
  elements gets the hint, what the action does), does not combine with other
  parts, or is a known bug being fixed.

If a part runs into a bug that is not fixed yet, open an issue and leave the
combination out of the generator with a comment linking to it. Before trusting
a new part or check, break the code it covers and confirm that the test fails
with the default run count.

### Fixture pages

Both Playwright layers can open the pages in `docs/tests/`. Each page guards one
behavior. When a fix needs a new case, add a new page rather than adding
elements to an existing one, so a failure points at one behavior. For a small
DOM that only a browser unit test uses, pass the HTML to `page.setContent()`
instead.

## Regression tests for fixes

A fix comes with a test that fails without the fix. Before opening the pull
request, revert the fix locally, run the test, and confirm it fails for the
reason the fix addresses. Say in the pull request that you did.

If no test can reproduce the bug (for example, it needs a real site or user
action that a fixture page cannot set up), say why in the pull request
instead.

## Tests for changed conditions

Any change that adds or changes a condition in `src/` needs the same check for
each condition, whether it is a fix, a feature, a refactoring or a speedup. A
passing test run does not show that a test covers the condition.

List the conditions that the pull request adds or changes. Break them one at a
time (remove it, move its boundary, invert it), run the tests, and confirm that
one fails. If none does, add a test for the behavior that depends on the
condition. List in the pull request what you broke. When you change the
conditions again, for example after a review, break all of them again: an earlier
condition that now applies first can stop a test from reaching the one it was
written for.

Some conditions never change the result, such as one that only saves time, so no
test can fail. List them in the pull request too, with the reason, and give a
measurement for a speedup.

## The browser shared by E2E tests

Launching Chromium with the extension took most of the time of the E2E tests, so
the tests that use `test` from `test/e2e/fixtures.ts` share one browser per
Playwright worker. After each test, the fixture closes the pages that the test
opened and restores `chrome.storage.sync` and `chrome.storage.local`, so a test
does not have to undo its settings. `test/e2e/shared-browser.spec.ts` checks
this. After a failed test, Playwright starts a new worker and with it a new
browser.

Nothing else is reset. When writing a test:

- Set routes, init scripts and listeners on `page`, not on `context`.
- Use `ownBrowserTest` instead of `test` for a test that needs a fresh profile,
  switches the storage area (`_area`), or changes anything else that outlives its
  pages: listeners or globals in the service worker, cookies, permissions, or
  `localStorage`. It launches a browser for that test only, which adds about half
  a second. After a switch of the storage area, the background writes defaults,
  which could otherwise happen after the restore.
- Chromium accepts fewer than 120 writes a minute to `chrome.storage.sync`, and
  counts writes that change nothing. All the tests of a worker share that limit,
  and `setSettings()` fails beyond it. Pass all the settings in one call.

## Waiting in Playwright tests

Never sleep for a fixed time in `test/browser/` or `test/e2e/`; the
`no-fixed-wait-in-e2e` ast-grep rule rejects `waitForTimeout`, a `setTimeout` or
`setInterval` inside `new Promise(...)`, `await setTimeout(...)`, and
`sleep(N)`-style helpers (see
[ast-grep/rules/README.md](../ast-grep/rules/README.md) for the exact forms). A
bounded polling loop that re-checks its condition, or a deadline timer, may opt
out with `// ast-grep-ignore: no-fixed-wait-in-e2e -- WHY: <reason>` on the
line before the reported line (see `test/e2e/fixtures.ts`); the reason is
required. A fixed sleep is either too long (slow) or too short on a loaded CI
runner (flaky). Wait for something the page or the extension does:

- a locator assertion (`toBeVisible`, `toHaveCount`), which retries;
- `expect.poll` or `expect(...).toPass` for a value read through
  `evaluate`;
- a DOM signal from the content scripts, such as `knaviReady` on `<html>`,
  which content-all sets in each frame each time it finishes loading settings.
  `gotoTest` waits for it in every frame of the page. It is not set again when
  an in-page navigation re-matches the blacklist.

To check that something does not happen, first wait for a positive signal
that the extension has finished deciding, then assert the absence once. For
example, `spaceReachesPage` in `test/e2e/settings-storage.spec.ts` proves that
content-all has applied a blacklist match before asserting that no hints
appeared.

## Flaky tests

CI retries a failed E2E or browser unit test up to twice but fails the run if a
test passed only on a retry (`failOnFlakyTests`). Retries keep the rest of the
run going; they do not hide a race. Fix the race, or if it is a known one
you cannot fix yet, open an issue and mark the test with `test.fixme` linking
it.

## Coverage

`npm run test:coverage` reports unit test coverage over every file in `src/`,
including files no test imports (shown as 0%). Use it to find logic without
unit tests, not as a target: there is no threshold, and modules that only a
browser unit or E2E test can meaningfully cover are expected to stay low, since
the report does not count those tests.

## Mutation testing

[Stryker](https://stryker-mutator.io/docs/stryker-js/introduction/) changes
the code in `src/lib/` and `src/background/` one mutant at a time and runs
`npm run test` against each; a mutant that no test fails on has survived. Use
it to check now and then whether the assertions would catch a wrong result. It
is not part of CI and has no score threshold.

```sh
npm run test:mutation
```

A full run repeats the unit tests for every mutant and takes about an hour on a
16-thread machine. To check one module, narrow what is mutated:

```sh
npx stryker run --mutate src/lib/glob-trie.ts
```

The summary is printed at the end, and the full report is written to
`reports/mutation/mutation.html`. For each surviving mutant, add or tighten a
test, or open an issue. Some cannot be killed: they do not change behavior, or
only change a log message.

The settings are in [stryker.config.mjs](../stryker.config.mjs):

- The command test runner only sees the exit code of `npm run test`, so it
  cannot run just the tests that cover a mutant, and `--incremental` would not
  notice a changed test. Leave incremental mode off.
- `KNAVI_PROTOCOL_RUNS` defaults to 300 here to shorten each run. A mutant in
  the hint session protocol can survive only because of that; set the
  environment variable to 3000 to check one.
- A mutant that times out counts as detected. If many time out, the machine
  was too busy: stop other work or pass a lower `--concurrency`.
- A failed or interrupted run leaves its sandbox in `.stryker-tmp/`; delete it
  when you no longer need it.
