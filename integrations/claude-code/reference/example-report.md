# slop-verifier report

Target: `https://bartek-filipiuk.github.io/warsztat-makiety/fable/` + source `fable`  
Preset default · ruleset 2026.12 · banlist 2026.12 · slop-verifier 0.1.0 · viewports desktop 1440x900, mobile 390x844 · 3 source files  
**P1: 1 · P2: 1 · P3: 1** (open findings grouped by rule; fail-on P1)

> This report is a signal for review, not a verdict. No finding does not mean good design, and a finding does not mean the page was made by AI.

## P1 · Typeface from the banlist (`banned-font`)

The strongest single tell of generated pages: models converge on the same handful of families (Inter, Space Grotesk, Geist, Instrument Serif, Syne, Fraunces). The banlist is an opinion about overuse in generated pages, not about the quality of the typefaces.

**Fix:** Pick a pair that fits the business (material, era, tone) and is not on the list. System faces belong only in the fallback part of the stack. If the brand already uses this face, keep it and record an exception with the reason.

<sub>SV-7075a8c2 · confidence high · detect: DOM: the first computed font-family of elements with their own text is on the banlist, and the page leans on it: used in an h1, or in at least \`minShare\` of the text elements or \`minHeadingShare\` of the h1-h3 headings (one cookie-banner button does not count). Source: the first family of a font declaration, every family in a Google Fonts css2 link, and next/font/google imports. Both: an @font-face alias ("Garden") whose font file is a listed family, read from the font's name table (embedded data: URL, local file, or the response the browser loaded), final when any src can be read; otherwise from a Google Fonts slug, fontsource package or font file name in which the family is followed only by style, weight, subset, axis or version words. · [docs](https://github.com/bartek-filipiuk/slop-verifier/blob/main/docs/rules/banned-font.md)</sub>

- /warsztat-makiety/fable/ · desktop 1440x900 · `body > a` — `font-family starts with "Inter" (80 text elements)`
- /warsztat-makiety/fable/ · mobile 390x844 · `body > a` — `font-family starts with "Inter" (75 text elements)`
- source `fable/index.html:13` — `Google Fonts: Inter → "Inter"`
- source `fable/styles.css:15` — `--font: "Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif → "Inter"`

## P2 · Small uppercase label above every section heading (`section-label`)

A tiny tracked uppercase line ("01 / SERVICES", "HOW WE WORK") above each heading is the reflex that replaced the pill badge. It repeats what the heading says and gives every section the same opening.

**Fix:** Delete the labels and let the headings speak. Number sections only when the order carries information.

<sub>SV-9da3a2d7 · confidence medium · detect: At least 3, and at least half, of the visible h1/h2 have directly above them (within 60px, left- or centre-aligned with the heading) an uppercase text of at most 50 characters and 16px, with letter-spacing of 0.02em or more and under 60% of the heading size. Headings inside nav, lists, links and articles do not count. · [docs](https://github.com/bartek-filipiuk/slop-verifier/blob/main/docs/rules/section-label.md)</sub>

- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#main > section:nth-of-type(1) > div > div:nth-of-type(1) > p:nth-of-type(1)` — `"DOBRA DIAGNOZA. SPOKOJNA GŁOWA." above "Coś stuka? Znajdziemy co." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#jak-pracujemy > div > div > div:nth-of-type(1) > p` — `"01 / JAK PRACUJEMY" above "Najpierw przyczyna. Potem naprawa." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#uslugi > div > div:nth-of-type(1) > p` — `"02 / USŁUGI" above "W czym możemy pomóc?" (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900 · `#o-nas > div > div > p:nth-of-type(1)` — `"03 / O NAS" above "Za tą stroną stoją ludzie." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#opinie > div > div > p` — `"04 / OPINIE" above "Dobra robota wraca w opiniach." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#umow-wizyte > div:nth-of-type(2) > div > p:nth-of-type(1)` — `"UMÓW WIZYTĘ" above "Coś nie gra? Zacznijmy od rozmowy." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#faq > div > div:nth-of-type(1) > p` — `"05 / FAQ" above "Dobre pytania przed wizytą." (8/8 section headings have one)`
- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `#kontakt > div > div:nth-of-type(1) > p` — `"06 / KONTAKT" above "Po drodze do sprawnego auta." (8/8 section headings have one)`
- … 1 more (see report.json)

## P3 · Scroll reveal on every element (`fade-up-everywhere`)

Motion for its own sake; one planned motion moment does more.

**Fix:** One signature motion, everything else static, and respect prefers-reduced-motion.

<sub>SV-be0f81f0 · confidence medium · detect: 8 or more elements with data-aos, data-reveal, .fade-up, .reveal or .animate-on-scroll hooks. · [docs](https://github.com/bartek-filipiuk/slop-verifier/blob/main/docs/rules/fade-up-everywhere.md)</sub>

- /warsztat-makiety/fable/ · desktop 1440x900, mobile 390x844 · `body` — `17 elements with reveal/fade-up hooks`
- source `fable/index.html:48` — `class="hero__copy reveal`
- source `fable/index.html:58` — `class="hero__visual reveal reveal`
- source `fable/index.html:96` — `class="principles reveal`
- source `fable/index.html:110` — `class="process__copy reveal`
- source `fable/index.html:122` — `class="steps reveal`
- source `fable/index.html:133` — `class="services__copy reveal`
- source `fable/index.html:181` — `class="services__list reveal`
- … 10 more (see report.json)
