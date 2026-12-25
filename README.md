# Assembly Motion

Assembly Motion cuts an SVG drawing into one transparent image per part, and a small player makes those parts drop into place on a web page.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/poster.png">
  <img src="docs/clip.gif" width="400" alt="A line drawing of a small press assembles itself: the base lands, the frame and three plates drop into place, and an amber ring flashes where a part seats.">
</picture>

The same clip as video: [docs/clip.mp4](docs/clip.mp4) (8 seconds, no sound). The still: [docs/poster.png](docs/poster.png).

The base lands. Each part then travels to its seat, passes it by one pixel, latches back, and a thin ring flashes where it seated. A part can lift open instead, as the lid of the sample does. It plays once when the picture comes into view, then rests as the finished drawing. With reduced motion, only the finished drawing shows.

Use it for a drawing made of parts (a machine, a building, a diagram) that is too heavy to animate directly on a phone. The page only slides and fades small images, and the smoke check confirms that only `transform` and `opacity` animate, so the browser should have little to repaint while it moves. That is measured in Chromium only; it is not a promise for every browser or device. Do not use it for a drawing that must stay live (labels that change, colours that follow data).

## See it first

You need Git, Python 3 and a web browser. Nothing is installed; the sample's layers are already in the repository.

```sh
git clone https://github.com/lensmith-ai/assembly-motion.git
cd assembly-motion
python3 -m http.server 8000 --bind 127.0.0.1   # leave this running
```

Open <http://127.0.0.1:8000/example/sample/demo.html>.

## Install

To cut your own drawing you also need Node.js 18 or newer (the tests run on 18 and 22 in CI). Playwright with its Chromium browser is needed to render layers and to run the smoke check (`npm run smoke`); the player and the manifest checker need nothing installed.

In the repository folder (both commands download from the internet):

```sh
npm install
npx playwright install chromium
```

`npm install` installs Playwright 1.60.0, the one dependency, as declared in `package.json`.

## First use

Run these from the top of the repository. They render the sample drawing into a new folder named `out` and check the result.

```sh
node scripts/render-layers.mjs --config example/sample/sample.config.json --out out/layers --scratch out/scratch
node scripts/check-manifest.mjs out/layers/manifest.json
```

The renderer prints one line per part and a stack check line. The stack check draws the layers at their boxes and compares them with a one-pass render of the whole drawing; the line must read `0 of ... pixels over 8 levels`. The manifest check must end with `check-manifest: PASS`. The manifest check reads files and hashes only: it does not look at pixels or at a browser.

To see the sample move, serve the repository folder and open the demo page, as in See it first. Start the server in one terminal and leave it running (skip this if it is already running):

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8000/example/sample/demo.html>. Add `?layers=layers-light/` to the address for the light version. The page must be served over http: a browser will not fetch the manifest from a `file://` page, so double-clicking `demo.html` shows nothing. The demo plays the committed layers in `example/sample/layers/`, not the `out/layers` you just rendered; `?layers=` accepts only a folder under the demo's own folder.

To check the player in a real browser, run this in a second terminal while the server runs:

```sh
npm run smoke
```

It must end with `smoke-player: PASS`. It checks that every layer decodes, that only `transform` and `opacity` animate, that no ring flashes before its part has arrived (also on a slow or failing network), and that reduced motion shows the finished picture. It checks the behaviour of the page you name, in Chromium only; it does not check how the drawing looks. It also writes frames of the animation (at 0, 25, 50, 75 and 100 percent of the run) to `out/smoke`; [example/frames/sample-050.png](example/frames/sample-050.png) and [example/frames/sample-100.png](example/frames/sample-100.png) are two of them, halfway through and finished. If port 8000 is busy, serve on another port and run the script directly: `node scripts/smoke-player.mjs --url http://127.0.0.1:8011/example/sample/demo.html --out out/smoke`.

Two more commands need no browser:

```sh
npm run check
npm test
```

`npm run check` checks the two sample manifests. `npm test` runs the manifest checker on the sample and on damaged copies (it expects a pass, then clean FAIL lines and no stack trace), and checks that the renderer refuses a part id, `--ts-name` or `--src-prefix` that could write outside its folders or break the generated files, and a `maxOver8` that is not a whole number. Eight renderer tests open a browser; they are skipped, with a stated reason, when Playwright is not installed.

## The few concepts

- **Part.** A group in your SVG with a `data-part="name"` attribute. Each part becomes one image.
- **Config.** A JSON file that tells the renderer what to cut and how (the keys are listed below). [example/sample/sample.config.json](example/sample/sample.config.json) is a working one.
- **Manifest.** The renderer's output, `manifest.json`: the frame, the paint order, each layer's file, box, hash and seat, and the choreography. The checker and the player both read it.
- **Frame part.** A part that lands as the base or lifts open, with no ring (`frameParts`).

## Use it on your own drawing

1. Give each part of your SVG a `data-part="name"` attribute. A name uses only letters, digits, `_` and `-`, and starts with a letter or digit, because it becomes a file name; the renderer stops and names any other id before it writes anything.
2. Save a config next to the SVG (any name, for example `my-drawing.config.json`) and copy the keys you need from the table below.
3. Render and check as in First use, with `--config my-drawing.config.json`.
4. Copy `player/assembly-player.css`, `player/assembly-player.js` and the rendered layers folder next to your page, and mount the player:

