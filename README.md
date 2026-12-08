# Atlas Rush

A map quiz: pick a region, then type every country before the clock runs out.

## How to play it
Double-click `index.html` to open it in your browser. You don't need internet or any installs.

## How the files fit together
| File | What it does |
|---|---|
| `index.html` | The page: start screen, game screen, and which scripts to load |
| `css/style.css` | All the colours and layout (light and dark mode) |
| `js/countries.js` | The regions (time limit, map zoom) and all 197 countries with their accepted spellings |
| `js/game.js` | Draws the maps, checks your answers, runs the timer, saves best scores |
| `data/world-50m.js` | Detailed country borders (Natural Earth, public domain) used in the game |
| `data/world-110m.js` | Simpler borders used for the start-screen thumbnails |
| `vendor/` | D3 (draws maps) and topojson-client (unpacks the border data) |
| `favicon.svg` | The tab icon (a globe). `favicon-32.png` and `apple-touch-icon.png` are PNG copies for Safari and phone home screens |

## Common changes
- **Accept another spelling:** add it to that country's `aliases` in `js/countries.js`.
- **Change a time limit:** edit `time` (in seconds) for that region in `REGIONS`.
- **Move a country to another region:** change its `region`.
- **Change colours:** edit the variables at the top of `css/style.css`.

## Ideas for next
- Put it online (GitHub Pages or Netlify, both free)
- Pause button, and a "show me" hint that flashes one unnamed country
- Capital cities mode, or flags mode
