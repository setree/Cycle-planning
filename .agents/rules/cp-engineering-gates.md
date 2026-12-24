# CP (Cycle planning) Engineering Gates — Anti-Regression Rules

Distilled from the independent retrospective of `v19.0 → v0.1.9.7` (`_cp_audit/CP_开发端反复问题模式复盘_v19至v0.1.9.7.md`). Every developer, QA auditor, and domain reviewer working on `cad-planning` MUST enforce these rules on every change.

## 1. Root-Cause Sweep (Never Patch Just One Call Site)
- Before editing, grep ALL occurrences of the affected field, helper, selector, or pattern across `src/js/`, `src/templates/`, `src/styles/`, and `tests/`.
- Use shared adapters/DTO normalizers as the single source of truth (`isRideType()`, `zoneSec()`, `isValidIsoDate()`, `sanitizeDayMod()`, `sanitizeReturnRampMeta()`, `sanitizeFuelingPantry()`). Never hand-roll field guesses (`athleteId` vs `icuId`, `drinkMix` vs `drink`, `e.type` vs `e.tag`).
- Deliverable MUST list: root cause, all sibling call sites checked, and proof that every sibling was migrated.

## 2. Single Policy Gate Across ALL Write Paths (Not Just UI Labels)
- A safety or training rule is NOT implemented until **every** write path enforces it: UI buttons (`swap`, `mod`, `move`, `reset-day`, `skip`), AI coach (`dryRunPlanEditIntent`, `DecisionPacket`), archive/backup restore, Intervals.icu push, `generateFullPlan`, and `loadState`.
- State machines (`active` / `pending` / `done` / `regressed` / `hold`) must enforce explicit valid transitions, block unsafe pushes/executions, and provide a clean release path (no dead-end `pending` or permanent `hold`).
- Never mark a rule "done" because a label, toast, or warning text appears on screen.

## 3. Canonical Ledger & Approval == Execution
- Totals (TSS, duration, carb g, sodium mg, caffeine mg, stock) must be derived from **one canonical event list** — never recomputed separately in display code.
- What the user approves in a preview/AI proposal MUST equal what the app actually stores and renders (e.g., applying an AI fueling plan persists exact `skuId`/`qty`/`slotMin` rather than silently regenerating a different plan).

## 4. All-Boundary Allowlist Validation (Fail Closed)
- Treat EVERY external boundary as untrusted: `localStorage`, JSON backup import, `CP1:` offline tokens, Intervals.icu cloud `NOTE`/API responses, AI LLM outputs, and user-entered SKU/label strings.
- Validate via strict allowlist schema + type + finite range clamping (`sanitizeDayMod`, `sanitizeReturnRampMeta`, `validateAndNormalizePlanArchive`, `sanitizeFuelingPantry`). Reject malformed inputs cleanly on a temporary object **before** mutating `STATE`.
- Use `new Map()` or `Object.create(null)` when counting by dynamic IDs to prevent `__proto__`/`constructor` bypasses.
- Escape every string interpolated into `innerHTML` with `esc(...)`, and coerce numeric values with `Number(...)`.

## 5. Honest Model Cards & Capability Naming
- Clearly distinguish empirical measurements, standard formulas, and self-calibrated heuristics. Never claim `"±5–10%"` or paper-level accuracy without independent validation datasets.
- Never call Base64 lookup tokens "encryption" or "authentication". Never display prices/inventory fields without documenting their exact semantics (e.g., `库存 (0=不限)`).
- Always show explicit units and time bases (`s` vs sample count, `W` vs `kcal`, `g/h`, `mg/L`, `TSS/h`).

## 6. Adversarial, Non-Vacuous QA (Tests Must Fail Before the Fix)
- Never accept `html.includes(...)` or empty-set `Infinity >= threshold` as proof of behavior. Every collection assertion MUST assert non-empty count (`count >= N`) first.
- Every new rule or bug fix MUST include at least:
  1. One **negative / rejection** test (malicious XSS payload, `1e9` DoS value, `MEDIUM` workout swap into ramp day, `qty: 6 @ 30m`, `__proto__`, etc.);
  2. One **adjacent / non-regression** test (normal path, mild `VAS <= 2`, locked week, past date, no-breakfast scenario);
  3. One **lifecycle / reload / undo** check when state is persisted.
- Verify **online + offline (`file://`)**, **desktop (1440px) + mobile (390px)**, and **real DOM events** in headless Chromium for UI/CSS/modal changes. Never ship CSS `.hidden` overrides with `!important` or compound `.hidden.*` selectors.

## 7. Release Hygiene & Documentation Lockstep
- Bump `APP_VERSION`, `src/templates/shell_nav.html` (desktop + mobile), `README.md`, `AGENTS.md`, and version assertions in `tests/regression.mjs` in the same commit.
- Never commit personal API keys, Athlete IDs, or banned hardware names (`Garmin Edge` / `Tacx` / `NEO 2T`).
- Always present a modification plan and get user confirmation **before** editing `src/`.
