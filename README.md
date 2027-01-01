# Shigawire

[![GitHub release](https://img.shields.io/github/v/release/kogovsekm/shigawire)](https://github.com/kogovsekm/shigawire/releases)
[![GitHub downloads](https://img.shields.io/github/downloads/kogovsekm/shigawire/total.svg?label=downloads)](https://github.com/kogovsekm/shigawire/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A desktop photo manager that tidies your photo and video library, and repairs Google Takeout exports. Everything runs on your own computer; nothing is uploaded.

<p align="center">
  <img src="src/assets/app_example.png" alt="Shigawire in the dark theme, on the Arrange step of the Organise tab" width="800">
</p>

The name comes from Frank Herbert's _Dune_, where shigawire is the wire that recordings are stored on. Shigawire was previously called Google Takeout Repair Tool.

## What it does

The app has two tabs:

- **Organise** (opens first): fix dates, sort, rename, separate and split any folder of photos and videos.
- **Google Takeout Manager**: put the details from Takeout's `.json` files back into your photos and videos.

Both show progress and a live log, and end with a report of warnings and problem files. There is a light and a dark theme.

## Organise

Five steps. Each can be left at its default, which changes nothing, and you see a preview before any file moves.

| Step | What you can choose |
|---|---|
| **1. Folder** | The folder to organise. You are warned if it holds `.json` files. |
| **2. Dates** | Leave as is, copy modified to created, copy created to modified, use the earlier of the two, or use the date taken. |
| **3. Arrange** | Keep folders, sort by year and month or by year, merge month folders into their year, or move everything into one folder. |
| **4. Split** | Into a number of folders (balanced by size or file count), or at most a number of files per folder. |
| **5. Review** | What will change, and where the result should go. |

On the Arrange step you can also:

- **Rename by date**, for example `2024-03-15_14-22-05.jpg`.
- **Separate videos and screenshots** into `Videos` and `Screenshots` folders. Screenshots are recognised by file name.
- **Set identical copies aside**: one of each byte-for-byte copy stays, the rest move to `Duplicates`.

Choose where the result goes:

- **Check a copy first** (default): organise a temporary copy, look at it, then apply it.
- **Save to a new folder:** organise a copy in an empty folder you choose. The original is not changed.
- **Change this folder directly:** no extra space needed, and no undo.

Your choices can be saved as a named preset and reused on another folder.

### What it will not do

- **Delete your photos.** Same-named files are renamed, never overwritten.
- **Rewrite what is inside a file.** Date options change only file dates, never the metadata in a photo or video. On Linux, only the modified date can be set from the date taken.
- **Touch `.json` files.** Run Google Takeout Manager on a raw export first.
- **Move files into a symlinked folder.** Symlinks stay put and are repointed when their file moves.

### Good to know

- Applying a reviewed copy replaces the folder's contents, and the originals go to the system Trash. If the Trash is unavailable, they stay in a "… originals" folder.
- Applying is refused if files were added or changed after the copy was made, or if the app was restarted since.
- A review copy you did not apply (a `-temp-…` folder) is left out of later runs. Delete it when you no longer need it.
- Both kinds of copy check for free disk space first and confirm every file arrived with the right size.
- Files without a date taken keep their file date.

## Google Takeout Manager

A Takeout export often loses photo dates and keeps them in separate `.json` files. This tab matches the two up and writes the result to an output folder you choose.

- Writes the date and time, title, description and location into copies of your photos and videos.
- Finds the right `.json` file despite Takeout's varied naming, and skips doubtful matches rather than guessing.
- Can apply the same details to `-edited` and `(1)` versions of a file (on by default).
- Ignores `0,0` locations, which mean "no location" (on by default).
- Gives QuickTime videos their `.MOV` extension back.
- Keeps the export's folder structure. Sort the result afterwards on the Organise tab.

## Install

Download the file for your system from the [latest release](https://github.com/kogovsekm/shigawire/releases/latest):

| System | File |
|---|---|
| Windows (x64 and ARM) | `Shigawire-Setup-<version>.exe` |
| macOS, Apple Silicon | `Shigawire-<version>-arm64.dmg` |
| macOS, Intel | `Shigawire-<version>-x64.dmg` |
| Linux x64 | `Shigawire-<version>-x86_64.AppImage` |
| Linux ARM64 | `Shigawire-<version>-arm64.AppImage` |

`SHA256SUMS.txt` on the same page lists the checksum of each file.

The app is not signed by a commercial certificate, so your system may warn you the first time:

- **macOS:** open System Settings > Privacy & Security, allow the blocked app, then launch it again.
- **Windows:** on the SmartScreen warning, choose **More info**, then **Run anyway**.
- **Linux:** make the AppImage executable with `chmod +x Shigawire-<version>-x86_64.AppImage`. Some distributions also need FUSE installed.

## Updates

Shigawire checks GitHub for a newer release when it starts. Nothing is downloaded unless you accept.

- **Windows and Linux:** the update downloads, installs and restarts the app.
- **macOS:** the update button opens the releases page, and you install the new version by hand.

Updating waits while a run is in progress or a reviewed result is waiting to be applied.

## Development

Requires Node.js 22.22+, 24.15+ or 26+, and npm 10+.

```bash
npm install
npm run electron:install   # downloads the Electron binary
npm run dev                # start the app in development mode
```

| Command | What it does |
|---|---|
| `npm run build` | Build the renderer and Electron bundles |
| `npm run lint` | Run ESLint |
| `npm test` | Run the tests with Vitest |
| `npm run dist` | Package an installer for this computer |
| `npm run release:all -- <version>` | Set the version, build all installers and write checksums to `release/` |
| `npm run benchmark` | Run the processing benchmark |

```text
electron/main.ts           app lifecycle and requests from the interface
electron/organise.ts       runs an organise recipe
electron/organisePlan.ts   works out what a recipe would change
electron/processor.ts      Google Takeout repair
electron/reviewCopy.ts     verified copies and applying them
electron/updater.ts        update check and install
src/App.tsx                tabs and the Takeout screen
src/components/organise/   the Organise wizard
```

### Releasing

In a Claude Code session in this repository, say "prepare a new release". The steps are in [.claude/skills/prepare-release/SKILL.md](.claude/skills/prepare-release/SKILL.md).

A release is visible to installed apps only if it includes the `latest*.yml` and `.blockmap` files that the build writes to `release/`.

## Feedback

Found an export or a folder the app handles badly? [Open an issue](https://github.com/kogovsekm/shigawire/issues) with a small example if you can. If Shigawire is useful to you, consider giving it a star :star:.

## License

MIT. See [LICENSE](LICENSE).