```html
<link rel="stylesheet" href="assembly-player.css" />
<div class="band"></div>
<script src="assembly-player.js"></script>
<script>
  fetch('layers/manifest.json').then((r) => r.json()).then((m) => {
    AssemblyMotion.mount(document.querySelector('.band'), m, { base: 'layers/' });
  });
</script>
```

Three rules the renderer enforces on your drawing:

- A part must be a direct child of the root `<svg>`. A `data-part` element nested deeper is ignored, with a warning.
- The config's `parts` list must be in the drawing's document order, back to front. If it is not, the run prints both orders and exits 1. Leave `parts` out to use the document order.
- Every other drawable element directly under the root is hidden in every layer and in the one-pass composite, with a warning. Only `defs`, `style`, `title`, `desc`, `metadata` and `script` are kept. A background drawn outside any part will not appear, so give it a part of its own.

Config keys, as the renderer reads them. A command-line flag overrides the key of the same meaning. Paths in the config resolve against the config's folder; paths in flags resolve against the folder you run from.

| Key | Flag | Meaning | Default |
|---|---|---|---|
| `svg` | `--svg` | Path to the drawing. | required |
| `out` | `--out` | Folder for the layer files and `manifest.json`. | required |
| `parts` | `--parts` | Part ids in paint order (a list, or comma-separated in the flag). | the parts found in the drawing |
| `partAttr` | `--part-attr` | Attribute that marks a part. | `data-part` |
| `rootSelector` | `--root` | CSS selector of the drawing's root svg. | `svg` (the first one) |
| `css` | `--css` | Stylesheet files the drawing needs (a list, or comma-separated in the flag). | none |
| `extraCss` | none | CSS text added to the render page after the stylesheets. | empty |
| `height` | `--height` | Frame height in CSS px, a whole number. The width follows the drawing's aspect. | 64 |
| `scale` | `--scale` | Device pixels per CSS px, a whole number. | 3 |
| `quality` | `--quality` | WebP quality from 0 to 1; 1 is lossless. | 1 |
| `pad` | `--pad` | Space around the parts, in the drawing's viewBox units. | 6 |
| `srcPrefix` | `--src-prefix` | Text put before each file name in the manifest's `src`. | empty |
| `paper` | `--paper` | Colour the stack check draws on. | `#ffffff` |
| `maxOver8` | `--max-over8` | Pixels the stack check may find more than 8 levels off: a whole number, 0 or more. Anything else is refused before the browser opens. | 0 |
| `scratch` | `--scratch` | Folder for `composite.png` and one PNG per part. A folder you name is used as it is and is never removed. | a new private folder (mode 0700) in the system temp folder, removed at the end |
| `keepScratch` | `--keep-scratch` | Keep the default scratch folder instead of removing it. The run prints its path. It also stays if the stack check fails. | off |
| `seats` | none | Where each part's ring flashes: `{ "id": [x, y] }` in the drawing's viewBox units. | the centre of the part's box |
| `frameParts` | none | Ids of parts that land as the base or lift open, with no ring. Copied into the manifest. | none |
| `choreography` | none | Per part `{ "at": seconds, "from": px }`; a lid that lifts is `{ "at", "from", "kind": "lift", "open": seconds }`. Copied into the manifest. | the player's own plan |
| `emitTs` | `--emit-ts` | Also write the manifest as a TypeScript module at this path. | none |
| `tsName` | `--ts-name` | Name used in that module (letters, digits, `_`). | `LAYER` |

The band (its paper, grid and centring) belongs to your page. The ring colour and size are the CSS variables `--am-ring` and `--am-ring-size` on `.am-machine`. The options of `mount` are listed at the top of [player/assembly-player.js](player/assembly-player.js). Serve the page over http, as for the demo.

How the player behaves:

- It plays once in view, then holds the finished picture.
- It starts only after every layer has decoded, so a ring never flashes on an empty seat.
- With reduced motion it shows the finished picture and nothing moves.
- It animates only `transform` and `opacity`.

## Limits

- The file names carry a hash of their bytes, and the bytes depend on the Chromium build. A different Playwright version may write different file names for the same picture. The stack check is what must pass, not the names.
- Lossy WebP blurs thin ink. The sample uses quality 1, which Chromium writes as lossless.
- `render-layers.mjs` puts your SVG, stylesheets and config into a browser page and reads the paths they name, so use only drawings, stylesheets and configs you trust. Run the smoke check only on pages you trust, too.
- The scratch PNGs are the unpublished layers of your drawing. The default folder is private to you and is removed after each run. A scratch folder you name keeps them until you delete it, so pick one only you can read.
- A part with no move sits still while the rest assemble. The manifest check fails it.
- The player is decorative by default (hidden from screen readers). Pass a `label` option if the picture carries meaning.

## Tested with

Node 22.23.4 and Playwright 1.60.0 (Chromium) on Linux. The player is tested in Chromium only.

## Maintenance, bugs and security

One person maintains this on a best-effort basis. Report bugs and ask questions in [GitHub Issues](https://github.com/lensmith-ai/assembly-motion/issues); to change something, see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Licence and credits

[MIT](LICENSE), Copyright (c) 2026 Arya Murthi. The sample drawing uses drawing styles from the anatomy figure kit (MIT); see [THIRD-PARTY.md](THIRD-PARTY.md) and [example/sample/THIRD-PARTY-NOTICE.txt](example/sample/THIRD-PARTY-NOTICE.txt).
