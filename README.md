# Tranquilizer Visualizer

A pixel ecosystem that runs on your own images. Load a picture and it becomes a living landscape of glowing cells: colours turn into materials that drip, burn, melt, flood, rust, rot and overgrow.

![Tranquilizer Visualizer: a picture breaking down under an eruption](docs/screenshot.jpg)

Inspired by Uncanny's video for Oneohtrix Point Never's *D.I.S.*, a screen recording of a fictional forecasting program whose landscape slowly gives way to fire, rain and moss. This is an independent fan-made tool and is not affiliated with Uncanny or Oneohtrix Point Never.

## Running it

No install or build step. It's plain HTML, CSS and JavaScript.

- **On your computer:** download or clone this repository and open `index.html` in a browser (Chrome, Edge, Firefox or Safari).
- **Online:** host it with GitHub Pages (Settings → Pages → deploy from the `main` branch, root folder) and share the link.

## Using it

![The controls panel](docs/screenshot-controls.jpg)

1. **Choose a source:** *Load* an image (or drag and drop or paste one), use the *Sample*, or press *Draw* to start on an empty canvas.
2. **Watch it come in:** by default the picture fades in from the top with the simulation already running. The Intro setting can instead wait until the picture has loaded, or load it instantly.
3. **Stir things up** with events and brushes, and tune the ecosystem with the sliders.
4. **Hide the panel** (H) for a clean view, and use *Record* to save a video or *Save PNG* for a still.

### Keyboard shortcuts

| Key | Action | Key | Action |
|---|---|---|---|
| Space / P | Pause or resume | Enter | Restart |
| R | Rainstorm | E | Eruption |
| G | Gas vent | I | Wildfire |
| M | Overgrow | X | Distort |
| V | Ripple | H | Hide or show the panel |
| F | Fullscreen | S | Save PNG |
| D | Registration dots | [ ] | Slower / faster |
| 1–0, - | Brushes (Select set) | C / T | Glitch / Roots brush |
| Q / W | Mask / Unmask brush | | |

### Masking

Paint a mask (Q) over anything you want to protect, such as a face. Masked areas are untouched by the simulation, and the decay piles up around them. The easiest way is to pause first, paint the mask, then play.

### Brushes

*Select* shows a short set on the number keys. *All* shows a brush for every material, which is handy in Draw mode.

## How colours become materials

Each pixel of the picture is turned into a material by its hue, saturation and brightness.

| Colour in the picture | Becomes | What it does |
|---|---|---|
| Green | Grass | Burns; grows with water |
| Blue | Melting rock | Drips away as water |
| Bright red, vivid orange | Ember | Smoulders and throws flames |
| Deep red | Petrol | Runny, floats on water, flash-burns |
| Tan, skin tones | Wood | Chars and turns to ash; rots when wet and grows mushrooms |
| Brown | Soil | Crumbles; turns to mud when wet |
| Very dark brown | Oil | Thick, floats, burns slowly, makes a rainbow slick on water |
| Bright yellow | Sulphur | Burns blue and gives off fumes that come down as acid rain |
| Ochre, dull yellow | Sand | Crumbles; heat turns it to glass |
| Pink, magenta | Trapped gas | Escapes when exposed and explodes when lit |
| Purple | Dye | Bleeds its colour into water |
| White | Snow | Falls and piles up; melts with heat; freezes water into ice |
| Light grey | Metal | Water rusts it, and the rust crumbles |
| Dark grey | Rock | Crumbles slowly |
| Black (below the cut-off) | Empty | Things can fall and flow into it |

Lava, acid, roots and glitch are brush-only.

### The ecosystem

- Moss creeps over surfaces, turns rock into soil, sprouts tall grass, hangs roots and vines from overhangs, and in time grows small flowers.
- Fire spreads through anything flammable and drops embers. Burning wood leaves smoke and some ash.
- Heat from eruptions and lava makes things glow; they cool from the edges inward, and water or snow cools them quickly in bursts of steam.
- Steam condenses back into rain. Lava meeting snow or ice causes steam explosions, and acid eating metal gives off flammable gas.
- Falling particles drift in a gentle breeze, and glitch cells scramble colours and materials as they spread.

## Project structure

```
index.html            The page
css/style.css         Styles for the controls panel
js/visualizer.js      Simulation, rendering and controls
assets/font.css       The ModernDOS font, embedded so the page works when opened from disk
assets/ModernDOS8x16.ttf   The same font as a normal file
assets/sample.js      The sample artwork, embedded for the same reason
assets/sample.jpg     The same artwork as a normal image
docs/                 Screenshots for this README
```

`font.css` and `sample.js` exist because browsers block a page opened straight from disk from reading separate font and image files. Embedding them keeps the page working whether it's opened from a folder or hosted online.

## Credits and licences

- **Code:** MIT licence; see [LICENSE](LICENSE).
- **Sample artwork** (`assets/sample.jpg`, `assets/sample.js`): © the author, all rights reserved. It is not covered by the MIT licence. Please don't reuse it outside this project without permission. See [assets/ARTWORK-LICENSE.txt](assets/ARTWORK-LICENSE.txt).
- **Font:** [Modern DOS 8x16](https://creativecommons.org/publicdomain/zero/1.0/) by Jayvee Enaguas (HarvettFox96), released under CC0 1.0 (public domain).
- **Inspiration:** Uncanny's video for Oneohtrix Point Never's *D.I.S.*
