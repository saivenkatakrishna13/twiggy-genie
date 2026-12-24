# Task 15 UX polish and ordering-journey verification report

Date: 24 December 2026. Branch: local `main` at `668296b` (Task 14 pushed by Codex). Work is uncommitted and not pushed.

## 1. Summary and scope

Status: **OFFLINE PASS; live and hosted checks not run in Task 15.**

Task 15 reviewed the signed-in customer journey, fixed three reproducible UX/chat defects, added regression tests, and re-verified the local production build with an isolated browser fixture. No live Groq call, hosted change, real customer session, real microphone capture, commit, push or deployment ran. `.env.local` was not edited.

- Local production server: `127.0.0.1:3015` with dummy shell environment variables and `TWIGGY_MCP_URL=http://127.0.0.1:3015/mcp`.
- Browser fixture: headless Chrome over CDP, fresh profile per run, `/api/*` intercepted only in the browser (`Fetch` domain) and `/api/chat` scripted in the page through a test-only `fetch` wrapper. No mocks were added to application source.
- Fixture files (private, outside Git): `/tmp/twiggy-task15-browser.mjs`, `/tmp/twiggy-task15-baseline.json`, `/tmp/twiggy-task15-after.json`, screenshots in `/tmp/twiggy-task15-shots-baseline/` and `/tmp/twiggy-task15-shots-after/`. Screenshots use synthetic fixture data only (`test@example.test`, synthetic restaurants and dishes).
- Source changes: `src/lib/web/chat-state.ts`, `src/components/ChatPanel.tsx`, `src/components/BrowsePanel.tsx`, plus tests in `src/lib/web/chat-state.test.ts` and `src/components/components.test.tsx`.

## 2. Defects found, reproduction and fixes

| # | Defect | Reproduction | Fix | Regression |
| --- | --- | --- | --- | --- |
| 1 | Safe retry disappeared after a provider error that was followed by `end` | Ask Genie, send the Hinglish prompt, stream `error` (`model_rate_limited`) then `end`. The error notice appeared, but no “Try this message again” button. Baseline `quotaBefore.retry=false`, `quotaAfterSearch.retry=false`. | `end` no longer clears `retryable`. Retryability stays as decided by the error event and `canSafelyRetry`. | `chat-state.test.ts`: error + `end` keeps retry; mutation + error + `end` keeps retry blocked. Browser: retry appears before any mutation and after a read-only search; retry absent after `add_to_cart` attempt. |
| 2 | Draft was lost on quota errors inside an HTTP 200 stream (and on transport failure/stop) | Send `Budget ₹300 mein accha dinner suggest karo`, receive `error` then `end`. Baseline composer value was empty in all three quota cases and after interruption/stop. | `ChatPanel` keeps the sent text and restores it only if the composer is still empty when the stream fails, stops or ends with an error. A newly typed draft is never overwritten. Retry clears the restored text before retrying and restores it if the retry fails. | `draftAfterInterruptedTurn` unit tests; browser asserts the exact draft remains after quota error before search, after results, after a cart mutation, after interruption and after Stop. |
| 3 | Search button and filter chips were disabled while a search was pending | With a slow `dosa` search (900 ms mock delay), the submit button and quick chips were disabled. A customer could not start a newer search on a slow network; baseline `searchDisabled=true`, `chipDisabled=true`. | Removed `disabled={loading}` from the search submit, quick chips and Clear filters. The existing request sequence guard keeps only the latest response. The button keeps the accessible name “Find food” and exposes `aria-busy`; the results region still announces “Finding restaurants in …”. | `components.test.tsx`: loading markup has no `disabled` attribute on search/chip controls and keeps `aria-busy="true"`. Browser: second search starts normally, final results are Paneer Tikka only, slow stale dosa response does not replace them. |

Also changed: after an in-stream error, the global live-region message is “Genie could not finish the reply.” instead of the incorrect “Genie finished the reply.”.

No other reproducible defect was found in the exercised offline flows. Existing Task 14 guards for stale cart responses, latest-search ordering, order polling and dialog focus worked as intended.

