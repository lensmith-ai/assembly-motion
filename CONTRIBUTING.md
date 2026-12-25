# Contributing

One person maintains this, on a best-effort basis.

- **A bug or a question:** [open an issue](https://github.com/lensmith-ai/assembly-motion/issues). Say what you ran, what you expected, what you saw, your operating system, the Node.js version and the commit. A small SVG that shows the problem helps most; send only one you may publish.
- **A security problem:** not in an issue; see [SECURITY.md](SECURITY.md).
- **A change:** for anything larger than a small fix, open an issue first. Keep a pull request to one thing and say how you checked it.

Run before and after:

```sh
npm test
npm run check
```

Browser tests are skipped when Playwright is not installed. A change to the player or the renderer also needs `npm run smoke` (see the README).
