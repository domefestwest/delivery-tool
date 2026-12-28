# Dome Fest West Delivery Tool

Your film was selected. This free app gets your finished film ready for the dome and packs it into one zip file to send to us.

**[Download](https://github.com/domefestwest/delivery-tool/releases)** (Mac and Windows). Read the short **[install guide](./INSTALL.md)** first, because your computer will show a warning.

This is a beta. If anything looks wrong, please tell us at **Ryan@domefestwest.com**.

## What it does

| You have | The app |
|---|---|
| H.265, 10-bit, square, 3840 to 8192 pixels, exactly 30 or 60 fps | Delivers your own file, bit for bit |
| ProRes, H.264, DNxHR or another video at 30 or 60 fps | Makes one high-quality H.265 file |
| A folder of PNG, EXR or TIFF frames | Shows you the colors, then makes one H.265 file |
| Another frame rate (24, 25, 29.97, 59.94) | Stops and asks you to export again or contact us |
| Missing or damaged frames, or a picture that is not square | Stops and tells you what is wrong |

**Sound:** one 5.1 or stereo file, six mono files, or the sound in your video. The app makes a 48 kHz, 24-bit WAV that plays beside the picture. 5.1 is written in the order L, R, C, LFE, Ls, Rs. It shows the level of each channel and never changes your levels.

**The zip** holds your video, your sound, a readable report and MD5 and SHA-256 checksums for every film and sound file. The app reads the whole zip back before it says it is finished.

**When the festival receives it:** open the app, choose **File**, **Check a received delivery**, and pick the zip. Every file is compared with its checksum, and any damage is named. After unzipping, any MD5 program can do the same with the `checksums.md5` file inside.

## What it does not do

- It never changes, moves or deletes your original files.
- It does not use the internet. Nothing is uploaded, and there is no account or tracking.
- It does not need administrator rights.

## How long it takes

A ready H.265 file takes minutes. Encoding can take many hours: an 8K film at 60 fps can run for a day or more, even on a fast computer. If you can export 10-bit H.265 or have a faster machine, use that. Keep your computer plugged in.

You need free space for about twice the size of the finished film when encoding, or about the size of the film when it is ready already.

Questions: **Ryan@domefestwest.com**

For developers: [DEVELOPING.md](./DEVELOPING.md). MIT licence, with [third-party notices](./THIRD-PARTY-NOTICES.md).
