# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Personal portfolio site for Ruoshin Wang (Senior Front-end Engineer), deployed at https://ruoshin.wang (custom domain, GitHub Pages-hosted user-page). Primary use case: showcasing experience for job interviews.

## Commands

```sh
npm run dev        # http://localhost:4321 with HMR
npm run build      # static build → ./dist
npm run preview    # serve the production build locally
npm run check      # Biome lint + format check (read-only)
npm run check:fix  # Biome lint + format auto-fix
npm run lint       # Biome lint only
npm run format     # Biome format-write only
```

There is no test suite yet. Tailwind/Astro/TS errors still surface during `dev` and `build`.

**Biome scope**: configured in [biome.json](biome.json) to cover `src/**/*.{ts,tsx,js,jsx,json}` and the root config files. **`.astro` files are not linted/formatted by Biome** — Biome can't parse the frontmatter. Run `npm run check` before committing TS changes; for `.astro` files, rely on type-checking via `build`.

## Stack & key architectural choices

- **Astro 7** with `output: "static"` (default). All pages are pre-rendered at build time — no SSR.
- **three.js** renders the hero scene and **GSAP** drives its tweens; both are loaded through a dynamic import so they stay off the critical path.
- **React 19** is installed via `@astrojs/react` for future interactive islands, but **no React component is currently mounted**. The `_astro/client.*.js` chunk produced at build is unreferenced by `index.html` and ships zero JS to the page.
- **Tailwind CSS 4** via `@tailwindcss/vite` (NOT the legacy `@astrojs/tailwind` integration). There is **no `tailwind.config.js`** — all customization is CSS-first in [src/styles/global.css](src/styles/global.css) using `@theme { ... }`.
- **TypeScript strict** (`astro/tsconfigs/strict`) with `@/*` path alias mapped to `./src/*`. All cross-directory imports inside `src/` use the alias — relative `../` paths inside `src/` are a smell.
- **Branch is `master`, not `main`** — both for git and the deploy workflow trigger.

## Content-as-data pattern

Page content lives in typed TS modules under [src/data/](src/data/), separate from layout/presentation:

- [src/data/profile.ts](src/data/profile.ts) — name, title, bio, contact links
- [src/data/experience.ts](src/data/experience.ts) — work history, surfaced via the bonsai popup (one panel per entry)
- [src/data/projects.ts](src/data/projects.ts) — project showcases; each project's `experienceId` links it to an entry in `experience.ts` so it renders inline inside that role's popup
- [src/data/skills.ts](src/data/skills.ts) — grouped skill chips
- [src/data/bonsai-mapping.ts](src/data/bonsai-mapping.ts) — orbit positions/colors for the plants, plus `bonsaiTreeExperienceId` (which experience the central tree represents)

When asked to "update content" or "add a job/skill", edit these files — do not touch the components. Components in [src/components/](src/components/) iterate over these arrays and should remain content-agnostic.

## i18n

Bilingual site (`zh-Hant` default at `/`, `en` at `/en/`) configured via Astro's built-in i18n in [astro.config.ts](astro.config.ts) with `prefixDefaultLocale: false`. The locale list is defined once in [src/lib/i18n.ts](src/lib/i18n.ts) and imported by `astro.config.ts` — to add a new locale, edit `LOCALES` / `DEFAULT_LOCALE` there and add a `Locale` key to every `Localized<T>` value.

- All translatable strings live in [src/lib/i18n.ts](src/lib/i18n.ts) (UI strings) and as `Localized` fields inside [src/data/](src/data/) modules. The `Localized<T> = Record<Locale, T>` type means every translatable value is an object with `'zh-Hant'` and `'en'` keys — both must be present for the build to type-check.
- Components read locale via `getLocale(Astro.currentLocale)` and look up strings as `value[locale]` or `ui.someKey[locale]`. **Never hard-code Chinese or English strings inside components** — add a key to `ui` in `src/lib/i18n.ts` instead.
- The locale toggle is a plain `<a>` to the other locale's URL, computed by `localePath()` / `otherLocale()`. No JS state.
- The two pages [src/pages/index.astro](src/pages/index.astro) and [src/pages/en/index.astro](src/pages/en/index.astro) are intentionally near-identical wrappers — they only exist so Astro generates two routes. Component-level locale awareness handles the rest.
- When adding a new translatable string: add it to `src/lib/i18n.ts` `ui` (UI text) or to a `Localized` field in `src/data/` (content). Update both `'zh-Hant'` and `'en'` together.

