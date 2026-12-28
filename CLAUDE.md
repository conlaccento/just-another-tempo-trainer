# Just another Tempo Trainer

Tauri v2 desktop app (vanilla TS + Vite, no framework): detects a song's BPM and plays it at a chosen BPM with pitch preserved (Signalsmith Stretch, WASM AudioWorklet). Listening only, no export.

## Commands
- `export PATH="$HOME/.cargo/bin:$PATH"` - needed before any Tauri/cargo command (rustup installed without modifying PATH)
- `cd src-tauri && cargo test` - Rust tests (file reading command)
- `npm test` - unit tests via Node's native TS stripping (`node --test tests/*.test.ts`)
- `npm run test:e2e` - builds, then Playwright on Chromium (≈ WebView2) + WebKit (≈ WKWebView) with the Tauri CSP injected
- `npm run tauri build -- --bundles app` - local macOS build; the `.dmg` step fails here (Finder AppleEvent timeout), CI builds the dmg
- `npm run build:web` - browser version into `dist-web/` (relative base, targets Chrome/Edge 109 + Firefox 115 for Windows 7/8); deployed to GitHub Pages by `pages.yml` when a release is published
- Release: bump version with `npm version X.Y.Z --no-git-tag-version` (also updates `package-lock.json`), in `src-tauri/tauri.conf.json` and in `src-tauri/Cargo.toml` (then `cargo test` updates `Cargo.lock`), commit, push a `vX.Y.Z` tag → draft release for macOS (arm64 + x64), Windows, Linux
- Before publishing with `gh release edit vX.Y.Z --draft=false`: all 4 builds succeeded, same asset names as the previous release, `latest.json` includes `darwin-aarch64`. Then check that the "Web version" workflow succeeded

## Gotchas
- `signalsmith-stretch` serialises its functions with `toString()` into a worklet Blob: never let Vite transform it. It's served raw by the `rawSignalsmith()` plugin in `vite.config.ts` and loaded with dynamic `import()`
- The stretch node needs `numberOfInputs: 1`; with 0 inputs `process()` throws while paused and the node dies
- Files imported by unit tests can't use TS parameter properties or other non-erasable syntax (Node strip-only mode)
- Drag-and-drop in the desktop app is Tauri's native one (`onDragDropEvent` → `read_audio_file` command in `src-tauri/src/lib.rs`): HTML5 drops from the Linux file manager carry no readable File. The HTML5 handler serves the browser (dev mode and the published web version)
- The web version is a shipped product: keep every Tauri API call behind `isTauri()` with a browser fallback (or a no-op, like updates)
- Desktop app needs Windows 10+ (Rust ≥1.78 std targets Win10; WebView2 dropped Win7/8 at v109). Windows 7/8 users go to the web version; don't try a Win7 desktop build
- Old-browser check for the web build: install `playwright@1.29.2` (Chromium 109) and `playwright@1.36.2` (Firefox 115) in a scratch folder and run the e2e flow on `dist-web` served under a sub-path
- In-app updates: Tauri updater + `latest.json` from the latest published release. Private signing key is at `~/.tauri/just-another-tempo-trainer.key` (no password) and in the GitHub secret `TAURI_SIGNING_PRIVATE_KEY`; never commit it. Local signed build: `TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/just-another-tempo-trainer.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build`. Without the env var, `createUpdaterArtifacts` makes `tauri build` fail
- BPM values are always integers (detection, tap, practice BPM snapping in `setRate`)
- Release asset names are version-free (`assetNamePattern` in release.yml) because the README links to `releases/latest/download/JustAnotherTempoTrainer_<os>_<arch>.<ext>`; keep them in sync
- Style is Bauhaus, shared with the sibling `../dettato-ritmico-app`: Jost, paper bg, red/yellow/blue tokens in `src/style.css`, square corners
- UI texts live in `src/i18n.ts` (English + Italian); add both
- When features change, also update `bundle.longDescription` in `src-tauri/tauri.conf.json` (shown in Linux package managers) and the README
- Linux `.deb` package name is `just-another-tempo-trainer`; app data lives in `~/.local/share/io.github.justanothertempotrainer`
- A macOS release build can be cancelled because GitHub has no free runner ("not acquired by Runner"): `gh run rerun <id> --failed` reruns only that one. `gh run watch` may exit while the run is still queued: poll `gh run view <id> --json status` instead
- The `github-pages` environment only accepts deploys from `main` and `v*` tags (repo settings, not in code). Manual deploy: `gh workflow run pages.yml --ref main`
- Balance is a 2×2 channel mix in `player.ts`, not a pan: stereo at the centre, and at either end both speakers play only that channel. Don't replace it with `StereoPannerNode`
