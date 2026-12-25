# Third-party material

- **Playwright 1.60.0** (Apache-2.0, https://github.com/microsoft/playwright). A development dependency, declared in `package.json` and not bundled. The renderer and the smoke check use it to drive Chromium. The player does not use it.
- **Anatomy figure kit** (MIT, Copyright (c) 2026 Ryan, https://github.com/wheresryan22/anatomy, commit 689dcf966e63d92be10a5d593c6e19e10acd4422). The sample drawing was drawn with the kit's iso primitives, and `example/sample/sample.svg` carries the kit's style sheet in its `style` element. Everything rendered from the sample (the layers, the frames, `docs/poster.png`, `docs/clip.mp4` and `docs/clip.gif`) inherits that. No other file of the kit is included. The licence text is in [example/sample/THIRD-PARTY-NOTICE.txt](example/sample/THIRD-PARTY-NOTICE.txt).

`docs/poster.png` (a 1080x1350 still), `docs/clip.mp4` (an 8-second clip without sound) and `docs/clip.gif` (the same clip, smaller, made from the mp4 with ffmpeg) show the sample drawing assembling. No script in this repository regenerates them. `example/frames/sample-050.png` and `sample-100.png` are two of the frames that `npm run smoke` writes.

The sample drawing, its layers, the frames, the poster and the clip are part of this repository and are released under its [MIT licence](LICENSE), apart from the kit's primitives and style sheet credited above.

No font files are bundled.
