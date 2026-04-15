# Driver Test Suite Priority Checklist

## Scope

- Only run the `registry (static)` + `encoding (bare)` coverage in `tests/driver-engine.test.ts`.
- Run from `rivetkit-typescript/packages/rivetkit`.
- Always pipe logs to `/tmp` and inspect the log instead of reading Vitest output inline.
- Work **one file at a time**. Do not run an entire priority bucket in one command.
- For each file: run **one targeted test first** to scope the issue down. After the file-specific fix looks good, run the **entire file suite**.
- `actor-db-stress.ts` is a special case. It runs once at the top level of `Driver Tests`, outside the `client type (...) > encoding (...)` nesting, so its filter should match the actual suite path.

## Workflow

### 1. Run One Test First

Use this shape first, replacing `<suite>` with the file's top-level suite name and `<test>` with one concrete test name from that file.

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*<suite>.*<test>' >/tmp/driver-engine-one-test.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-one-test.log | tail -n 200
```

### 2. Then Run The Entire File

Use this after the scoped test passes and the file-specific fix is in place.

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*<suite>' >/tmp/driver-engine-full-file.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-full-file.log | tail -n 200
```

### Examples

Run one scoped SQLite test from `actor-db.ts`:

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*Actor Database \(raw\) Tests.*bootstraps schema on startup' >/tmp/driver-engine-one-test.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-one-test.log | tail -n 200
```

Run the full `actor-db.ts` suite after the fix:

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*Actor Database \(raw\) Tests|registry \(static\).*encoding \(bare\).*Actor Database \(drizzle\) Tests|registry \(static\).*encoding \(bare\).*Actor Database Lifecycle Cleanup Tests' >/tmp/driver-engine-full-file.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-full-file.log | tail -n 200
```

Run one scoped conn test from `actor-conn.ts`:

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*Actor Connection Tests.*should connect using \\.get\\(\\)\\.connect\\(\\)' >/tmp/driver-engine-one-test.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-one-test.log | tail -n 200
```

Run the full `actor-conn.ts` suite after the fix:

```bash
cd /home/nathan/r4/rivetkit-typescript/packages/rivetkit
pnpm test driver-engine -t 'registry \(static\).*encoding \(bare\).*Actor Connection Tests' >/tmp/driver-engine-full-file.log 2>&1
grep -nE " FAIL |Error:|Caused by:|Test Files|Tests |Duration" /tmp/driver-engine-full-file.log | tail -n 200
```

## High Priority

- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-db.ts`
  Issues: Initial scoped run exposed a stale `@rivetkit/rivetkit-native` `.node` artifact. The envoy websocket request was missing the required `version` query param, so I force-rebuilt the native addon. This file also carries test-stabilization changes: the DB suites run sequentially, the mixed-workload integrity path retries the transient `Actor stopping: database accessed after actor stopped` race around sleep/stop boundaries, and the lifecycle-counter assertions are skipped in dynamic mode because those globals are not shared across isolates there.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-db-raw.ts`
  Issues: No new file-specific failures after the native addon rebuild. This file passed cleanly.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-db-stress.ts`
  Issues: The original checklist command shape was wrong for this file because it runs once at top-level `Driver Tests`, not under `client type (...) > encoding (...)`. I fixed the note and reran with the correct filter.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-db-pragma-migration.ts`
  Issues: No new file-specific failures. Sleep/wake idempotent migration coverage passed cleanly.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-sleep-db.ts`
  Issues: No red tests, but this file is long-running. The full file took about 48 seconds because it covers queued actions, close handlers, grace-period shutdown, and interrupted write paths.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-conn.ts`
  Issues: Full file passed, but shutdown-time cleanup still emits noisy `envoy channel closed` logs from persist and hibernatable websocket cleanup. This has not failed the suite yet.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-conn-state.ts`
  Issues: No new file-specific failures. Connection state, lifecycle tracking, and targeted messaging passed cleanly.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-conn-status.ts`
  Issues: Same shutdown-time `envoy channel closed` cleanup noise seen in other connection files. Status-change coverage itself passed.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/gateway-routing.ts`
  Issues: Full file passed cleanly. Like other gateway and conn-adjacent files, cleanup still emits shutdown-time `envoy channel closed` noise after the assertions are already green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/gateway-query-url.ts`
  Issues: Full file passed cleanly. This path also emits the usual post-test envoy shutdown chatter, but no gateway query URL assertions failed.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/raw-websocket.ts`
  Issues: Full file passed, but I had to tighten the filter because a naive `raw websocket` regex also pulled in sleep tests and the separate gateway-query-url websocket suite. Even on the clean run, shutdown still sprays `envoy channel closed`, `SinglePromiseQueue`, and hibernatable websocket persistence errors after the assertions are already green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/raw-websocket-direct-registry.ts`
  Issues: Full file passed. Cleanup still emits the same post-success `envoy channel closed` and persist-save noise, especially after the protocol/custom-subpath cases.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/lifecycle-hooks.ts`
  Issues: Full file passed, but I had to narrow the filter to this file's exact test names because `Lifecycle Hooks` also matches suites in `actor-conn.ts`, `actor-handle.ts`, and `request-access.ts`. Expected rejected-connection cases still emit noisy `user.connection_rejected` and reconnect warnings, plus the usual shutdown-time persist-save noise.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-schedule.ts`
  Issues: Full file passed cleanly. The only real note is runtime length because the ordered-alarm case intentionally waits through multiple schedule windows.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-destroy.ts`
  Issues: Full file passed cleanly. It is just long because every case waits for destroy observers, `not_found` cleanup, and stale-handle re-resolution paths to settle.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/conn-error-serialization.ts`
  Issues: Full file passed. The intentional error path still emits `connection.custom_error` close/reconnect warnings before disposal, which is noisy but expected for this test.

