# RingSpinner

A tiny colour-matching bounce game. The ring is made of 12 coloured segments.
The ball bounces inside it, and every bounce must land on the ball's own colour.

- **Hit the right colour** → +1, the ball changes colour, and you have to spin
  the ring so the next bounce lines up.
- **Hit the wrong colour** → the round is over.
- The dotted line and the marker on the ring show where the next bounce will
  land, so you can plan the spin.

## Controls

- Drag the **← rotate →** bar under the ring (mouse or finger).
- Keyboard: `←` / `→` (or `A` / `D`).

## Run it

No build step and no Composer dependencies. To use the online high scores,
serve it with PHP (which also serves the static game):

```sh
php -S localhost:8123
```

then visit <http://localhost:8123/>. Opening `index.html` directly still runs
the game, but without online high scores.

High scores are stored in SQLite. By default the database is created beside
the project folder, outside the served directory, at
`../ringspinner-data/scores.sqlite3`; set `RINGSPINNER_DB_PATH` to override.

You are only asked for a name when a score reaches a top-10 board — daily
(last 24 hours), weekly (7 days), monthly (30 days), or all time. The prompt
lists every board reached and the rank achieved. A previously saved name is
filled back into the field, where it can be changed.

## Files

- `index.html` – markup and screens
- `style.css` – layout, HUD, overlay cards
- `game.js` – ring, ball physics, scoring, input, sound, rendering
- `api/scores.php` – PHP/SQLite high-score API
- `manifest.webmanifest` – PWA metadata
- `sw.js` – service worker (offline play, background cache refresh)
- `assets/icons/` – app icons

It's a PWA: install it from the browser (or Add to Home Screen) and it also
runs offline.

## License

GPL-3.0. See [LICENSE](LICENSE).
