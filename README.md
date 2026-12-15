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

No build step, no dependencies. Open `index.html` directly, or serve the folder:

```sh
python3 -m http.server 8123
```

then visit <http://localhost:8123/>.

## Files

- `index.html` – markup and screens
- `style.css` – layout, HUD, overlay cards
- `game.js` – ring, ball physics, scoring, input, sound, rendering
- `manifest.webmanifest` – PWA metadata
- `sw.js` – service worker (offline play, background cache refresh)
- `assets/icons/` – app icons

It's a PWA: install it from the browser (or Add to Home Screen) and it also
runs offline.

## License

GPL-3.0. See [LICENSE](LICENSE).