## 3. Browser journey verification

Final fixture run: **23/23 steps passed**, zero console/runtime errors, zero horizontal overflow.

- Auth and profile: signed-out landing, login form validation, sign-in, onboarding (Bengaluru, vegetarian, peanut allergen, budget ₹500).
- Ordering journey: open menu → add Paneer Tikka → increase quantity → cart shows 2 items and ₹440 in header, panel and line total → review order → explicit Place order → “Order placed (simulated)” and empty cart → track order → timeline → cancel order with confirmation → status Cancelled and no Cancel button.
- Quantity/price consistency: header “Cart, 2 items”, cart panel 2 items/₹440, item line ₹440. A cart mutation after preview resets the preview and asks for review again (existing guard).
- Rapid searches: slow `dosa` (900 ms) then fast `paneer` (50 ms); both requests sent; latest Paneer Tikka result shown; stale Masala Dosa result hidden. Controls stayed enabled while loading.
- City change: Profile city to Pune → Browse shows Pune and refreshes the restaurant query.
- Stale cart response: delayed 900 ms `GET /api/cart` snapshot returned after a newer quantity increase. Final cart stayed 3 items / ₹660; old 2-item response did not overwrite it.
- Session expiry: `signedIn=false` then Orders “Refresh now” → signed-out landing with “Your session ended. Sign in again to continue.” and one status region.
- High-value second approval: cart ₹2,080 → preview shows above-₹2,000 warning → Place order shows “Second confirmation needed” → “Approve and place order” places the order; fixture order has `secondApprovalUsed=true`.
- Timeline and cancellation: cancelled before preparation after placement; a separate PREPARING fixture order with fixed timestamps shows progress 2, Order placed/Preparing, and no Cancel order button. This is a controlled fixture clock, not a live server clock test.
- Chat scripted scenarios (Hinglish `Budget ₹300 mein accha dinner suggest karo`):
  - Normal reply: draft clears after success; one request.
  - Quota error before search: one busy alert, draft restored, safe retry offered and sent with a message id.
  - Quota error after results: one new alert, verified result text `Verified vegetarian options under ₹300: Masala Dosa (₹120)` stays visible, draft restored, retry offered.
  - Quota error after cart mutation (`tool_start add_to_cart`, `tool_finish`, `cart_summary`): one alert, draft restored, retry button absent. No order was invented or placed.
  - Interrupted stream: composer is enabled, retry offered, draft restored.
  - Stop: Stop control appears during the delayed stream; Stop restores the draft and enables the composer. Switching Orders → Ask Genie keeps the composer usable and editable.
  - Limitation: the fixture’s browser check for the inline “Cart updated” card after the post-mutation failed turn returned false. The reducer test and existing chat components show the cart summary state is retained, so treat the card text check as unconfirmed in the browser rather than a pass.
- Dialog and keyboard: phone cart Sheet opens with `role="dialog"`, `aria-modal="true"`, accessible title and focus inside; Escape closes it and focus returns to the cart trigger. Tab order from the top reached Sign out, theme control, Change, Ask Genie, search input and Find food.

## 4. Visual, theme, motion and responsive coverage

Actual runs after fixes (all overflow checks passed, console errors empty):

- Viewports 320×820, 390×820, 768×820, 1024×820 and 1440×820, each in dark and light theme via `data-theme` and `twiggy-theme` storage: background switched between dark `rgb(23, 22, 20)` and light `rgb(255, 249, 240)`. No horizontal overflow. Only the intentionally small “Skip to content” link appeared below 24 px in the heuristic; it is a skip link, not a primary control.
- 200% zoom equivalent: 640 CSS px viewport at DPR 2; no horizontal overflow. This is a viewport emulation, not the browser zoom menu or OS display scaling.
- Reduced motion: `prefers-reduced-motion: reduce` matched; `.animate-rise` computed animation duration was `1e-05s` (effectively disabled). Scroll behavior remained `auto`.
- WebGL at 1440 px: live landing had 1 canvas and the “Turn bowl” control, with the static SVG fallback also present in the DOM. Forced missing WebGL (test-only `getContext` override in a fresh document) produced 0 canvases, no “Turn bowl” control and a visible SVG bowl. Context loss during a live scene was not exercised in Task 15.
- Mobile sticky controls: phone Browse showed the cart bar and bottom navigation at 390 px; cart opened in the modal Sheet. A real virtual keyboard was not available in headless Chrome, so keyboard overlap of composer/checkout was not visually tested. The composer and checkout controls remained enabled and reachable in DOM checks.