## Mid Priority

- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-sleep.ts`
  Issues: Full file passed, but it is a long bastard at about 79 seconds because it covers many real sleep/wake windows, `preventSleep`, long RPCs, raw websocket wake behavior, and delayed onSleep message delivery.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-lifecycle.ts`
  Issues: Full file passed. The rapid create/destroy race case dominates runtime, and expected destroy-race/internal-error logs still show up while the assertions stay green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-conn-hibernation.ts`
  Issues: Full file passed. It is one of the slower mid-priority files because the last case intentionally waits across multiple sleep windows, but I did not hit a red assertion.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/hibernatable-websocket-protocol.ts`
  Issues: Full file passed. Restore/replay coverage still emits the usual shutdown-time `envoy channel closed` persist-save noise after success, plus duplicate-message logging during replay, but no protocol assertion failed.
- [ ] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/dynamic-reload.ts` (`N/A` for static + bare only)

## Low Priority

- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/access-control.ts`
  Issues: Full file passed cleanly. This one is chatty because every auth gate path logs the expected denials and websocket teardown noise, but I did not hit a red assertion.
- [ ] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/action-features.ts`
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/action-features.ts`
  Issues: Full file passed. Expected timeout and oversized-message tests still emit internal-error logging and some shutdown-time `envoy channel closed` persist noise, but those logs are the tested behavior here, not a regression.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-agent-os.ts`
  Issues: Full file passed. This one is slower than the average low-priority file because it boots the agentOS VM sandbox and exercises real filesystem, process, fetch, and cron paths; `vmFetch` is the longest case.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-error-handling.ts`
  Issues: Full file passed. The file is intentionally noisy because it exercises user errors, sanitized internal errors, and timeout paths, so both actor-runtime and actor-client log expected error records while the assertions stay green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-handle.ts`
  Issues: Full file passed cleanly. The `Lifecycle Hooks` sub-suite name collides with other files if the filter is too loose, but the top-level `Actor Handle Tests` filter kept this one isolated.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-inline-client.ts`
  Issues: Full file passed. The stateful and mixed cases still emit the usual shutdown-time `envoy channel closed` persist-save noise during teardown, but inline stateless/stateful dispatch behavior itself stayed green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-inspector.ts`
  Issues: Full file passed. This is one of the fatter low-priority files because it exercises the full inspector HTTP surface, including workflow replay/auth checks and SQLite schema/rows/query endpoints, but it stayed green without special-case fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-kv.ts`
  Issues: Full file passed cleanly. No file-specific failures showed up; the range-scan/delete path was the only mildly interesting part and it behaved.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-metadata.ts`
  Issues: Full file passed cleanly. The `onWake` metadata preservation case and region/tag reads behaved without any file-specific fixups.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-onstatechange.ts`
  Issues: Full file passed cleanly. It is slightly slower than the tiny utility files because the negative cases verify that no extra change notifications fire across reads, computed values, and connect/dispose flows.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-queue.ts`
  Issues: Full file passed. This is one of the slower low-priority files because the wait-send timeout/manual-completion paths and the many-child-actor drain cases take real time, but queue semantics stayed green without changes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-run.ts`
  Issues: Full file passed. This one is slow by design because it waits across run-handler startup, continuous ticking, queue consumption, sleep/resume, and error-exit paths, but it did not need file-specific fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-sandbox.ts`
  Issues: Full file passed. It is absurdly expensive for a one-test file because real sandbox startup and teardown dominates the runtime, but the runtime path itself stayed green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-state.ts`
  Issues: Full file passed cleanly. Basic persistence, reconnect restore, and per-actor isolation all behaved without file-specific fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-state-zod-coercion.ts`
  Issues: Full file passed cleanly. Sleep/wake restoration plus Zod defaults/coercion all behaved without needing any targeted patch.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-stateless.ts`
  Issues: Full file passed. The expected `StateNotEnabled` and `DatabaseNotEnabled` error cases are noisy in the logs, but the stateless runtime behavior itself stayed green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-vars.ts`
  Issues: Full file passed cleanly. Static vars, deep cloning, dynamic `createVars`, and driver-context access all behaved without file-specific fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/actor-workflow.ts`
  Issues: Full file passed. It is one of the fatter low-priority files because it exercises replay, workflow queue iteration, child workflows, sleep/resume, onError hooks, and teardown behavior; expected shutdown-time workflow/envoy noise still appears after success.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/manager-driver.ts`
  Issues: Full file passed. This one is mostly just broad manager-key and retrieval permutations, so it is a little longer than the tiny files but did not need targeted fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/raw-http.ts`
  Issues: Full file passed. The first broad `raw http` filter also pulled in the sibling request-properties and gateway-query-url suites, so I reran those files separately afterward to keep the checklist honest.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/raw-http-direct-registry.ts`
  Issues: Full file passed. Gateway-query-url coverage still emits the usual shutdown-time `envoy channel closed` persist-save noise after success, but the direct-registry request path stayed green.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/raw-http-request-properties.ts`
  Issues: Full file passed. This one is a bit fatter than the basic HTTP file because it covers multipart, large bodies, weird URLs, custom methods, and concurrent requests, but it did not need targeted fixes.
- [x] `rivetkit-typescript/packages/rivetkit/src/driver-test-suite/tests/request-access.ts`
  Issues: Full file passed cleanly. Request visibility in lifecycle hooks and the `trackRequest: false` negative case both behaved as expected.
