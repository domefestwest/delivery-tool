# Software inside this app

The Delivery Tool itself is open source under the MIT licence. It starts these separate programs and libraries:

| Part | Licence | Source |
|---|---|---|
| FFmpeg 9.1 (`ffmpeg`, `ffprobe`) | GPL version 2 or later | https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz |
| x265 4.2 (inside FFmpeg) | GPL version 2 or later | https://bitbucket.org/multicoreware/x265_git/downloads/x265_4.2.tar.gz |
| Electron and Chromium | MIT, BSD and others | https://github.com/electron/electron |
| React | MIT | https://github.com/facebook/react |

FFmpeg and x265 are unmodified. The exact build steps are in the `engine` folder at
https://github.com/domefestwest/delivery-tool, so anyone can make the same programs.
Licence text: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