## Animations & View Transitions

[src/layouts/BaseLayout.astro](src/layouts/BaseLayout.astro) mounts Astro's `<ClientRouter />`, so language switches use SPA-style view transitions instead of full reloads. **Any script that sets something up must listen to `astro:page-load` and tear down on `astro:before-swap`** — a plain top-level `<script>` won't re-run after a locale switch.

Motion lives in three places: the WebGL scene (see "3D scene" below), GSAP tweens inside that scene, and plain CSS for the HTML panels. Everything no-ops under `prefers-reduced-motion: reduce` — CSS via the blanket rule at the end of [src/styles/global.css](src/styles/global.css), the scene via its own `reduceMotion` flag (no spin, no parallax, state changes are instant).

## Theming

There is **one theme and no dark mode** (the toggle was removed on purpose): a vivid orange + royal blue duotone. Colours are **CSS custom properties**, not Tailwind's `theme.colors`:

- Tokens (`--color-bg`, `--color-fg`, `--color-muted`, `--color-subtle`, `--color-border`, `--color-accent`, …) are in `@theme`, and the UI/scene tokens (`--ink`, `--panel`, `--pop-1…4`, `--bonsai-*`) on `:root`, in [src/styles/global.css](src/styles/global.css).
- In components, **always reference tokens via bracket syntax**: `bg-[var(--color-bg)]`, `text-[var(--color-fg)]`. Do **not** use raw Tailwind palette classes like `bg-zinc-900`.
- The 3D scene reads the same tokens: `Palette` (in `colors.ts`) resolves a token name to a three.js color once at build time, and the bag's canvas label fills with the token values directly. No colour is duplicated in TS.
- Fonts: Fredoka (display) and Inter (body) for Latin, **Chiron GoRound TC** for Chinese in both stacks, all from Google Fonts.

## Page composition

The whole site is one screen: [src/pages/index.astro](src/pages/index.astro) renders Header + [src/components/BonsaiHero.astro](src/components/BonsaiHero.astro).

