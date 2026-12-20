# Publishing checklist (maintainers)

This project is prepared to be published from `MagicOpenCode/opencode-a-la-carte` as the npm package **`opencode-a-la-carte`**. At the time of writing the name is available on npm (checked 2026-12-21).

## 1. Before the first release

- [ ] Confirm the repository location. `package.json` and `gui/plugin.toml` currently point to the `opencode-a-la-carte` folder in `https://github.com/magicprinc/MagicOpenCode`. If the project is split into its own repository, update `repository`, `homepage`, `bugs` in `package.json` and `homepage` in `gui/plugin.toml`.
- [ ] Confirm the npm owner/access and that `npm view opencode-a-la-carte` still returns 404 (the name is free).
- [ ] Review `capabilities = ["process"]` in `gui/plugin.toml` and the safety section in `README.md`. The capability is only for the Experimental Tuning Panel fallback.
- [ ] Run every check from the project folder:

```sh
npm test
npm run check
npm run lint
npm run build
npm pack --dry-run
```

- [ ] Inspect the `npm pack --dry-run` file list: it must contain `gui/plugin.toml`, `gui/init.js`, `gui/app.js`, `README.md`, `LICENSE`, `plugin.schema.json`, `package.json`; tests/scripts/docs should not be required at runtime.
- [ ] Verify the install instructions in `README.md` match reality: `opencode plugin add opencode-a-la-carte`, manual ZIP/folder install, `config/opencode.example.json`, and the Uninstall section.
- [ ] Smoke-load the built files with an isolated OpenCode Desktop profile:

```sh
opencode-desktop --plugin-dir <folder-with-opencode-a-la-carte-folder> --plugin-index
```

  Expect `plugin: opencode-a-la-carte 1.0.0 (contract 1.22, Dev, On)` and the menu items in the plugin index (or run `opencode plugin add ./path` in a scratch profile). Prefer `RUNE_DIRS_ROOT`/scratch profile so the working profile is untouched.

## 2. Publish the npm package

```sh
# from MagicOpenCode/opencode-a-la-carte
npm publish --access public
```

`prepack` runs the project check and tests before packing. If your npm account uses 2FA, complete the prompt.

Verify:

```sh
npm view opencode-a-la-carte version dist.tarball
```

Then test in a scratch/isolated OpenCode profile (or a fresh user profile) with:

```sh
opencode plugin add opencode-a-la-carte
```

Reload OpenCode Desktop, approve the plugin in **Settings → Extensions → Plugins**, and confirm the nine menu items and `process` capability are shown.

## 3. GitHub release and manual ZIP

- [ ] Commit the release in the repository and tag it (for example `v1.0.0` or `opencode-a-la-carte-v1.0.0`).
- [ ] Create a GitHub Release with the tag and attach `dist/opencode-a-la-carte-1.0.0.zip` from `npm run build` for manual installation.
- [ ] Include the `opencode plugin add opencode-a-la-carte` command, manual install steps, and the capability/permission note in the release notes.
- [ ] If a separate official OpenCode plugin directory/submission process is available at release time, submit the npm package and repository URL and link to the documentation used. Do not describe the plugin as an official OpenCode product; describe it as a community plugin published on npm.

## 4. After release

- [ ] Keep `gui/plugin.toml` version, `package.json` version and `CHANGELOG.md` in sync.
- [ ] Re-run `npm test`, `npm run check`, `npm run lint`, `npm run build` for every change.
- [ ] Remember that changing plugin files changes their SHA-256 and OpenCode Desktop will ask users to approve the updated plugin again.
- [ ] Use semantic versioning: patch for fixes, minor for new menu entries/compatible features, major for contract/API changes or behavior that breaks existing installs.
