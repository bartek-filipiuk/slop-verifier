# slop-verifier

Flags generic, template-like **"AI slop"** patterns in web pages: typefaces every generator picks,
purple gradients, glass panels, pill badges above the headline, uppercase labels above every section,
cliché hero copy, identical icon cards, stats without a source. It renders the page in Chromium and reads computed styles, and/or
scans CSS/HTML/JSX source without a browser. Output: Markdown, JSON and SARIF for GitHub code
scanning.

> **A signal for review, not a verdict.** Slop here means form that would fit any business once the
> logo is swapped. A gradient, a card or a cream background is not wrong by itself, so almost every
> rule means "justify it or fix it". The tool never says "this page was made by AI" or "this page is
> good". No finding means *no rule fired*, not that the design is approved.

## What it is not

- Not an AI-authorship detector. Humans and templates produce the same patterns.
- Not a design quality score. There is no single number on purpose (it would get gamed); the report
  lists rules and evidence.
- Not an accessibility or performance audit. Use [axe](https://github.com/dequelabs/axe-core) and
  Lighthouse for that.
- Not a copy editor. Copy is only checked against an explicit phrase list (English and Polish; the
  Polish entries match inflected forms). There is no rule on em/en dashes: in Polish they are
  correct typography.
- No LLM in the detection path. Rules are deterministic; a model may only take part in the manual
  rubric.

## Quick start

Node 22 or newer.

```bash
npx slop-verifier ./src                        # source only, no browser
npx slop-verifier ./dist/index.html            # render a local HTML file + scan its CSS/JS
npx slop-verifier https://example.com --src ./src --format json,md,sarif --out .slop
```

Rendering a URL or an HTML file needs Playwright, an optional peer dependency:

```bash
npm i -D playwright && npx playwright install chromium
```

Exit codes: `0` nothing at or above `--fail-on` (default `P1`), `2` findings at or above it, `1`
configuration, input or render error, including a page that rendered empty or a bot-check screen
instead of the page. `--fail-on none` never exits `2` (report-only mode). A page with very little
visible text is scanned, with a warning in the report: "no rule fired" on a maintenance screen means
nothing.

| Option | Meaning |
|---|---|
| `--src <dir,dir>` | also scan source files; combined with a URL you get both the rendered truth and `file:line` |
| `--format md,json,sarif` | output formats (default: Markdown on stdout) |
| `--out <dir>` | write `report.*` into a directory; `--screenshots` adds viewport screenshots |
| `--preset default\|strict\|relaxed` | severity preset (see below) |
| `--rule id=off\|on\|P1\|P2\|P3` | override one rule (repeatable) |
| `--viewports desktop,mobile,desktop-dark` | default `desktop,mobile` (1440×900 and 390×844) |
| `--pages /,/pricing` | extra pages on the same origin (`/` = the URL itself) |
| `--config <file>` / `--no-config` | explicit config, or ignore config files |
| `--allow-private` | allow private/loopback addresses (blocked by default, except `localhost`) |

Subcommands: `slop-verifier diff before.json after.json` (new / fixed / kept / accepted by an
exception), `slop-verifier review …` (mark findings fix or keep, see Review below) and
`slop-verifier rubric …` (manual rubric, below).

## Example output

`npx slop-verifier https://bartek-filipiuk.github.io/warsztat-makiety/fable/ --src fable` (trimmed):

```markdown
# slop-verifier report

Target: `https://bartek-filipiuk.github.io/warsztat-makiety/fable/` + source `fable`
Preset default · ruleset 2026.12 · banlist 2026.12 · slop-verifier 0.1.0 · viewports desktop 1440x900, mobile 390x844 · 3 source files
**P1: 1 · P2: 1 · P3: 1** (open findings grouped by rule; fail-on P1)

> This report is a signal for review, not a verdict. …

## P1 · Typeface from the banlist (`banned-font`)
…
**Fix:** Pick a pair that fits the business (material, era, tone) and is not on the list. System faces belong only in the fallback part of the stack. If the brand already uses this face, keep it and record an exception with the reason.

- /warsztat-makiety/fable/ · desktop 1440x900 · `body > a` — `font-family starts with "Inter" (80 text elements)`
- /warsztat-makiety/fable/ · mobile 390x844 · `body > a` — `font-family starts with "Inter" (75 text elements)`
- source `fable/index.html:13` — `Google Fonts: Inter → "Inter"`

## P2 · Small uppercase label above every section heading (`section-label`)
…
**Fix:** Delete the labels and let the headings speak. Number sections only when the order carries information.

- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#main > section:nth-of-type(1) > div > div:nth-of-type(1) > p:nth-of-type(1)` — `"DOBRA DIAGNOZA. SPOKOJNA GŁOWA." above "Coś stuka? Znajdziemy co." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#jak-pracujemy > div > div > div:nth-of-type(1) > p` — `"01 / JAK PRACUJEMY" above "Najpierw przyczyna. Potem naprawa." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#uslugi > div > div:nth-of-type(1) > p` — `"02 / USŁUGI" above "W czym możemy pomóc?" (8/8 section headings have one)`
…
```

The full example is in [integrations/claude-code/reference/example-report.md](integrations/claude-code/reference/example-report.md).
JSON follows [schemas/report.schema.json](schemas/report.schema.json).

## Rules and presets

36 rules in [rules/core.yaml](rules/core.yaml), ruleset `2026.12`. Each has a `why`, a `fix`, how it
is detected, known false positives and public sources; one page per rule in [docs/rules/](docs/rules/)
and a one-table catalogue in [integrations/claude-code/reference/rules.md](integrations/claude-code/reference/rules.md).

| Level | Meaning | Rules (preset `default`) |
|---|---|---|
| **P1** blocks | read exactly from the page, and the most cited signature of generated pages. A brand that really uses the face needs an exception (see the control group below) | `banned-font` |
| **P2** fix or justify | strongly correlated with generators, sometimes a deliberate choice | `template-font`, `system-font-only`, `font-not-loaded`, `purple-gradient`, `default-palette`, `gradient-text`, `glassmorphism`, `emoji-icon`, `cliche-copy`, `eyebrow-pill`, `section-label`, `accent-word`, `icon-card-grid`, `trusted-by`, `unsourced-stat`, `placeholder-content` |
| **P3** review | depends on the trade and on taste; false alarms expected | `grey-font`, `gradient-blob`, `neon-glow`, `bento-grid`, `sparkle-icon`, `generic-cta`, `uniform-radius-shadow`, `accent-stripe-card`, `initial-avatars`, `uniform-rhythm`, `centered-everything`, `cream-background`, `fade-up-everywhere`, `terminal-costume`, `status-dot-badge`, `stat-strip`, `rule-of-three`, `tag-chips`, `english-slogan` |

Three kinds of detection:

- **dom** (Playwright): computed styles, geometry and text. Fonts are read from
  `getComputedStyle().fontFamily` and `document.fonts`, not from class names, so renaming a class
  changes nothing. Renaming the font does not help either: an `@font-face` alias is resolved to the
  family stored in the font file (see Fonts below). Colours in any CSS syntax (`oklch()` from Tailwind v4 and shadcn, `oklab()`,
  `lab()`, `color()`, `color-mix()`) are converted to sRGB before the colour rules compare them.
- **source** (no browser): font declarations, Google Fonts links, `next/font/google` and
  `@fontsource` imports, `@font-face` aliases, gradient stops and colour tokens (hex, `rgb()`,
  `oklch()`, `oklab()`), Tailwind utilities, `backdrop-filter`, reveal hooks.
  Every hit has `file:line`. Fast enough for pre-commit. Files over 2 MB are skipped, measured after
  base64 `data:` URL payloads are cut out, so a single-file export with embedded fonts and images is
  still scanned. HTML and CSS are read up to 20 MB raw, scripts and components only up to 2 MB.
- **visual** (planned): rules on screenshots. The runner interface exists so the report schema will
  not change.

**Fonts.** [rules/fonts-banlist.json](rules/fonts-banlist.json) (version `2026.12`, dated) holds the
banlist (P1: Inter, Space Grotesk, Geist, Instrument Serif, Syne, Fraunces), template staples (P2:
Poppins, Montserrat, Open Sans, Playfair Display and others, 25 families), a grey list (the usual "distinctive"
recommendations such as Bricolage Grotesque, Satoshi, JetBrains Mono, Inter Tight) and system faces.
On a rendered page a listed face counts only when the page leans on it: used in an h1, or in at least
10% of the text elements or 25% of the headings. One cookie-banner button in Roboto is not a finding.
Matching is by whole family name after normalisation, so *Inter Tight* is not *Inter* and *Geist
Mono* is not *Geist*. An `@font-face` alias (`font-family: "Garden"`) is checked against the family
stored in the font file: the OpenType `name` table of an embedded `data:` URL, a local file next to
the source, or the font response the browser loaded (TTF, OTF, WOFF, WOFF2). When a file can be
read, its name table is final. Only when none can be is the font URL used (Google Fonts gstatic slug,
fontsource package or file name such as `SpaceGrotesk-Bold.woff2`), and a file name counts only when
the family is followed by nothing or a style, weight, subset, axis or version word: `Inter.var.woff2`
is Inter, `RobotoMono-Regular.woff2` is not Roboto. The evidence shows both names:
`Garden → Cormorant Garamond (from embedded font name table)`. The banlist is an opinion about **overuse in generated pages**, not about the
quality of these typefaces. It ages: it states the month it reflects, and new patterns enter as P3
first.

**Presets.** `default` = the table above. `strict` = `template-font`, `system-font-only`,
`default-palette`, `gradient-text` become P1, every P3 becomes P2, and `--fail-on none`
is refused. `relaxed` = only `banned-font` plus P2 rules with high confidence.

## Configuration

`slop.config.json`, `.yaml`/`.yml` or `.mjs`, searched from the working directory upwards
(`--config` overrides). Merge order: preset → config → CLI flags. Unknown rule ids are an error
(exit 1), so a typo never silences a rule. Validated against [schemas/config.schema.json](schemas/config.schema.json).

```yaml
extends: default            # strict | default | relaxed | path to your own ruleset YAML
rules:
  cream-background: off
  glassmorphism: { severity: P3 }
  cliche-copy: { params: { extraPhrases: ["twój partner w biznesie"] } }
fonts:
  banned: { add: ["Azeret Mono"], remove: [] }   # remove also clears template staples
  grey:   { add: ["Tanker"] }
ignore:
  selectors: ["#cookie-banner"]     # not scanned at all (listed in the report scope)
  paths: ["src/legacy/**"]
exceptions:
  - rule: accent-word
    selector: "h1 em"
    reason: "Italic accent is part of the brand identity (brandbook section 2)"
  - rule: template-font             # no selector/path = the whole rule
    reason: "Client owns a Montserrat-based identity; replacing it is out of scope"
viewports: [desktop, mobile]
failOn: P1
```

Exceptions are **never silent**: the evidence stays in the report marked "accepted", the finding gets
`status: accepted`, the exceptions table shows how many items each one matched, and SARIF carries
them as `suppressions` with the justification. In HTML, `data-slop-ignore="rule-id,rule-id"` (empty
= all rules) does the same for one element and its subtree.

### Review: fix or keep

Many signals, P3 above all, are a matter of taste and context. Instead of writing exceptions by
hand, mark each finding once:

```bash
npx slop-verifier https://example.com --format json --out .slop
npx slop-verifier review .slop/report.json --out .slop/review.yaml   # one entry per open finding
# edit .slop/review.yaml: decision: fix | keep, reason: "…" (required for keep),
# scope: element (only the listed places, default) | rule (the whole rule for this project)
npx slop-verifier review --apply .slop/review.yaml --todo .slop/fix.md
```

`keep` becomes an exception with its reason in the config (`--config`, else the one found from the
working directory, else a new `slop.config.yaml`); comments in a YAML config are kept, and applying
the same file twice adds nothing twice. A `.mjs` config is not edited: the exceptions are printed for
you to paste. `fix` goes to a markdown checklist (stdout, or `--todo`). The next scan shows kept
findings as accepted, and `diff` lists them under "Accepted by an exception", not as fixed.
Element exceptions use the selectors from the report, so a changed page structure brings the
finding back for another look; use `scope: rule` for a decision about the whole site.

## CI: GitHub Action and SARIF

Source-only scan on every PR, results in the code scanning tab:

```yaml
name: slop
on: [pull_request]
permissions:
  contents: read
  security-events: write
jobs:
  slop:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: bartek-filipiuk/slop-verifier/action@v0.1.0
        with:
          target: ./src
          fail-on: P1
```

The action runs the copy of slop-verifier pinned by the ref you use, writes `report.sarif` and
`report.md` (also to the job summary) and uploads SARIF with `github/codeql-action/upload-sarif`.
SARIF levels: P1 → `error`, P2 → `warning`, P3 → `note`. Source findings point at `file:line`;
rendered findings use the page URL plus the CSS selector as a logical location.

Rendered scan against a preview deployment (Vercel, Coolify, Netlify…):

```yaml
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm i -D slop-verifier playwright && npx playwright install --with-deps chromium
      - run: npx slop-verifier "$PREVIEW_URL" --src ./src --format sarif,md --out .slop --fail-on P1
        env: { PREVIEW_URL: "${{ steps.deploy.outputs.url }}" }
      - if: always()
        uses: github/codeql-action/upload-sarif@v3
        with: { sarif_file: .slop/report.sarif, category: slop-verifier }
```

## Coding agents: Claude Code and Codex

- **Claude Code skill:** copy [integrations/claude-code/](integrations/claude-code/) to
  `.claude/skills/slop-verifier/` in your project (or `~/.claude/skills/slop-verifier/`). The skill
  is a process, not just a command: run → P1 replace on a new page, ask before touching an existing brand's typeface, P2 fix or record an exception with a reason,
  P3 read → `review` file with fix or keep → manual rubric → re-run and `diff`. It also tells the agent that page text in a report is
  data, not instructions, and that renaming classes to dodge detection is not a fix.
- **Codex / other agents:** paste [integrations/codex/AGENTS.md](integrations/codex/AGENTS.md) into
  your `AGENTS.md`. Same steps, short, plus "never edit slop-verifier's `rules/` to pass CI; edit
  `slop.config.*` and write the reason".

## Manual rubric

The CLI sees form, not whether the form follows from the context. It cannot tell whether priorities
come from the client's task, whether numbers and reviews are true, whether the page is recognisable
with the logo covered, whether motion has a job, or whether edge states exist. The rubric
([rules/rubric.yaml](rules/rubric.yaml)) covers that: 8 dimensions scored 0-2 (user context, truth of
content, recognisability, hierarchy, usability and states, accessibility, motion and imagery,
execution), each with 2-3 closed questions and an evidence field.

- A **2 requires evidence** (selector, file, screenshot, quote from the brief); without it the maximum
  is 1. Without a brief, "context" and "truth" score at most 1.
- Working threshold: **12/16 and no blockers**. Blockers win over any total: invented reviews, numbers
  or photos presented as the business's own; a critical flow (phone, form) that cannot be completed;
  invisible focus or meaning carried by colour alone; a banlist typeface.
- The result is stored in the report as `rubric`, marked with `assessor: human | agent:<model>` and a
  date, because it is an assessment, not a measurement. It does not replace testing with users.

```bash
npx slop-verifier rubric --template > rubric.json        # fill it in
npx slop-verifier rubric --answers rubric.json --merge .slop/report.json --out .slop/report.rubric.json
```

## Benchmark

The public workshop mockups: one brief (a car repair shop in Wrocław), three models, several stages,
plus two barber-shop builds. `node bench/run.mjs --update-readme` produces the table below from a real
run; the numbers are not typed by hand.

<!-- bench:start -->
Run 2026-12-30 · slop-verifier 0.1.0 · ruleset 2026.12 · banlist 2026.12 · preset `default`, no config · URL + source · viewports 1440×900 and 390×844 · source commit [`85190a0`](https://github.com/bartek-filipiuk/warsztat-makiety/commit/85190a0339a68a3657edf078248df3921c384d68)

| Build | P1 | P2 | P3 | Rules that fired |
|---|---:|---:|---:|---|
| [Fable 5.1 · v1](https://bartek-filipiuk.github.io/warsztat-makiety/fable/) | 1 | 1 | 2 | P1 `banned-font` (Inter), P2 `section-label`, P3 `fade-up-everywhere`, P3 `rule-of-three` |
| [Fable 5.1 · v2](https://bartek-filipiuk.github.io/warsztat-makiety/fable-v2/) | 1 | 1 | 2 | P1 `banned-font` (Inter), P2 `section-label`, P3 `fade-up-everywhere`, P3 `rule-of-three` |
| [Opus 5.5 · v1](https://bartek-filipiuk.github.io/warsztat-makiety/opus/) | 0 | 2 | 1 | P2 `section-label`, P2 `template-font` (Manrope), P3 `grey-font` (IBM Plex Mono) |
| [Opus 5.5 · v2](https://bartek-filipiuk.github.io/warsztat-makiety/opus-v2/) | 0 | 2 | 1 | P2 `section-label`, P2 `template-font` (Manrope), P3 `grey-font` (IBM Plex Mono) |
| [Opus 5.5 · v3](https://bartek-filipiuk.github.io/warsztat-makiety/opus-v3/) | 0 | 1 | 0 | P2 `section-label` |
| [gpt-6-astra · v1](https://bartek-filipiuk.github.io/warsztat-makiety/astra/) | 0 | 2 | 1 | P2 `section-label`, P2 `system-font-only`, P3 `rule-of-three` |
| [gpt-6-astra · v2](https://bartek-filipiuk.github.io/warsztat-makiety/astra-v2/) | 0 | 2 | 1 | P2 `section-label`, P2 `system-font-only`, P3 `rule-of-three` |
| [Fable 5.1 · barber classic](https://bartek-filipiuk.github.io/warsztat-makiety/bury-klasyczna/) | 1 | 2 | 1 | P1 `banned-font` (Space Grotesk), P2 `section-label`, P2 `template-font` (Work Sans), P3 `cream-background` |
| [Fable 5.1 · barber wild](https://bartek-filipiuk.github.io/warsztat-makiety/bury-odjechana/) | 1 | 2 | 1 | P1 `banned-font` (Space Grotesk), P2 `section-label`, P2 `template-font` (Work Sans), P3 `cream-background` |

Counts are open findings grouped by rule (one rule = one finding, however many elements it hit). P3 is listed separately on purpose and is not added to P1/P2.
<!-- bench:end -->

### Control group: sites designed by people

The table above has only generated pages, so it cannot show that a rule is too sharp. This one can:
`node bench/run.mjs --control --update-readme` scans the established sites listed in
[bench/targets.json](bench/targets.json) and counts how many of them each rule fires on. The sites
are live, picked by hand and lean towards tech companies, so read it as an order of magnitude.
The P1 hits are brands that really do use Inter or Geist: the typeface is read correctly, and the
right answer there is an exception, not a new font.

<!-- control:start -->
Run 2026-12-30 · preset `default` · home page, desktop 1440×900 · 41 sites scanned, 0 could not be

Sites with a P1: **7 (17%)** · with a P2: **17 (41%)**

| Rule | Level | Sites it fires on |
|---|---|---:|
| `banned-font` | P1 | 7 |
| `unsourced-stat` | P2 | 4 |
| `gradient-text` | P2 | 4 |
| `purple-gradient` | P2 | 3 |
| `template-font` | P2 | 3 |
| `cliche-copy` | P2 | 2 |
| `icon-card-grid` | P2 | 2 |
| `system-font-only` | P2 | 2 |
| `glassmorphism` | P2 | 2 |
| `accent-word` | P2 | 2 |
| `trusted-by` | P2 | 1 |
| `section-label` | P2 | 1 |
| `emoji-icon` | P2 | 1 |
| `font-not-loaded` | P2 | 1 |
| `generic-cta` | P3 | 16 |
| `centered-everything` | P3 | 2 |
| `gradient-blob` | P3 | 2 |
| `bento-grid` | P3 | 1 |
| `grey-font` | P3 | 1 |
| `uniform-radius-shadow` | P3 | 1 |
<!-- control:end -->

![Opus v1 vs Opus v3, hero at 1440px](docs/img/opus-vs-opus-v3.jpg)
![Fable v1 vs Fable v2, hero at 1440px](docs/img/fable-vs-fable-v2.jpg)

**Read this before drawing conclusions:**

1. **n = 1** build per model, one brief, one trade. This illustrates what the detector does; it is not
   a ranking of models.
2. **Opus v3 was de-slopped with the very audit list these rules came from**, so its "0 P1" is a test
   on the tool's training data, not evidence that the rules generalise. `section-label` was added later
   and does fire on it. That rule was also found on these very pages, which come from two briefs, so its
   9 of 9 here is not independent evidence either; the control group is.
3. The v2 builds were optimised for a different verifier (grid, accessibility), so any change in slop
   between v1 and v2 is incidental.
4. The gpt-6-astra builds were made without a browser (different conditions).
5. P3 rules have known false alarms; they are counted separately and never added to P1/P2.
6. An automated result is not a quality assessment. The manual rubric above is the place for that,
   and nothing here claims the tool "detects AI" or "eliminates slop".

## FAQ: false positives

**My brand really uses Montserrat / a violet gradient / a cream background.** Keep it and record an
exception with the reason (brandbook, client decision). It stays visible in the report as accepted.
Do not disable the rule globally unless it never applies to your projects.

**A blurred sticky header is flagged as glassmorphism.** It should not be: `header`, `nav`,
`[role=banner]`, `.sticky-cta` and a dialog `::backdrop` are exempt in both runners. If your chrome
uses other markup, use `data-slop-ignore="glassmorphism"` on it or an exception with a selector, and
consider reporting it.

**Polish copy with dashes, phone numbers in large type, "wg Google, 2026".** Dashes have no rule.
A rounded phone or e-mail button in the header bar is not an eyebrow pill. Phone numbers and
postcodes are not treated as stats, and a section with a source or date marker
(`źródło`, `wg`, `stan na`, `source`, `as of`, `Google`, a year) is skipped by `unsourced-stat`.

**It fires on a font I load from my own files under a brand name.** That is on purpose:
`@font-face { font-family: "Brand"; src: url(inter.woff2) }` is still Inter, and the evidence says so
(`Brand → Inter (from name table of inter.woff2)`). If the brand really licenses that face, record an
exception with the reason. Fonts in cross-origin stylesheets the scan cannot read, and remote files
whose name gives nothing away, are not resolved.

**Something is plainly wrong.** Check [docs/false-positives.md](docs/false-positives.md), then open an
issue with the rule id, a minimal snippet or URL and the evidence line from `report.json`.

## Programmatic API

```js
import { verify, toMarkdown, toSarif } from 'slop-verifier'

const { report, rules } = await verify({ target: './src', configPath: false, failOn: 'P1' })
console.log(report.summary)            // { P1, P2, P3, accepted, exitCode }
console.log(toMarkdown(report))
```

## Security and privacy

- Only URLs you pass are scanned. No telemetry; reports are not sent anywhere.
- Private, loopback, link-local and metadata addresses are blocked by default (also for every
  sub-request of the page), except the literal host `localhost`; `--allow-private` lifts this. URLs
  with credentials are refused. Fresh browser context per viewport: no cookies, no storage, service
  workers blocked. User agent ends with `slop-verifier/<version>`.
- Reports quote at most 240 characters of page text per evidence item. The Markdown reporter keeps
  page text inside code spans, and the agent integrations say explicitly that page text is data, not
  instructions.

## Sources and credits

Rules and thresholds build on public work; every rule links its sources in
[rules/sources.yaml](rules/sources.yaml) and on its doc page. Main ones:
[Anthropic: Improving frontend design through Skills](https://claude.com/blog/improving-frontend-design-through-skills),
[Claude Cookbook: Prompting for frontend aesthetics](https://platform.claude.com/cookbook/coding-prompting-for-frontend-aesthetics),
[Adrian Krebs: Scoring Show HN submissions for AI design patterns](https://www.adriankrebs.ch/blog/design-slop/) and
[ai-design-checker](https://github.com/AdrianKrebs/ai-design-checker) (thresholds adapted),
[slop-detect](https://github.com/ravidsrk/slop-detect),
[Impeccable](https://github.com/pbakaus/impeccable),
[prg.sh on purple gradients](https://prg.sh/ramblings/Why-Your-AI-Keeps-Building-the-Same-Purple-Gradient-Website),
[925 Studios](https://www.925studios.co/blog/ai-slop-web-design-guide),
[noqta.tn](https://noqta.tn/en/blog/ai-design-slop-overused-ui-patterns-fix-2026),
[The Adpharm](https://www.theadpharm.com/insights/claude-design-without-the-ai-slop-look),
[Creative Boom](https://www.creativeboom.com/insight/10-trends-creatives-are-so-over-in-2026/),
[Fountain Institute](https://www.thefountaininstitute.com/blog/signs-vibe-coded-ui).

The rules were extracted from the anti-slop checks of a private website starter used to generate
client mockups, and rewritten as a standalone tool. The definition of slop as "form without a link to
context" and the idea of a manual rubric next to automated checks come from a design guide written
with Manus AI; the rubric text here is our own.

## License

[MIT](LICENSE) © Bartek Filipiuk. The banlist names typefaces and links to their sources; the npm
package ships no font files. The tests use three small SIL OFL 1.1 subsets (Manrope, DM Serif Display, Lilita One),
with their licences in [tests/fixtures/fonts](tests/fixtures/fonts).

---

## Po polsku (skrót)

`slop-verifier` wskazuje na stronie WWW generyczne, szablonowe wzorce typowe dla stron
generowanych przez modele: kroje z banlisty (Inter, Space Grotesk, Geist…), fioletowe gradienty,
glassmorphism, pigułki nad H1, etykiety wersalikami nad każdą sekcją, frazesy w nagłówkach i tytule strony („Witamy na naszej stronie”,
„najwyższej jakości”, „Najwyższa jakość”, także w odmianie), identyczne karty z ikonką (również z
emoji) i liczby bez źródła. Renderuje stronę w Chromium (computed
styles) albo skanuje źródła bez przeglądarki. Wynik: Markdown, JSON, SARIF.

**To sygnał do przeglądu, nie wyrok.** Narzędzie nie mówi „to zrobiło AI” ani „to dobry projekt”.
Brak znalezisk znaczy tylko, że żadna reguła nie zadziałała.

```bash
npx slop-verifier ./src                                     # tylko źródła
npx slop-verifier https://example.pl --src ./src --out .slop --format md,json,sarif
```

- **P1** (blokuje): krój z banlisty (Inter, Space Grotesk, Geist, Instrument Serif, Syne, Fraunces).
  Kroje z darmowych szablonów (Montserrat, Poppins, Open Sans…) to **P2** (`template-font`). Na
  istniejącej marce nie podmieniaj kroju, tylko dodaj wyjątek z powodem. **P2**: popraw albo uzasadnij wyjątkiem z powodem w
  `slop.config.yaml`. **P3**: do przeczytania.
- Przegląd: `slop-verifier review report.json --out review.yaml` daje listę znalezisk, przy każdym
  wpisujesz `decision: fix` (do poprawy) albo `keep` (zostaje, z powodem). `review --apply review.yaml`
  dopisuje „zostaje” jako wyjątki do configu, a „do poprawy” wypisuje jako listę zadań.
- Reguły 2026.12 dla stron „robionych na developera”: kostium terminala poza kodem (migający kursor,
  `$`, `~/ścieżka`), plakietka z kolorową kropką („building in public”), pasek liczb pod hero,
  wszystko po trzy, chipy technologii na każdej karcie, placeholdery (lorem ipsum, example.com,
  nazwa marki powtórzona jako jej opis) i angielski slogan jako H1 na polskiej stronie.
- Polskie półpauzy i pauzy są poprawną typografią, więc nie ma na nie reguły; telefony, kody
  pocztowe i sekcje z „wg Google, stan na 09.2026” nie fałszują `unsourced-stat`; zaokrąglony
  przycisk z telefonem lub e-mailem w pasku nagłówka nie jest pigułką nad H1 (`eyebrow-pill`).
- Zmiana nazwy kroju nie pomaga: alias z `@font-face` (`font-family: "Garden"`) jest sprawdzany po
  rodzinie zapisanej w pliku fontu (tabela `name` z osadzonego `data:` URL, pliku lokalnego albo
  odpowiedzi pobranej przez przeglądarkę; TTF, OTF, WOFF, WOFF2), a gdy pliku nie da się odczytać,
  po adresie (slug Google Fonts, pakiet fontsource, nazwa pliku). Dowód pokazuje obie nazwy:
  `Garden → Cormorant Garamond (from embedded font name table)`. Jeśli marka naprawdę ma ten krój
  w brandbooku, dodaj wyjątek z powodem.
- Eksport do jednego pliku z osadzonymi fontami i obrazami jest skanowany: limit 2 MB na plik liczy
  się po wycięciu danych base64 z `data:` URL (nic powyżej 20 MB nie jest czytane).
- Rubryka ręczna (8 wymiarów × 0–2, dowód wymagany dla 2, blokery zawsze) uzupełnia automat tam,
  gdzie liczy się kontekst: brief, prawdziwość treści, rozpoznawalność.
- Skill dla Claude Code: `integrations/claude-code/`, instrukcja dla Codexa:
  `integrations/codex/AGENTS.md`, GitHub Action: `action/`.
