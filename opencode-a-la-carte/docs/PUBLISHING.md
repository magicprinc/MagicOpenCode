# Publishing checklist (maintainers)

This project is published from `MagicOpenCode/opencode-a-la-carte` as the package **`opencode-a-la-carte`**.

## 1. Before the first release

- [ ] Confirm the repository location. `package.json` and `gui/plugin.toml` point to the `opencode-a-la-carte` folder in `https://github.com/magicprinc/MagicOpenCode`. If the project is split into its own repository, update `repository`, `homepage`, `bugs` in `package.json` and `homepage` in `gui/plugin.toml`.
- [ ] Confirm the registry owner/access and that `pnpm view opencode-a-la-carte` still returns 404 (the name is free), and sign in to the owning account (`pnpm whoami`).
- [ ] Review `capabilities = ["process", "terminal", "embeds"]` in `gui/plugin.toml` and the safety section in `README.md`: `process` covers only Windows external utilities, `terminal` opens the right-side Terminal, and `embeds` opens the right-side Browser. Browser null and Knobs are honest native-menu hints with no synthesized input.
- [ ] Review the `utilities` option documentation and `config/opencode.example.json` against the published package's `App.PluginOptions()` behavior; options live beside the object-form plugin entry in the user's `opencode.json(c)`.
- [ ] Run every check from the project folder:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm run lint
pnpm test
pnpm run build
pnpm run verify:artifacts
```

`pnpm run build` runs the checks, lint, tests, writes the ZIP, and runs `verify:artifacts`, which asserts the exact package file list and independently extracts the actual ZIP with PowerShell 7 `Expand-Archive` on Windows (Python 3 `zipfile` on other systems) to compare bytes with `gui/`.

- [ ] Inspect the `pnpm pack --dry-run` file list: it must contain `gui/plugin.toml`, `gui/init.js`, `gui/app.js`, `gui/shared.js`, `README.md`, `LICENSE`, `plugin.schema.json`, `package.json`; tests/scripts/docs/dev dependencies should not ship in the tarball. Inspect `dist/opencode-a-la-carte-1.0.0.zip`: it must contain the four plugin files under `opencode-a-la-carte/` and extract cleanly with an independent ZIP reader.
- [ ] Verify the install instructions in `README.md` match reality: published package, manual ZIP/folder install, the object-form `config/opencode.example.json`, and Uninstall.
- [ ] Smoke-load the built files with an isolated OpenCode Desktop profile (never the working profile for meaningful verification):

```sh
opencode-desktop --plugin-dir <folder-with-opencode-a-la-carte-folder> --plugin-index
```

  Expect `plugin: opencode-a-la-carte 1.0.0 (contract 1.22, Dev, On)` with no load errors. A `Dev`/`--plugin-dir` load proves packaging, not the packaged-tier runtime; after `opencode plugin add` verify menu clicks in **Settings → Extensions → Plugins** with the real approval flow. Confirm the menu layout, Terminal/Browser, copy/reveal actions, and configured utilities with a disposable folder.

- [ ] The repository CI workflow `.github/workflows/opencode-a-la-carte.yml` should be green for the exact commit being released. CI never publishes; a maintainer publishes locally after reviewing the run.

## 2. Publish the package

```sh
# from MagicOpenCode/opencode-a-la-carte
pnpm publish --access public
```

`prepack` runs the project check and tests before packing. If your registry account uses 2FA, complete the prompt.

Verify:

```sh
pnpm view opencode-a-la-carte version dist.tarball
```

Then test in a scratch/isolated OpenCode profile with the exact published version, approve the package in **Settings → Extensions → Plugins**, and confirm the menu entries, the three capabilities (`process`, `terminal`, `embeds`) and the utilities option are shown.

## 3. GitHub release and manual ZIP

- [ ] Commit the release in the repository and tag it only when the owner requests a tag (for example `v1.0.0` or `opencode-a-la-carte-v1.0.0`).
- [ ] Create a GitHub Release with the tag and attach `dist/opencode-a-la-carte-1.0.0.zip` for manual installation.
- [ ] Include the `opencode plugin add opencode-a-la-carte` command, manual install steps, the utilities example, and the capability/permission note in the release notes.
- [ ] Check the OpenCode site again before announcing: as of 2026-12-21 the V2 documentation lists no official plugin portal/marketplace, and the official V1 Ecosystem page (`https://opencode.ai/v1/docs/ecosystem`) is a community project list whose only entry route is a pull request. Do not call a community site such as `opencode.cafe` official. If an official directory or submission form appears, submit the package, repository URL and a short description there; publication is checked separately from any listing.

## 4. After release

- [ ] Keep `gui/plugin.toml` version, `package.json` version and `CHANGELOG.md` in sync.
- [ ] Re-run `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm run check`, `pnpm run lint`, `pnpm test`, `pnpm run build` for every change.
- [ ] Remember that changing plugin files changes their SHA-256 and OpenCode Desktop will ask users to approve the updated plugin again.
- [ ] Use semantic versioning: patch for fixes, minor for new menu entries/compatible features, major for contract/API changes or behavior that breaks existing installs.
