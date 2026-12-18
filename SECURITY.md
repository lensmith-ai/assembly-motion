# Security policy

## Supported versions

Assembly Motion has no tagged releases. Only the newest commit on the default branch gets security fixes.

## Reporting a vulnerability

**Do not open a public issue for a security problem.** Report it privately instead, through
GitHub's private vulnerability reporting: on
[github.com/lensmith-ai/assembly-motion](https://github.com/lensmith-ai/assembly-motion), open the
**Security** tab and choose **Report a vulnerability**. Only the people who maintain the repository can read the report.

The button appears only when private vulnerability reporting is enabled in the repository's settings (Settings, then Code security, then Private vulnerability reporting). If the button is not there, it has not been switched on
for the repository yet. Then open a public issue titled "Security contact request" that says only
that you have a security report and asks for a private channel. Put no details of the problem in
it.

Please include:

- the commit you tested;
- which part is affected: the scripts or the player;
- what an attacker controls (the drawing, the config file, the manifest, the page that mounts the
  player) and what they gain;
- the smallest input that shows it, written for the report.

Never put real credentials or private files in a report or an issue.

## What is in scope

- The scripts in `scripts/` read local files (a drawing, a config, a manifest, layer images) and
  drive a local browser: `render-layers.mjs` puts the drawing into a page in headless Chromium, and
  `smoke-player.mjs` opens a page you name. A way to make them read, write or run something outside
  the folders you pass them is in scope.
- The player in `player/` runs on a web page and reads a manifest you give it. A way to make a
  manifest put markup or script into the page is in scope.

## Known limits that are not vulnerabilities

- `render-layers.mjs` inlines the SVG you give it into a browser page, so a drawing that carries
  its own script runs that script during the render. Render only drawings you trust.
- Layer images are plain files. The player does not check their hashes in the browser;
  `check-manifest.mjs` does that before you publish them.

## What to expect

Reports are handled on a best-effort basis; no response or remediation timeline is guaranteed.
This is a small project with one maintainer. Please give the maintainer a chance to ship a fix
before you disclose the details.
