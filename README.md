# numeric-text

SwiftUI's `numericText` content transition, for the web. When a number changes, only the digits that changed roll: the old digit leaves upwards with a soft blur while the new one rises from below, and the other way round when the value goes down. Everything else holds still, and the text beside the number glides along as it gets wider or narrower.

**Demo:** https://counter-demo.onemo.dev

- No dependencies, no stylesheet, about 14 kB minified and gzipped
- Works on any element; a Vue 3 / Nuxt component is included
- Made for sliders and live counters: changes land at most once a frame, and a digit that keeps changing rolls shorter and softer instead of piling up
- Made for slow devices too: it times its own frames and drops the blur, then more, when a device falls behind ([Slow devices](#slow-devices))
- Every part of the roll can be set: presets, distances, turns, blur, timing, spring, per direction or per digit ([Effects](#effects))
- And everything around it: which digits roll and whether they count their way like an odometer ([Rolling](#rolling)), what glides sideways, jumps or is replaced instead, which edge holds still, and in what order things go ([Movement](#movement))
- One set of options makes it change exactly like SwiftUI's own, measured from a recording ([Like SwiftUI](#like-swiftui))
- Takes any text, not only numbers (`"Track 3 of 12 · 2:45"`, `"−12.5 dB"`, `"Day pass"`): digits roll by place value and words morph, set with the font's own kerning ([Text](#text))
- Respects `prefers-reduced-motion`; screen readers get the plain text

## Install

```sh
npm i numeric-text
```

## JavaScript

```js
import { createNumericText } from 'numeric-text'

const price = createNumericText(document.querySelector('#price'))

price.show('€12.50') // only the digits that changed roll
price.show(1299)     // a number is written by Intl.NumberFormat
```

`createNumericText(element, options?)` takes the element over. Text it already holds is shown as it stands, so server-rendered text does not flash.

It returns:

- `show(content, { value?, animate? })`: shows a string or a number. `value` says which way the change rolls when the digits alone don't (a text like `"1.2k"`). `animate: false` swaps at once.
- `configure(options)`: changes options from the next `show` on.
- `text`: the text shown.
- `quality`: the weight it rolls at right now (`"high"`, `"medium"` or `"low"`).
- `animating`: whether anything of it is still moving.
- `destroy()`: stops pending work. The element keeps the last text.

## Options

Every option has a default; set only what should differ. They are grouped by what they decide.

**The text**

| Option | Default | |
|---|---|---|
| `locale` | the nearest `lang` attribute | The locale the text is written in. It tells the decimal mark from the grouping marks, and formats numbers given to `show`. |
| `decimal` | from the locale, else `.` | The decimal mark, when it should not come from the locale. |
| `format` | | `Intl.NumberFormat` options for numbers given to `show`. |
| `tabular` | `true` | Sets `font-variant-numeric: tabular-nums` on the element, so digits roll in place. |

**Which glyph becomes which, and which roll**

| Option | Default | |
|---|---|---|
| `align` | `"place"` | Which glyph of the new text takes the place of which of the old. `"place"` goes by place value: ones stay ones. `"start"` counts from the first character, `"end"` from the last. With these three, a glyph that is the same in its place holds still. `"edges"` keeps only what the two texts share at their start and at their end, and rolls everything between anew, glyph for glyph from the left. |
| `letters` | `"morph"` | How the words around the numbers change. `"morph"`: letters the old and the new text share glide to their new place, the others come and go, and a word that has little in common with the one before is swapped whole. `"roll"`: every letter rolls in its place, like a digit. See [Text](#text). |
| `roll` | `"changed"` | Which glyphs roll. `"changed"`: those whose character changed. `"span"`: in each number, also every glyph between the first and the last that changed, so 2001 → 1000 rolls the zeros too. `"number"`: every glyph of a number in which anything changed. `"all"`: every glyph, on every change. Or a function, asked for each glyph that stayed the same: `true` rolls it. See [Rolling](#rolling). |

**How a glyph rolls**

| Option | Default | |
|---|---|---|
| `effect` | `"default"` | How a glyph rolls: a preset's name or an effect of your own, with its distances, turns, blur, timing, spring and direction (`"digit"` rolls each digit the way its own digit went). See [Effects](#effects). |
| `continuous` | `false` | Digits count their way, like an odometer: 2 → 5 shows 3 and 4 on the way, and a digit that rolls though it stays the same turns once round. `true`, or `{ passes, each }`: the most digits a place shows on its way (9) and how long each is seen (55 ms). See [Rolling](#rolling). |
| `leaveInPlace` | `false` | When the text gets wider or narrower: `true` lets a glyph that leaves stay where it stood while its successor comes in where it will stand. By default both slide there together. |
| `interrupt` | `"leave"` | What a glyph still coming in does when the next change reaches its place. `"leave"`: it leaves from where it is, and the new one comes in from the far end. `"carry"`: it takes the new character where it is, softens again and keeps coming in, as SwiftUI's do, so a figure changing fast stays as present as SwiftUI's. |

**How glyphs move sideways**

| Option | Default | |
|---|---|---|
| `shift` | `"slide"` | What a glyph does when its place on the line shifts: `"slide"` glides there, `"jump"` is there at once, `"replace"` does not travel: it leaves where it stood and comes in anew where it belongs (101 → 1: the 1 on the right goes, a 1 comes in on the left). Or a function, glyph by glyph. See [Movement](#movement). |
| `slide` | `true` | How glyphs glide to their new places: `{ duration, easing, bounce }`. `false` lets them jump. |
| `width` | `true` | The figure's width follows, so what stands beside it glides along. `false` lets it jump, `{ duration, easing, bounce }` sets how. |
| `anchor` | `"auto"` | Which edge of the figure holds still while it gets wider or narrower: `"start"` (what stands after it glides along), `"end"` (what stands before it does), `"center"`, `"left"` or `"right"`. `"auto"` follows the `text-align` of its line, so a right-aligned figure keeps its right edge. |

**In what order**

| Option | Default | |
|---|---|---|
| `sequence` | `"together"` | The order of the parts of a change: the old glyphs going, the others shifting, the new ones coming. `"together"`, `"leave-first"`, `"shift-first"`, or `{ leave, shift, enter }` in ms. See [Movement](#movement). |
| `stagger` | `40` | The delay in ms from one changed place to the next. `false` for none, or `{ each, max, from }`: `max` (200) caps the whole stagger, `from` is where it starts: `"end"` (the last place, the default), `"start"`, `"left"`, `"right"`, `"center"`, `"edges"`, `"random"`, or a function that ranks the glyphs. See [Movement](#movement). |

**Fast changes and slow devices**

| Option | Default | |
|---|---|---|
| `rapid` | `true` | A place that changes again and again rolls shorter and only part of the way. `false` gives every change the whole roll. Or set it: `{ gap: 80, calmGap: 450, span: 4, duration: 220, leaveDuration: 110, amount: 0.5, maxLeaving: 2 }`. |
| `hurry` | `3` | How much faster glyphs already leaving go once another follows them. |
| `maxLeaving` | `4` | How many glyphs a place lets leave at once. |
| `interval` | `10` | The least time in ms between two changes shown. |
| `quality` | `"auto"` | How much of the roll is drawn: `"auto"`, `"high"`, `"medium"` or `"low"`. See [Slow devices](#slow-devices). |
| `animateOffscreen` | `false` | Roll while out of sight too. By default a figure that cannot be seen swaps at once. |

**People and events**

| Option | Default | |
|---|---|---|
| `respectReducedMotion` | `true` | Swaps the text at once for people who prefer reduced motion. |
| `reducedMotion` | | The effect those people get instead of a swap at once. `"fade"` is a plain crossfade: nothing travels. |
| `onChange` | | Called when a change is shown, with `{ text, previous, value, direction, animated }`. |
| `onRest` | | Called when everything has come to rest again. |

`setNumericTextDefaults(options)` sets options for every figure on the page. A figure's own options come on top.

## Rolling

By default only a glyph whose character changed rolls: 2001 → 1000 rolls the 2 and the 1, and the zeros between hold still. `roll` says what rolls along:

```js
createNumericText(el, { roll: 'span' })   // 2001 → 1000: the zeros roll too; a number's other places hold still
createNumericText(el, { roll: 'number' }) // a number in which anything changed rolls whole
createNumericText(el, { roll: 'all' })    // every glyph, on every change
createNumericText(el, {
  // or glyph by glyph, for those that stayed: { key, kind, char, index, place, count, text, previous }
  roll: glyph => glyph.kind === 'integer',
})
```

`continuous` lets the digits count their way, like an odometer. 2 → 5 shows 3 and 4 on the way; a digit that rolls though it stays the same turns once round, so with `roll: 'span'` 2001 → 1000 runs the zeros through 9 to 1 and back to 0:

```js
createNumericText(el, { roll: 'span', continuous: true })
createNumericText(el, { continuous: { passes: 4, each: 70 } }) // at most 4 digits on the way, 70 ms each
```

They count the way the value went. With an effect's `direction: 'digit'`, each digit goes the way its own digit went instead: in 2001 → 1090 the 0 that becomes 9 counts up through 1 to 8, though the value fell. Changes that come fast pass fewer digits, down to none, so a slider still keeps up.

## Movement

A change does three things: glyphs that went leave, glyphs that came enter, and the ones that stayed may have to move sideways, because the text around them got wider or narrower. Every part of that can be set.

**Which glyph becomes which.** `align` matches by place value (`"place"`, the default: ones stay ones), from the start, from the end, or by what the two texts share at their edges (`"edges"`, SwiftUI's way). `letters` says whether words morph or roll. Matched glyphs whose character is the same hold still; the others roll.

**How a glyph changes.** The `effect` says how it rolls. `leaveInPlace` lets a leaving glyph stay where it stood instead of moving with its place, `interrupt` what happens when the next change catches a glyph still coming in, and `roll` and `continuous` say which glyphs roll and whether digits count their way ([Rolling](#rolling)).

**How a glyph moves sideways.** `shift` says what a glyph does when its place shifts:

```js
createNumericText(el, { shift: 'slide' })   // glides there (the default; `slide` sets how)
createNumericText(el, { shift: 'jump' })    // is there at once
createNumericText(el, { shift: 'replace' }) // does not travel: leaves, and comes in anew where it belongs
createNumericText(el, {
  // or glyph by glyph: what a glyph is, where it stands, and how far it would travel (px)
  shift: glyph => (Math.abs(glyph.by) > 40 ? 'replace' : 'slide'),
})
```

The function gets `{ key, kind, char, was, index, place, count, by, text, previous }` and may return nothing for `"slide"`.

**Which edge holds still.** When the figure gets wider or narrower, one edge stays where it was and the rest eases along: `anchor: 'start'` keeps the start, and the text after the figure glides; `'end'` keeps the end, and the text before it glides; `'center'` keeps the middle. Left on `"auto"`, it follows the `text-align` of the figure's line. In a right-aligned column, 101 → 1 then leaves the 1 where it was, and only the text before the figure glides. In a flex row, set it: `text-align` does not say where a flex item stands.

**In what order.** `sequence` orders the three parts:

```js
createNumericText(el, { sequence: 'together' })    // all at once (the default)
createNumericText(el, { sequence: 'leave-first' }) // the old glyphs go, then the others shift and the new ones come
createNumericText(el, { sequence: 'shift-first' }) // the glyphs shift, then the old ones go and the new ones come
createNumericText(el, { sequence: { leave: 0, shift: 150, enter: 300 } }) // when each starts, in ms
```

A part that follows another starts once that one is well on its way, so it reads as first and the figure is never empty in between. Within each part, `stagger` orders the glyphs: from the last place (`"end"`, the default), the first, the left, the right, the middle out, the edges in, at random, or by a function that ranks them (lower goes first, equal ranks start together):

```js
createNumericText(el, {
  stagger: { each: 60, from: glyph => (glyph.kind === 'text' ? 1 : 0) }, // the digits, then the words
})
```

Changes that come fast close every gap, so a slider never queues up.

Some combinations:

| | |
|---|---|
| 2001 → 1000 with the zeros rolling too | `roll: 'span'` |
| An odometer: digits count their way | `roll: 'span', continuous: true` |
| 101 → 1 without the 1 travelling | `shift: 'replace'`, or a right-aligned figure |
| Nothing glides sideways, not even the text beside it | `shift: 'jump', width: false` |
| No glyph travels, up or sideways: they only fade | `effect: 'fade', shift: 'replace'` |
| Every glyph replaced on every change | `roll: 'all', shift: 'replace'` |
| Old out, then new in | `sequence: 'leave-first'` |
| Left to right, like reading | `stagger: { from: 'left' }` |

## Effects

An effect says where a glyph comes from and where the old one goes. Name a preset:

```js
createNumericText(el, { effect: 'flip' })
```

| Preset | |
|---|---|
| `default` | A short rise, a little smaller and soft at the far end |
| `swiftui` | The glyph of SwiftUI's own `numericText`: half its size and soft at the far end, and it swings a little past its place. See [Like SwiftUI](#like-swiftui) |
| `slide` | A plain roll, sharp all the way |
| `fade` | A crossfade, nothing moves |
| `blur` | The old digit dissolves into the new one |
| `flip` | Digits on a wheel |
| `swing` | Digits turn around their upright, like a door |
| `pop` | The new digit grows in with a bounce while the old one bursts |
| `slot` | A slot machine: a long way that settles with a bounce |
| `spin` | Digits tumble in and out |
| `none` | Swaps at once |

Or write your own. Everything you leave out comes from `preset`, or from `default` without one:

```js
createNumericText(el, {
  effect: {
    preset: 'flip',
    duration: 900,  // ms a glyph takes to come in
    bounce: 0.3,    // how much the spring overshoots, 0 to 0.9
    y: 0.8,         // how far it travels, in em
    blur: 0.1,      // how soft it gets, in em
  },
})
```

The far end of a roll is a look, counted from where the glyph rests:

| | |
|---|---|
| `x`, `y` | Sideways and down the page, in em of the figure's font size. Positive `y` is below the line. |
| `scale` | Its size; 1 is its own. |
| `rotate`, `rotateX`, `rotateY` | Turns in degrees: in the plane, around the line (a wheel), around the upright (a door). |
| `blur` | How soft, in em. |
| `opacity` | How visible; 0 is gone. |
| `css` | Any other CSS there, like `{ color: 'crimson' }`. It eases to or from what the glyph has at rest. |

A look is written for a value going up. When it goes down, the offsets and turns are mirrored. Written at the top of an effect, a look holds for the glyph that comes, and mirrored for the one that goes. `enter` and `leave` set the two apart:

```js
effect: {
  enter: { scale: 0.3 },             // the new digit grows in
  leave: { scale: 1.6, blur: 0.12 }, // the old one bursts
}
```

The rest of an effect:

| | |
|---|---|
| `duration`, `leaveDuration` | How long coming and going take, in ms. Given only `duration`, leaving keeps its share of it. `duration: 0` swaps at once. |
| `bounce` | The spring's overshoot, 0 to 0.9. |
| `easing`, `leaveEasing` | Any CSS easing, instead of the spring. |
| `delay` | A wait before the roll, in ms, on top of the stagger. |
| `direction` | `"auto"` follows the value. `"up"` and `"down"` always roll one way, `"reverse"` rolls against the value, `"digit"` rolls each digit the way its own digit went. |
| `origin` | The `transform-origin` of the glyphs. |
| `perspective` | How near the eye is for `rotateX` and `rotateY`, in em. 0 is flat. |
| `tracks` | Parts of the roll with a time of their own: `move` (x and y), `scale`, `blur`, `opacity`, each `{ duration, easing, bounce }`. `enterTracks` and `leaveTracks` set them for coming and going apart. |
| `up`, `down` | What differs when the value goes up, and when it goes down. |
| `each` | A function called for every glyph that changes. What it returns changes the effect for that glyph alone. |

A digit that swings into place while it fades in calmly:

```js
effect: {
  duration: 400,
  tracks: { move: { duration: 660, bounce: 0.45 } },
}
```

A ticker that flashes green on the way up and red on the way down:

```js
effect: {
  up: { enter: { css: { color: 'seagreen' } } },
  down: { enter: { css: { color: 'crimson' } } },
}
```

`each` gets the glyph: `{ type, key, kind, from, to, index, place, count, direction, pace, text, previous }`. `type` is `"swap"`, `"enter"` or `"leave"`, `kind` is `"integer"`, `"fraction"`, `"decimal"`, `"group"` or `"text"`, and `place` counts from the right. Digits roll while the words around them only fade:

```js
effect: {
  each: glyph => (glyph.kind === 'text' ? 'fade' : undefined),
}
```

`defineNumericTextPreset(name, effect)` adds a preset of your own, `numericTextPresets` lists them all, and `resolveNumericTextEffect(effect)` returns an effect with every number filled in.

The glyphs can be styled too. Every place is a span with the class `nt-slot` and one for what it holds: `nt-integer`, `nt-fraction`, `nt-decimal`, `nt-group` or `nt-text`. Smaller cents are one line of CSS:

```css
.price .nt-fraction { font-size: 0.6em; }
```

## Text

Numbers are found in any text and their digits roll by place value. The words around them morph:

```js
const pass = createNumericText(el)
pass.show('Day pass')
pass.show('Season pass') // " pass" glides over, "Season" comes in where "Day" goes
pass.show('Membership')  // little in common: the word is swapped whole
```

- Whole words that stay are matched first, then the letters of what changed. What a changed word starts and ends with stays (`"Tagesticket"` → `"Tageskarte"` keeps `Tages`), and the rest is matched letter by letter only where nearly all of it is alike. Where the two have less than two fifths in common, the word is swapped whole, so one word becoming another is not torn apart.
- Letters are kerned the way the font kerns them as plain text, measured in the figure itself with all its font settings. A word in a figure is as wide as the same word outside it.
- A letter with its accents and an emoji with everything it is made of are one glyph. Words in scripts whose letters join or run right to left (Arabic, Hebrew, Devanagari, Thai and others) are one glyph each, so they keep their shapes and their order.
- `letters: 'roll'` rolls every letter in its place instead, keyed like the digits.

## Like SwiftUI

The default roll is in the spirit of SwiftUI's `.contentTransition(.numericText())`. `numericTextSwiftUI` is the set of options that does what SwiftUI itself does, measured frame by frame from a recording of it:

```js
import { createNumericText, numericTextSwiftUI } from 'numeric-text'

createNumericText(el, numericTextSwiftUI)
createNumericText(el, { ...numericTextSwiftUI, locale: 'de' })
```

```vue
<NumericText :value="players" :options="numericTextSwiftUI" />
```

What it sets, and what was measured:

| | |
|---|---|
| `align: 'edges'` | What the old and the new text share at their start and at their end stays. Everything between is rolled anew, glyph for glyph from the left, even a character that happens to be the same: in `68.898 → 30.369` the point rolls too, and in `29.824 → 3.387` so does the 8. In `3 → 40` the 3 gives way to the 4. |
| `leaveInPlace: true` | A glyph that leaves stays where it stood and its successor comes in where it will stand. A glyph that stays holds still; only where the text gets wider or narrower does it glide to its new place (`slide: { duration: 560 }`): in `51 → 81.821` the 1 at the end glides to the right, sharp all the way. |
| `interrupt: 'carry'` | When values come fast, a glyph still coming in takes the next character where it is and keeps coming, blurred again, so every place stays visible and soft, as in SwiftUI. Measured against SwiftUI in the iOS simulator with six-digit values 35 to 820 ms apart: the same amount of ink on screen (49 % of a figure at rest at 55 ms apart, 50 % here), the same share of it around the middle of the line. |
| `stagger` | The changed glyphs start one after another from the left, 120 ms apart and at most 158 ms in all. |
| `effect: 'swiftui'` | A glyph travels 0.44 em, shrinks to about half and blurs by 0.12 em. The way runs on a spring that swings about 10 % of a digit's height past its end and is back at rest after 470 ms; size and fade follow without bounce. |
| `rapid: false`, `hurry: 1` | Every change gets the whole roll. |
| `width: false` | The width jumps: new glyphs are where they belong from their first frame. Set `width: true` again if text beside the figure should glide along. |

Compared frame by frame with the recording, on digits 105 px tall: six glyphs start 31 ms apart in both, two glyphs 128 ms apart where SwiftUI's are 127 ms; a new digit overshoots by 11.1 px where SwiftUI's does by 10.4 px; and a leaving digit stayed within 1.2 px of SwiftUI's all the way.

## Slow devices

A change that only swaps digits reads nothing from the page: where a glyph is in its roll comes from the animation's own clock, and the widths of the places are remembered. So the page lays out once a frame, as it would anyway. A figure out of sight swaps without rolling, and number formatters are made once.

What costs most on a weak device is drawing the roll, above all the blur. `quality` says how much of it is drawn:

| | |
|---|---|
| `high` | All of it. |
| `medium` | Without the blur, and with fewer glyphs in the air at once. |
| `low` | A short rise and fade only: no blur, shrinking or turning, no stagger, the width jumps, changes land at most every 30 ms, and a place that changes rapidly swaps without rolling. |
| `auto` | The default. Frames are timed while figures roll. When more than a third of them are late, the roll gets one step lighter; after a long smooth stretch it tries the heavier step again, and waits twice as long each time that proves too much. It starts lighter on a device that reports little memory or few cores. |

`auto` is one decision for the whole page:

```js
import { numericTextQuality, onNumericTextQuality, setNumericTextQuality } from 'numeric-text'

numericTextQuality()                   // "high", "medium" or "low": where auto is right now
const stop = onNumericTextQuality(q => console.log(q))
setNumericTextQuality('low')           // holds it there, for every figure on auto
setNumericTextQuality('auto')          // lets it follow the device again
```

## Vue and Nuxt

```vue
<script setup>
import { ref } from 'vue'
import { NumericText } from 'numeric-text/vue'

const players = ref(1259)
</script>

<template>
  <NumericText :value="players" />
  <NumericText :text="`${players} players`" effect="flip" />
  <NumericText :value="12.5" locale="de" :format="{ style: 'currency', currency: 'EUR' }" />
</template>
```

Props: `text`, `value`, `locale`, `decimal`, `format`, `tabular`, `animate`, `ignoreReducedMotion`, `effect`, `quality`, `stagger`, `options` (every other option of the engine, as an object), `tag` (default `span`). With `text`, `value` only gives the direction. Without it, `value` is written by `Intl.NumberFormat`.

Events: `change` (the same object `onChange` gets) and `rest`.

The component renders plain text on the server. Pass `locale` there, so server and browser write the number the same way.

## Notes

- The element becomes `display: inline-block` with `white-space: pre`. Style the font, size and colour as usual.
- The effect looks best with tabular figures. If the font has none, digits of different widths still roll, and their neighbours slide.
- A roll leaves the line for a moment, by about 0.6em with the default effect and by more with `slot`. A parent with `overflow: hidden` needs that much room, or it clips the roll.
- Every glyph keeps 0.4em of room above and below its ink and 0.2em to the sides, as padding given back by a negative margin, so it takes no more space than before. Safari cuts a blur at the edge of the element it is on, and without that room the tops of the digits of a tightly set figure (`line-height: 0.9`) would be cut flat while they blur. An `origin` of your own is still measured on the glyph itself.
- The glyphs sit inside an `aria-hidden` line; the plain text sits beside it for assistive technology.
- Browsers: anything with the Web Animations API. Where CSS `linear()` easing is missing, a cubic-bezier curve stands in for the spring.
- Digits are the ASCII digits 0–9.

## Development

```sh
npm test       # builds, then runs the tests
npm run demo   # builds the demo page into site/
```

## Licence

MIT
