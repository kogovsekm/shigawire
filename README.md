![Shigawire desktop screenshot](src/assets/app_example.png)

# Shigawire

[![GitHub release](https://img.shields.io/github/v/release/kogovsekm/shigawire)](https://github.com/kogovsekm/shigawire/releases)
[![GitHub downloads](https://img.shields.io/github/downloads/kogovsekm/shigawire/total.svg?label=downloads)](https://github.com/kogovsekm/shigawire/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A desktop photo manager that organizes and repairs your library, built first for Google Takeout photo and video exports.

The name comes from Frank Herbert's *Dune*, where shigawire is the wire that recordings are stored on. Shigawire was previously called Google Takeout Repair Tool.

Built as a local desktop tool to make Google Takeout cleanup easier, faster, and less frustrating.

It runs fully local on your machine using Electron.

If your Google Takeout export has missing photo dates, broken metadata, JSON sidecars, wrong folder structure, or media files that need reorganizing after export, this app is built for that exact workflow.

It helps restore metadata from Google Takeout sidecar JSON files, repair dates and descriptions where possible, and organize exports into cleaner year or year/month folders without uploading anything to the cloud.

> [!TIP]
> This tool is designed for people searching for ways to fix Google Takeout metadata, restore photo dates from sidecar JSON files, and reorganize exported media before importing it elsewhere.

## Endorsement

If you find this app valuable, consider giving it a star :star:, sharing it with others who might benefit, or contributing to the project if you have ideas for improvements or new features.

## Why This Exists

Google Takeout exports often leave people with media libraries that are hard to import back into photo tools cleanly.

Common search terms this project is designed to solve:

- Google Takeout metadata missing
- restore photo dates from Google Takeout
- fix Google Takeout JSON sidecars
- organize Google Takeout photos by year and month
- repair EXIF metadata from Google Takeout exports

## Who This Is For

- People moving out of Google Photos and trying to preserve timestamps and metadata.
- Anyone with a Takeout archive full of sidecar JSON files and messy folders.
- Users who want a local desktop workflow instead of an online upload service.

## Common Google Takeout Problems This Fixes

- Photos and videos sorted into the wrong chronological order after export.
- Metadata trapped in Google Takeout sidecar JSON files instead of media files.
- Exports that need clean year or year/month folder structures before reimport.
- Already-exported folders that need flattening, cleanup, and safer reorganization.

## Before And After

Before:
Google Takeout media spread across nested export folders with separate JSON sidecars and inconsistent timestamps.

After:
Media copied or reorganized into cleaner folders with repaired metadata where available, safer names, and clearer import-ready structure.

## Feedback

If your Takeout export has an edge case this tool does not handle yet, open an issue in the repository and include a small reproducible example if possible.

# Installation

Download the release asset that matches your operating system from the GitHub Releases page.

- macOS Apple Silicon: use `Shigawire-<version>-arm64.dmg`
- macOS Intel: use `Shigawire-<version>-x64.dmg`
- Windows 64-bit: use `Shigawire-Setup-<version>.exe`
- Linux 64-bit: use `Shigawire-<version>-x86_64.AppImage`
- Linux ARM64: use `Shigawire-<version>-arm64.AppImage`

If you build the installers locally, open the `release` folder in the project root and choose the same file names listed above.

Checksums for the release artifacts are provided in `release/SHA256SUMS.txt` and can be used to verify downloads.

> [!IMPORTANT]
> Always verify that you downloaded the installer for the correct platform before opening it.


# Installation caveats

- macOS: because the app is currently distributed without Apple notarization, Gatekeeper may block the first launch. If that happens, open System Settings > Privacy & Security, scroll to the security section near the bottom, and allow the blocked app to run. Then launch it again.
- macOS: Apple Silicon users should prefer the `-arm64.dmg` build. The `-x64.dmg` build is for Intel Macs and may require Rosetta on Apple Silicon.
- Windows: SmartScreen may warn that the app is from an unrecognized publisher because the installer is not code-signed with a trusted commercial certificate yet. If you trust the release, choose More info and then Run anyway.
- Linux: the AppImage may not start until it has executable permission. If needed, run `chmod +x Shigawire-<version>-x86_64.AppImage` and launch it again.
- Linux: some distributions need FUSE/AppImage support packages installed before AppImages will open.

## What It Does

This app has two tabs:

- Organise: a step-by-step wizard that fixes dates, arranges and splits a folder. It opens first.
- Google Takeout Manager: pairs Takeout's `.json` files with photos and videos, and writes that information into copies of them.

## Core Features

- Local-first desktop app (no cloud upload).
- Organise wizard with a preview of what will happen before any file moves.
- Google Takeout workflow with separate source and output folders.
- Real-time progress updates and live logs.
- Run reports with warnings and problem files.
- Light and dark themes.
- Tab lock while a job is active, with warning toast when switching tabs.

## Organise Tab Features

Five steps. Each one can be left at its default, which changes nothing. The choices can be saved as a named preset on the review step; picking it later fills in the steps and, with a folder selected, goes straight to review. The folder and destination are not saved.

1. **Folder.** A warning appears if it holds `.json` files.
2. **Dates:** leave as is, copy modified to created, copy created to modified, use the earlier of the two, or use the date taken from the photo or video metadata (file contents are not changed; files without one keep their file date). On Linux only the modified date can be set this way.
3. **Arrange:** keep folders, by year and month, by year, merge month folders into their year, or move everything into the selected folder. Photos and videos can also be renamed by date (`2024-03-15_14-22-05.jpg`). Videos and screenshots (recognised by file name) can go into `Videos` and `Screenshots` folders, and all but one of each set of byte-for-byte identical photos or videos can be moved to `Duplicates`. Nothing is deleted.
4. **Split:** into a number of folders (balanced by size or by file count), or at most a number of files per folder. It applies inside each folder, or to everything together when folders are not arranged by date. Result folders are `Part 1`, `Part 2` and so on. A number larger than the file count is reduced to fit.
5. **Review and run:** a preview, "Remove empty folders" (on by default), and where the result should go:
   - **Check a copy first** (default): organise a temporary copy, then apply it to the folder.
   - **Save to a new folder:** organise a copy in an empty folder you choose. The original is not changed.
   - **Change this folder directly:** no extra space needed.

Behaviour:

- `.json` files are never counted, moved or changed. Run Google Takeout Manager on a raw export first.
- The date options change only file dates. Photo and video contents, including the date taken in their metadata, are never rewritten.
- Symlinks stay where they are, and are repointed when the file they refer to moves.
- A review copy you did not apply (a `-temp-…` folder) is left out of later runs. Delete it when you no longer need it.
- System files such as `.DS_Store` are not counted or moved. macOS `._` companion files are left to follow their file.
- Same-named files are renamed, never overwritten.
- Applying a reviewed copy replaces the folder's contents. The originals move to the system Trash once every reviewed file is in place, and are put back if that fails. If the Trash is unavailable, they stay in a "… originals" folder inside the selected folder.
- Applying is refused if files were added or changed after the copy was made, or if the app was restarted since. Organise the folder again.
- Nothing is moved into a folder that is a link (symlink), so files stay inside the folder you picked.
- Changing the folder directly has no undo.
- Both kinds of copy check for free disk space first and confirm every file arrived with the right size.
- A new folder must be empty and outside the folder being organised. If a run fails, nothing in it is deleted.

## Google Takeout Manager Features

- Restore metadata from Google sidecar JSON files.
  - Writes date/time, title, description, and available GPS metadata.
  - Uses exact, fuzzy, and title-based sidecar matching to handle varied JSON naming patterns.
  - Applies confidence thresholds to fuzzy/title matches so low-confidence JSON files are skipped instead of linked incorrectly.
  - Mirrors compatible metadata to multiple tag families.
  - Syncs filesystem modified time from trusted sidecar timestamp when available.
  - Restores `.MOV` extension for QuickTime-branded files.
- The output keeps the input's folder structure. Sort it afterwards in Organise.
- Duplicate-safe file naming using collision resolution.
- Inline path safety validation before each run (same folder / nested path protection).
- Non-empty output confirmation before processing.
- Hidden OS metadata files (for example `.DS_Store`, `Thumbs.db`) ignored for empty-folder checks.
- Sidecar cleanup summary after processing.

## Updates

Shigawire checks GitHub for a newer release once, when it starts. If there is one, it offers the update and shows an update button next to the theme toggle. Nothing is downloaded unless you accept.

- **Windows and Linux (AppImage):** the update downloads behind a blocking progress screen, installs and restarts the app.
- **macOS:** the app is not code-signed, so the button opens the releases page and you install the new version by hand.
- Updating is unavailable while a Takeout or organise run is in progress, or while a reviewed organise result is waiting to be applied.

A release is only visible to installed apps if it includes the `latest*.yml` files (and `.blockmap` files) that the build writes to `release/`.

## Releasing

In a Claude Code session in this repository, say "prepare a new release". The steps are in [.claude/skills/prepare-release/SKILL.md](.claude/skills/prepare-release/SKILL.md): a version bump that you commit, then a local build, a draft GitHub release and publishing after your approval.

## How To Run

### Prerequisites

- Node.js LTS
- npm

### Quick Start

```bash
# install dependencies
npm install

# start the desktop app in development mode
npm run dev

# create production bundles
npm run build

# run tests
npm run test
```

### Install

```bash
npm install
```

### Start Development App

```bash
npm run dev
```

### Build Production App

```bash
npm run build
```

### Run Tests

```bash
npm run test
```

## Packaging

Configured installer targets:

- macOS: DMG
- Windows: NSIS
- Linux: AppImage

Build installers for the current host:

```bash
npm run dist
```

Build all supported release installers, bump to a target version, and regenerate checksums in one command:

```bash
npm run release:all -- 1.0.6
```

When running `release:all`, the version argument is used to update the version in `package.json`, which is then used by `electron-builder` to set the version in the generated installers. Please check the latest version on the Github Releases page and bump accordingly.

Output folder:

```text
release/
```

## Scripts

```bash
npm run dev        # run renderer and Electron in development mode
npm run build      # build renderer and Electron bundles
npm run dist       # package installers via electron-builder
npm run release:all -- 1.0.6  # bump version, build macOS+Windows+Linux installers, regenerate SHA256SUMS
npm run test       # run unit/integration tests with Vitest
npm run lint       # run ESLint
npm run benchmark  # run synthetic processing benchmark
```

## Project Structure

```text
electron/main.ts                         app lifecycle and IPC handlers
electron/preload.ts                     secure renderer bridge
electron/processor.ts                   repair and post-process logic
src/App.tsx                             primary renderer UI (tabs, actions, progress, logs)
src/components/ProcessReportDialog.tsx  repair report dialog
src/components/OrganiseReportDialog.tsx organise report dialog
src/types/electronApi.ts                shared renderer-side API types
```

## Safety Notes

- Repair writes into a destination folder you choose.
- Organise works in place on the selected folder.
- Keep a backup of original Takeout exports before large runs.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