`BonsaiHero` is a CSS grid with five items: title, scene, skills panel, about facets, contact. On `lg+` they form a three-column "room" (panels left/right, tilted in CSS 3D toward the garden, sharing the grid's `perspective`); below `lg` they stack.

**Game UI surface system** (in `global.css`): the whole site uses one thick-outline cartoon style — flat fill, `--line` (3px) ink border, hard `--drop` shadow, no blur. `.slab` is a panel, `.slab-label` a coloured tab, `.key-link` / `.hud-btn` chunky buttons that sink on press. Colours come from `--ink`, `--panel` and the `--pop-*` fills (text on a pop fill uses `--ink-on-pop`); set `--tab` on an element to recolour its tab/button. Display type is Fredoka via `.font-display` / `--font-display`. Reuse these instead of inventing new borders or shadows.

Experience and project details live in [src/components/ExperiencePopup.astro](src/components/ExperiencePopup.astro), a native `<dialog>`. Anything can open it by dispatching `experience:open` with `{ id }`, or by carrying `data-open-experience="<experienceId>"`.

## 3D scene

The bonsai, its plants and the fertiliser bag are a three.js scene. [src/components/bonsai/BonsaiScene.astro](src/components/bonsai/BonsaiScene.astro) only renders markup (canvas, overlay, a JSON config built from `src/data/`) and lazy-imports the runtime:

- [src/lib/scene3d/garden.ts](src/lib/scene3d/garden.ts) — `mountGarden(host)`: renderer, lights, camera framing, pointer gestures, the bag state machine, granule physics, skill-chip reveal. Returns a teardown.
- [src/lib/scene3d/models.ts](src/lib/scene3d/models.ts) — procedural geometry for the pot, tree and plants (`plant` / `kinoko` / `flower`). No model files; everything is built in code from smooth, rounded primitives and shaded with `MeshToonMaterial` + the shared `toonRamp()`.
- [src/lib/scene3d/bag.ts](src/lib/scene3d/bag.ts) — the bag: a box deformed into a pouch, with its label painted on a canvas texture from i18n strings.
- [src/lib/scene3d/colors.ts](src/lib/scene3d/colors.ts) — `Palette`: resolves material colors from CSS tokens (`--bonsai-*`, `--color-*`) or literal colors. Colors go through a 1px canvas because the tokens are `oklch()`.

Things that are easy to get wrong:

- **Outlines**: `garden.ts` gives every turntable mesh an inverted-hull child (ink-coloured, back faces, pushed out along normals) so the models carry the same ink line as the UI. This only works on smooth-shaded geometry; tag small details with `userData[NO_OUTLINE]` (which also stops them casting shadows). Parts that share a material are merged into one mesh (`merged()` in `models.ts`) — every mesh costs three draws: itself, its outline and its shadow. The bag builds its own scaled-copy outline in `bag.ts`.
- **Lathe winding**: a lathe's faces point to the left of its profile's direction. The soil mound's profile runs rim → centre so it faces up; run it the other way and it is silently culled from above.
- **Framing**: the `.scene3d` element is the "safe area". The canvas itself fills the whole hero on desktop (it is absolutely positioned against the grid), and `fit()` uses `camera.setViewOffset` to centre the bonsai in the safe area. Changing panel widths changes the bonsai's size automatically.
- **Plant positions and colors** come from [src/data/bonsai-mapping.ts](src/data/bonsai-mapping.ts) (`angle`, `radius` in the legacy 60–125 range, `scale`, `color`). Edit data, not the scene.
- **Accessibility**: canvas objects are mirrored by invisible `<button data-scene-proxy>` elements that the frame loop positions over them — they carry keyboard focus and screen-reader names. Pointer input goes to the canvas (raycasting). If WebGL is unavailable the host gets `data-fallback` and those buttons become a plain visible list.
- **Bag flow**: `sealed → cutting → opened → holding/tilting or auto → empty`, mirrored on `data-bag-state` for CSS. Swipe (or click) to cut; drag over the pot (or click/tap) to pour. Each poured chip reveals the next `[data-skill-chip]` in DOM order and grows plants proportionally. Progress persists via the keys in [src/lib/skills-storage.ts](src/lib/skills-storage.ts); the pre-paint script in `BaseLayout` sets `<html data-skills-poured>` for returning visitors so chips show without a flash.
- Touch: the canvas uses `touch-action: pan-y`, so on touch the bag is tap-only and horizontal swipes rotate the pot.

## Deployment

`.github/workflows/deploy.yml` runs on push to `master` (and `workflow_dispatch`), uses `withastro/action@v3` with Node 22, and publishes to GitHub Pages. The repo's **Settings → Pages → Source must be set to "GitHub Actions"** for the deploy step to succeed (the `actions/deploy-pages@v4` step in the workflow expects this).

The site serves from the custom domain `ruoshin.wang`. Two pieces keep that working:
- [public/CNAME](public/CNAME) holds the domain string — Astro copies `public/*` into `dist/` verbatim, so each deploy's artifact ships a `CNAME` file and GitHub Pages preserves the custom domain. Deleting this file will drop the domain on the next deploy.
- `site: "https://ruoshin.wang"` in [astro.config.ts](astro.config.ts) — used by `@astrojs/sitemap` for canonical URLs in `sitemap-index.xml`.

Because this is a `username.github.io` user-page (not a project page), the site lives at the domain root and `base` is `/` — the default. Do not add a `base` to `astro.config.ts`.
