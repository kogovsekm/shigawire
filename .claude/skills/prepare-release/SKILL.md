---
name: prepare-release
description: Use when asked to prepare, cut, build, publish or ship a new release or version of Shigawire, or when told that a release version bump has been merged.
---

# Prepare a Shigawire release

Releases are built locally on the maintainer's Mac and published to GitHub.
Installed apps update from the **published** release marked latest, so publishing
is the moment users are affected.

**Hard rules**
- Never create commits. The maintainer commits and merges the version bump.
- Never publish without an explicit OK for that version, given after the draft exists.
- Never replace files on a published release. Fix the problem in the next version.

Decide the phase first: if `package.json` on `main` already has a version with no
published release, go to Phase 2. Otherwise start Phase 1.

## Phase 1: version and notes

1. Require a clean tree on `main`, then `git pull --ff-only`.
2. Find the last release: `gh release view --json tagName --jq .tagName`, and read
   `git log <tag>..main --oneline`. If there are no commits, say so and stop.
3. Propose the version and wait for confirmation: major for breaking changes
   (app ID, file locations, removed features), minor for features, patch for fixes.
4. `git switch -c release/<version>`
5. `npm version <version> --no-git-tag-version`
6. Write `docs/releases/<version>.md` for users, not developers:

   ```markdown
   ## What's new in <version>

   ### Downloads

   | Platform | File |
   |---|---|
   | Windows (x64 and ARM) | [Shigawire-Setup-<version>.exe](https://github.com/kogovsekm/shigawire/releases/download/v<version>/Shigawire-Setup-<version>.exe) |
   | macOS, Apple Silicon | [Shigawire-<version>-arm64.dmg](https://github.com/kogovsekm/shigawire/releases/download/v<version>/Shigawire-<version>-arm64.dmg) |
   | macOS, Intel | [Shigawire-<version>-x64.dmg](https://github.com/kogovsekm/shigawire/releases/download/v<version>/Shigawire-<version>-x64.dmg) |
   | Linux x64 | [Shigawire-<version>-x86_64.AppImage](https://github.com/kogovsekm/shigawire/releases/download/v<version>/Shigawire-<version>-x86_64.AppImage) |
   | Linux ARM64 | [Shigawire-<version>-arm64.AppImage](https://github.com/kogovsekm/shigawire/releases/download/v<version>/Shigawire-<version>-arm64.AppImage) |
   | Checksums | [SHA256SUMS.txt](https://github.com/kogovsekm/shigawire/releases/download/v<version>/SHA256SUMS.txt) |

   ### Added

   - **Feature name** — what the user can now do.

   ### Fixed

   - **Problem** — what used to go wrong and what happens now.
   ```

   The Downloads table is always included, with `<version>` filled in. Omit other
   empty sections and internal changes.
7. Show the diff and suggest the commit message `release: <version>`. **Stop here.**

## Phase 2: build, draft, publish

Run these after the maintainer says the bump is merged.

1. Preconditions, all required:
   - on `main`, clean tree, `git pull --ff-only`
   - `node -p "require('./package.json').version"` equals `<version>`
   - `git ls-remote --tags origin v<version>` prints nothing
   - `gh release view v<version>` fails with "release not found"
2. `npm ci && npm run electron:install && npm run lint && npm test && npm audit --omit=dev`.
   Stop on any failure.
3. `npm run release:all -- <version>`. It wipes `release/` and fails if update
   metadata is missing. `git status` must still be clean afterwards.
4. Create the draft. A draft creates no tag and is invisible to installed apps.

   ```bash
   gh release create v<version> --draft --target "$(git rev-parse HEAD)" \
     --title v<version> --notes-file docs/releases/<version>.md \
     release/*.dmg release/*.AppImage release/*.exe release/*.blockmap \
     release/latest*.yml release/SHA256SUMS.txt
   ```

5. Check that every file the updater will ask for was uploaded. This must print nothing:

   ```bash
   assets="$(gh release view v<version> --json assets --jq '.assets[].name')"
   sed -nE 's/^ *(- )?url: //p' release/latest*.yml | sort -u |
     while read -r file; do
       printf '%s\n' "$assets" | grep -qxF "$file" || echo "MISSING $file"
     done
   ```

6. Report the draft URL, the asset list and anything not tested. Ask:
   "Publish v<version>? Installed apps will offer it on their next start." **Stop here.**
7. After an OK: `gh release edit v<version> --draft=false --latest`
8. Verify, then `git fetch --tags`. The version printed must be `<version>`:

   ```bash
   curl -sfL https://github.com/kogovsekm/shigawire/releases/latest/download/latest.yml | grep '^version:'
   ```

## If something fails

| Situation | Action |
|---|---|
| Build or checks fail | Report the output. Do not create a draft. |
| Draft is wrong | Ask before `gh release delete v<version>`, then rebuild. |
| Published release is broken | Say so, and prepare the next patch version. |
| Build fails with error `-86` | An Intel-only build tool; check `build.toolsets` in `package.json`. |

## Notes

- `SHA256SUMS.txt` covers installers only.
- macOS is unsigned: Mac users are sent to the releases page to install by hand.
- 2.0.0 is the first Shigawire release. Its notes must say that 1.0.7 and older
  have no updater, install separately from the old app, and that the old
  "Google Takeout Repair Tool" should be removed by hand.
