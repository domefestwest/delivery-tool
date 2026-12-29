# Developing

Electron, React and Vite. There are no runtime npm packages: everything in `package.json` is a build tool, and only our own code, Electron and FFmpeg ship.

```
npm ci
npm start          # build the screens and open the app
npm run test:unit  # rules only, no FFmpeg needed
npm test           # rules and whole deliveries
npx electron test/ui.js screens   # walk through the real screens, saving pictures
node test/big.js   # full-size 8K, a zip over 4 GB, a full drive (Mac)
```

The tests and the app need FFmpeg in `engine/bin/<computer>`. Run `engine/build.sh mac-arm64` (needs cmake, nasm and pkg-config), or download `engine-…` from any "Test and build" run on GitHub.

## Where things are

- `presets/dfw-2027.json`: this year's rules. Change frame rates, sizes, contact and year here.
- `src-main/classify.js`: decides pass, encode or stop. Pure.
- `src-main/deliver.js`: runs a delivery. No Electron, so tests call it directly.
- `src-main/picture.js`, `audio.js`: FFmpeg arguments, colors, channels. `engine.js` is the only file that starts a program.
- `src-main/zip.js`, `check.js`, `report.js`: the package and its proof.
- `main.js`, `preload.js`, `src`: window, bridge, screens.
- `engine`: the FFmpeg recipe. Only listed features are built in.
- `parked`: older code that is not used.

## Rules

1. Never change or overwrite an artist's file. Clean up only files made by the same run.
2. Never correct a film silently. Stop, or say so in the notes.
3. The screens never send a file path to the app.
4. The app never uses the network.
5. FFmpeg arguments are a list, never a command line.

## Release

Merging to `main` raises the version, except during a beta. For the next beta, set the number yourself with `npm version 1.0.0-beta.2 --no-git-tag-version`. Then run **Release installers** in GitHub Actions. It repeats every test on Mac and Windows before publishing. Linux is paused.

The installers are not signed. Windows SmartScreen and macOS will warn. See `INSTALL.md`.
