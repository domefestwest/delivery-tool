# Parked code

Not part of the app and not in the installers. Kept so these can return later:

- the screener maker (small H.264 copies)
- settings for other festivals (`presets`, `FESTIVALS.md`)
- the Linux build (see the history of `.github/workflows/release.yml`)

It was set aside in version 0.18, when the tool was narrowed to Dome Fest West
masters. It ran on Electron 28 with a bundled FFmpeg 8.1.1, both available in the
history before that version. Known faults to fix before reusing any of it: the
5.1 sound embedding filled only one channel, EXR frames were labelled as HDR
without being converted, and Windows zips used a tool limited to 2 GB.