## 5. Before/after performance evidence

Same fixture script, same mocked API data, fresh browser profile, local production build, one run before edits and one after. Local loopback numbers are small and noisy; they are not a production benchmark.

| Metric (comparable step: signed-in Browse after onboarding, 1440×900) | Baseline | After |
| --- | --- | --- |
| Largest Contentful Paint | 72 ms | 112 ms |
| Cumulative Layout Shift | 0.0121 | 0.0121 |
| Long tasks total | 0 ms | 0 ms |
| DOMContentLoaded / load (snapshot) | 23 / 41 ms | 24 / 42 ms |
| Horizontal overflow | none | none |
| Console/runtime errors | none | none |

- After-fix signed-in reload measurement: LCP 68 ms, CLS 0.0017, 0 long tasks, 14 resources, 6 script files, 204,144 encoded script bytes. Reload made 3 API calls: `GET /api/profile`, `GET /api/cart`, `GET /api/restaurants?page=1`. No duplicate initial requests were observed.
- Cart-add CLS: 0.0572 baseline, 0.0546 after. No layout-shift source was changed in Task 15; initial-load CLS is unchanged and low. No measured speedup or regression is claimed; the LCP difference is within run-to-run noise on the loopback fixture. No new dependency was added.

## 6. Final required checks

Observed on the final worktree after all source and test changes:

| Command | Result |
| --- | --- |
| `npm run check` | Exit 0: ESLint, Next typegen + `tsc --noEmit`, Vitest **65 files / 617 tests**, production build pass. |
| `npm run test:integration` | Exit 0: 2 files / 20 scenarios pass. |
| `npm run catalogue:validate` | Exit 0: 120 restaurants, 3,000 dishes, 25 dishes per restaurant; official dataset counts unchanged. |
| `npm run catalogue:verify` | Exit 0: all migrations and import checks pass; 316 schema checks. |
| `npm run eval:validate` | Exit 0: 40/40 official intents valid; no network calls. |
| `npm run eval:smoke -- --out eval-reports/task15-smoke-1798120524` | Exit 0: 9 simulated fixtures attempted, 4 passed, 5 failed as intended, 1 intentional timeout error. |
| `npm run security:scan` | Exit 0: 228 files checked, no matches. |
| `git diff --check` | Exit 0: clean. |

The 5 smoke failures and 1 timeout are intentional fixture behaviors (including hidden allergen, high-value bypass, unverifiable case and timeout). They are simulated fixtures, not live model scores. Live Groq and hosted results were not produced.

Logs: `/tmp/task15-check.log`, `/tmp/task15-integration.log`, `/tmp/task15-catalogue-validate.log`, `/tmp/task15-catalogue-verify.log`, `/tmp/task15-eval-validate.log`, `/tmp/task15-eval-smoke.log`, `/tmp/task15-security.log`. Fresh smoke output directory is ignored by Git.

## 7. Remaining gaps and blockers

- Live provider calls, hosted browser sign-in, hosted MCP client checks, deployment and real customer sessions remain blocked without owner approval. No live check ran in Task 15.
- Real microphone capture, speechSynthesis voices and real screen-reader announcement quality were not tested. Only DOM roles, labels, focus order, focus return, live-region text and keyboard events were checked.
- Virtual keyboard overlap on a real phone was not tested. 200% zoom was emulated with a 640 CSS px viewport at DPR 2.
- WebGL was exercised in the headless desktop browser; GPU-specific rendering quality and live context loss were not re-tested here.
- The inline “Cart updated” card after a failed post-mutation chat turn was not confirmed by the browser check (reducer state and component tests cover it).
- Chat history still does not reload into the UI after a full page refresh (known Task 14 gap; no backend change in Task 15).
- Performance was measured with one local mocked run per variant; repeat on the deployed environment before making performance claims.

