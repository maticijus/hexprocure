# Brand assets

Banner, social preview, module cards, YouTube thumbnails and avatar for HexProcure.

## AI-made illustrations

The illustrations (`pic-*.jpg`) were made with an AI image model (Grok Imagine) on 2026-12-04. They are stylized cartoons of three invented characters, not photos, and show no real person, product or brand. Prompts are in [PROMPTS.md](PROMPTS.md). The model was asked for pictures only; all text in the composed graphics is real HTML text added afterwards.

## Files

| File | Size | Use |
|---|---|---|
| `banner.png` | 1280x640 | README top |
| `social-preview.png` | 1280x640 | GitHub repo social preview (upload by hand in Settings) |
| `card-core.png`, `card-sourcing.png`, `card-contracts.png`, `card-categories.png`, `card-agents.png`, `card-pirate.png` | 1200x675 | README Modules block |
| `thumb-*.png` (same six names) | 1280x720 | YouTube thumbnails |
| `avatar.png` | 512x512 | Avatar (the hex mark from `logo.svg`) |
| `pic-*.jpg` | 1280x720 | Raw illustrations |

## Re-render

`items.json` holds the copy and picture per file, `src/template.html` the layout and brand colours (`#0E1726` ground, `#4C9BE8` accent, `#EAF0F8` text). The generated `src/*.html` files are the per-image sources.

```
node docs/assets/render.mjs            # all
node docs/assets/render.mjs sourcing   # only files whose name contains "sourcing"
```

Needs Playwright with Chromium (repo devDependency) and `sharp` (installed with Next.js). Keep every PNG under 500 KB.
