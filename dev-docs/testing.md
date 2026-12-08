# Testing

How to decide where a test goes and what makes it trustworthy. For the
commands, see [development.md](development.md#checks).

## What each layer covers

| Layer                         | Runs in                           | Covers                                                                                                                            |
| ----------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unit (`test/*/`, `node:test`) | Node, no DOM                      | Logic that does not depend on browser behavior: glob matching, frame path bookkeeping, rect aggregation, hinter state transitions |
| E2E (`test/e2e/`, Playwright) | Chromium with the built extension | Anything whose result depends on how the browser behaves: layout, hit testing, shadow DOM, slots, iframes, focus, storage events  |

Pick the layer by asking whether the behavior under test is the browser's or
ours. If a unit test would need a fake that reproduces browser behavior
(layout, `elementFromPoint`, slot assignment, the composed tree, frame
messaging), write an E2E test instead.

### Fakes in unit tests

Fake only at the boundary between knavi's own parts: `chrome.runtime`
messages, `chrome.storage`, and the views that a controller drives (as
`test/content-root/hinter.test.ts` does for `HintView`). A fake there encodes
knavi's own contract, which the test can own.

Do not fake browser semantics. A fake DOM encodes what the test author
believes the browser does, so it cannot catch a bug that comes from that
belief being wrong, and most frame, shadow-root and slot bugs so far were of
that kind. Existing fakes such as `FakeNode` in `test/dom/elements.test.ts`
stay, but do not extend them to model more browser behavior; cover that in
E2E.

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

### E2E fixture pages

Each page in `docs/tests/` guards one behavior. When a fix needs a new case,
add a new page rather than adding elements to an existing one, so a failure
points at one behavior.

## Regression tests for fixes

A fix comes with a test that fails without the fix. Before opening the pull
request, revert the fix locally, run the test, and confirm it fails for the
reason the fix addresses. Say in the pull request that you did.

If no test can reproduce the bug (for example, it needs a real site or user
action that a fixture page cannot set up), say why in the pull request
instead.

## Waiting in E2E tests

Never sleep for a fixed time; the `no-fixed-wait-in-e2e` ast-grep rule
rejects `waitForTimeout`, a `setTimeout` or `setInterval` inside
`new Promise(...)`, `await setTimeout(...)`, and `sleep(N)`-style helpers (see
[ast-grep/rules/README.md](../ast-grep/rules/README.md) for the exact forms). A
bounded polling loop that re-checks its condition, or a deadline timer, may opt
out with `// ast-grep-ignore: no-fixed-wait-in-e2e -- WHY: <reason>` on the
line before the reported line (see `test/e2e/fixtures.ts`); the reason is
required. A fixed sleep is either too long (slow) or too short on a loaded CI
runner (flaky). Wait for something the extension does:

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

CI retries a failed E2E test up to twice but fails the run if a test passed
only on a retry (`failOnFlakyTests`). Retries keep the rest of the run going;
they do not hide a race. Fix the race, or if it is a known one you cannot fix
yet, open an issue and mark the test with `test.fixme` linking it.

## Coverage

`npm run test:coverage` reports unit test coverage over every file in `src/`,
including files no test imports (shown as 0%). Use it to find logic without
unit tests, not as a target: there is no threshold, and modules that only an
E2E test can meaningfully cover are expected to stay low.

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
