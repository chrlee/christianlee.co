# christianlee.co

Personal portfolio and interactive Perlin noise demos built with SvelteKit, Threlte, and Three.js.

## Local development

Use Node.js 24 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Verification and deployment

Run `pnpm check` to check Svelte and TypeScript, then `pnpm build` to generate the static site in `build/`. Run `pnpm preview` to serve the production build locally. Pushes to `master` run the checks and deploy the build to GitHub Pages.
