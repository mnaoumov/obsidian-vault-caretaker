# The documentation site and the demo vault

## The documentation site is the demo vault

`https://mnaoumov.dev/obsidian-vault-caretaker/` is built from `demo-vault/` by `npm run docs:build` (`buildPluginDocsSite` from `@mnaoumov/obsidian-dev-toolkit/docs-site/plugin-docs-site`, configured in `scripts/docs-site-config.ts`), and deployed by `.github/workflows/build-pages.yml` on each release or a dispatch on `main`. A numbered vault-root note becomes `guides/<slug>/` with its number dropped (`01 Live links.md` is `guides/live-links/`), `00 Start.md` is the home page, and other notes are pages under `vault/`. Renaming a numbered note therefore moves its URL, which the README links to. The generated pages under `docs/src/content/docs/` are gitignored. The build fails on any broken link, so a fixture note that breaks a link on purpose (`Materials/01 Live links/Source.md` and `Materials/02 Automatic repairs/Source.md`, whose targets are H1 headings the site turns into page titles, and `Materials/08 Web addresses/Links.md`, whose dead and local addresses are the point) carries `obsidian-dev-toolkit: docs-site: publish: false`, so the site leaves it out and links to it render as text.

**`.github/workflows/ci.yml` runs the gate, then `npm run docs:build`, on every push to `main` and every pull request**, so a documentation page that does not build fails there and not after a release. It calls the toolkit's `obsidian-plugin-ci.yml`.

## What the demo vault shows

The sample commands and suggest have been removed. The demo vault demonstrates heading edits, automatic repair, the Problems view, syntax checks, HTML problems, and path and attachment checks (`06 Path and attachment checks.md`, whose buttons create and remove a `Draft #1` note and a misplaced `Diagram.svg`; `src/path-and-attachment-demo.demo-vault.integration.test.ts` runs both cases through their quick fixes). Its setup scripts, `demo-vault/_assets/CodeScriptToolkit/demoSetup.ts` and `startup.ts`, are a referenced TypeScript project of their own (`tsconfig.json` beside them, emitting declarations into `dist/demo-vault-setup`), so `build:compile`'s `tsc --build` type-checks them.