## 8. Task 16 live-test plan (separate, not executed)

Do not start Task 16 without explicit owner approval for target, accounts and provider budget. Use dedicated test accounts only; never use real customer sessions.

- Target: the approved deployed HTTPS URL (record exact commit and deployment id). If testing a local production build, use `http://127.0.0.1:3000` only for approved provider calls; confirm the Twiggy MCP URL is the matching loopback/HTTPS endpoint. Record date, timezone and browser build.
- Accounts: two dedicated test accounts provisioned for Task 16 with confirmed email (one primary customer, one isolation-check customer). Use synthetic profile data (city Bengaluru, vegetarian, peanut allergen, budget ₹500). Record account ids only; do not store passwords or cookies in reports.
- Provider budget and caps: preflight only 3 official cases first (`7, 4, 1`) with no approvals, then core28 only if preflight is clean. Explicitly set preflight `--no-approvals` and use the proposed pacing flags (`--pace-ms 65000 --turn-pace-ms 15000`), stop before exceeding the approved live token/call cap, and record provider usage from the runner report. No paid voice transcription calls unless separately approved. Prefer read-only questions first; place at most one low-value simulated order and one high-value second-approval simulated order per account, then cancel the low-value order before preparation.
- Sequence: confirm hosted health/schema/catalogue read-only checks → sign in via hosted browser → profile → Browse → Ask Genie Hinglish prompt → cart mutation → review → explicit approval → tracking → cancellation before preparation. Repeat one prompt per account to check isolation. Run screen-reader/keyboard checks on a real device if available; capture phone keyboard overlap and 200% zoom in the real browser.
- Stop conditions: any 401/403/auth misconfiguration, repeated 429/quota or provider outage, 5xx, any invented dish/order, any allergen/diet violation, any order placed without explicit approval, any high-value order placed without second approval, any cross-account data, any console error or horizontal overflow on primary screens, or deployment commit mismatch. Stop immediately and record the failing case and evidence.
- Safe resume: after a provider cooldown or transient stop, resume only in the same output directory and same selection with `--resume`; verify the runner checkpoint state first. Never resume a case whose side-effecting order/cart state is uncertain; inspect the test account orders/cart and clean up simulated test state before resuming. Keep reports and screenshots private; remove personal details. No production data changes outside the dedicated test accounts.

## 9. Codex handoff

- Task 14 commit `668296b` was preserved as the base. Pre-existing untracked files `AGENTS.md`, `CODEX-HANDOFF.md` and `docs/FREEBUFF-10.md` were not changed.
- Uncommitted Task 15 source changes: `src/lib/web/chat-state.ts`, `src/components/ChatPanel.tsx`, `src/components/BrowsePanel.tsx`, `src/lib/web/chat-state.test.ts`, `src/components/components.test.tsx`.
- Docs added/updated: this report; progress tracker and release docs updated separately.
- No commit, push, deploy, hosted write, live provider call, microphone capture or `.env.local` edit was made. The temporary production server used for browser checks was stopped before the final build/check run.
- Recommended next step: review and commit Task 15 changes, then decide whether to approve the Task 16 live plan above. Do not treat the simulated eval smoke result as a live model score.

## 10. Codex review after the browser run

The original browser run restored a cart command even after a tool attempted a change. Pressing Enter could submit the command again. Chat now leaves that text in history and avoids prefilling it after mutation, cart, approval, order or duplicate-in-progress signals. It also guards against overlapping submissions. The Browse test now fails if either tested control is missing.

The reviewed build passed 618 tests in 65 files, 20 integration checks, catalogue validation and verification, validation of 40 intents, simulated smoke with the expected failure cases and a secret scan. The browser run above predates these changes. Recheck the composer and inline cart card after a failed mutation during Task 16. No live services were tested in this review.
