// SwiftUI's numericText content transition, for the web.
//
// Text is split into glyphs, each keyed by its place: digits by place value around the decimal
// mark (so 1,259 → 1,592 rolls three digits in place instead of shuffling them), the text
// between numbers by where it sits next to them. When the text changes, only glyphs whose key
// now holds another character move: the old one leaves upwards with a blur while the new one
// rises from below (the other way when the value goes down). Glyphs that appear rise in, glyphs
// that go leave where they stood, and the rest slide to their new places (FLIP). Like Apple's,
// the places start one after another from the right: 11 → 22 rolls the ones, then the tens. The
// figure's own width follows on the same spring, so whatever stands beside it glides along
// instead of jumping when the number gets longer or shorter.
//
// Built for sliders: changes are applied at most once a frame, and every figure on the page
// measures and writes in shared passes. A digit still rolling in leaves from wherever it is, and
// glyphs already on their way out hurry when the next one follows, so fast drags never pile up
// (and nothing pops away). The roll also keeps pace with the changes: a place that changes again
// soon after its last roll rolls shorter and travels less, and the new glyph starts partly there.
// Like SwiftUI's, the blur stays with the movement, so a place changing every frame (a slider
// dragged fast) reads as a soft motion blur instead of vanishing, and turns sharp the moment it
// rests; the places that hold still stay crisp, and a change after a pause gets the whole roll
// again. The slides and the width are additive: each change adds only its own shift on top of the
// ones still running, so a slider moving on never restarts a rearrangement that is under way.
// (The width moves as a margin, which may be negative while the figure grows; a width may not.)
//
// Built for slow devices too. A change that only swaps characters reads next to nothing from the
// page before it writes: where a glyph is in its roll is worked out from the animation's own clock,
// the animations are kept track of here instead of asked for, and the widths of the places are
// remembered until the figure's size says they changed. Once the digits have shown to be of one
// width, a digit ticking over only asks where its place stands (so its glyph can roll on whole
// pixels and end without a hop), before anything is written: it costs the page one layout, the one
// it needed anyway, at the time the page would have done it. A figure out of sight swaps without rolling. And the roll
// itself comes in three weights (`quality`): all of it, without the blur, or only a short rise
// and fade with rapid changes swapped in place. Left on `auto`, the frames are timed while
// figures roll, and the weight follows what the device keeps up with.
//
// How a glyph rolls is an effect: a preset ("flip", "pop", "slot", …), or your own distances,
// turns, blur, timing and spring, for coming and going separately, per direction, or worked out
// glyph by glyph. The way, the size, the blur and the fade can each keep a time of their own.
//
// `numericTextSwiftUI` is the set of options that makes a figure change the way SwiftUI's own
// does, measured frame by frame from a recording of it: what two texts share at their start and
// at their end stays and everything between is rolled anew, an old glyph leaves where it stood
// while its successor comes in where it will stand, the way swings a little past its end, and
// the glyphs start one after another from the left.

/** How long a glyph takes to come in and to slide; leaving is quicker. */
const ENTER_MS = 600
const LEAVE_MS = 420
/** The delay from one changed place to the next, and the most a change staggers. */
const STAGGER = { each: 40, max: 200, from: 'end' as NumericTextStaggerFrom }
/**
 * The quickest roll, for a place that changes again and again: shorter and only part of the way
 * (`amount`), so the new glyph comes in partly there already and the place blurs in motion rather
 * than going blank. `gap` and `calmGap` are the gaps between changes that roll rapidly and that
 * get the whole roll; while the whole figure changes `span` times faster than a calm pace, every
 * place rolls quickly. A rapidly changing place lets `maxLeaving` glyphs leave at once.
 */
const RAPID = { gap: 80, calmGap: 450, span: 4, duration: 220, leaveDuration: 110, amount: 0.5, maxLeaving: 2 }
/** How much faster glyphs already leaving go once another follows them; how many are kept at most. */
const HURRY = 3
const MAX_LEAVING = 4
const MAX_GONE = 12
/** The least time between two changes shown: every frame up to 100 Hz, every other one beyond. */
const INTERVAL = 10
/** At the lightest weight: every other frame at 60 Hz, and a place this rapid swaps without rolling. */
const LOW_INTERVAL = 30
const QUICK_PACE = 0.5
/** The share of a glyph's time coming in by which its blur has cleared, so it ends its roll without a filter. */
const CLEAR = 0.7
/** How much of the effect's distance, turn and blur a digit flicking by on its way keeps (`continuous`). */
const PASS = 0.6
/**
 * With a `sequence`, the share of a part's time after which the next part starts: its spring is
 * three quarters of the way there, so the one reads as first and the figure is never empty.
 */
const AFTER = 0.35
/** With `interrupt: 'carry'`, a glyph counts as still coming in while it is fainter than this. */
const CARRY_BELOW = 0.9
/** The curve where CSS `linear()` is missing. */
const EASE_OUT = 'cubic-bezier(.2,.7,.2,1)'

/** Digits with the marks that group them: . , ' ’ and the no-break, narrow no-break and thin spaces. */
const NUMBER = /\d+(?:[.,'’\u00A0\u202F\u2009]\d+)*/g

const SLOT_STYLE = 'position:relative;display:inline-block'
/**
 * Room around a glyph's ink, in em: above and below, and to the sides. WebKit cuts what a filter
 * draws to the element's box, and a digit's ink reaches past its box wherever the line is tighter
 * than the font (a big figure set at `line-height: 0.9`): there the blur would flatten the tops of
 * the digits until it is over. The room is padding, given back by a negative margin, so the glyph
 * takes the place it always took; it catches no pointer either, so it covers nothing near it.
 */
const INK_Y = 0.4
const INK_X = 0.2
const INK = `padding:${INK_Y}em ${INK_X}em;margin:-${INK_Y}em -${INK_X}em`
const GLYPH_STYLE = `display:inline-block;${INK};pointer-events:none`
/**
 * A digit on its way out sits over the middle of its place while the new one comes in. As a flex
 * line it stays centred where the place is narrower than it (a digit giving way to a comma);
 * centred text would stick out to one side there.
 */
const LEAVING_STYLE = `display:flex;justify-content:center;position:absolute;top:0;left:0;right:0;${INK};pointer-events:none`
/** A place that went: out of the flow, fading where it stood. */
const GONE_STYLE = 'position:absolute;pointer-events:none'
/** The plain text for screen readers, out of sight. */
const LABEL_STYLE = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;user-select:none;-webkit-user-select:none'

// --- What can be set ---

/** How much of the roll is drawn: all of it, without the blur, or a short rise and fade only. */
export type NumericTextQuality = 'high' | 'medium' | 'low'

/** What a glyph is: a digit before or after the decimal mark, that mark, a grouping mark, or other text. */
export type NumericTextGlyphKind = 'integer' | 'fraction' | 'decimal' | 'group' | 'text'

export interface NumericTextGlyph { key: string, char: string, kind: NumericTextGlyphKind }
export interface ParsedNumericText { glyphs: NumericTextGlyph[], numbers: number[] }

/**
 * A glyph at the far end of its roll, counted from where it rests. Written for a value going up;
 * when it goes down, the offsets and turns are mirrored.
 */
export interface NumericTextLook {
  /** Sideways, in em (of the figure's own font size). */
  x?: number
  /** Down the page, in em: positive is below the line. */
  y?: number
  /** Its size: 1 is its own. */
  scale?: number
  /** A turn in the plane, in degrees. */
  rotate?: number
  /** A turn around the line, in degrees: a digit on a wheel. */
  rotateX?: number
  /** A turn around the upright, in degrees: a door. */
  rotateY?: number
  /** How soft, in em. */
  blur?: number
  /** How visible: 0 is gone. */
  opacity?: number
  /** Any other CSS there (`{ color: 'crimson' }`); it eases to or from what the glyph has at rest. */
  css?: Record<string, string | number>
}

/** One glyph of a change, as the `each` of an effect sees it. */
export interface NumericTextGlyphChange {
  /** Its place holds another character now, it is new, it goes, or it comes in anew where its place shifted to (`shift: 'replace'`). */
  type: 'swap' | 'enter' | 'leave' | 'replace'
  /** Its place: "n0.i2" is the hundreds of the last number. */
  key: string
  kind: NumericTextGlyphKind
  /** The character that leaves ("" for a new glyph) and the one that comes ("" for one that goes). */
  from: string
  to: string
  /** Where it is, counted from the left and from the right, and how many glyphs there are. */
  index: number
  place: number
  count: number
  /** 1 when the value went up, -1 when it went down. */
  direction: 1 | -1
  /** How this place rolls: 0 rapid (it keeps changing), 1 calm (the whole roll). */
  pace: number
  /** The text shown now and the one before. */
  text: string
  previous: string
}

/** The effects that come with the package; `defineNumericTextPreset` adds more. */
export type NumericTextPreset = 'default' | 'swiftui' | 'slide' | 'fade' | 'blur' | 'flip' | 'swing' | 'pop' | 'slot' | 'spin' | 'none' | (string & {})

export interface NumericTextTiming {
  duration?: number
  easing?: string
  bounce?: number
}

/**
 * Parts of a roll that keep a time of their own instead of the effect's: the way (`x` and `y`),
 * the size, the blur and the fade. So a glyph can swing into place while it fades in calmly.
 */
export interface NumericTextTracks {
  move?: NumericTextTiming
  scale?: NumericTextTiming
  blur?: NumericTextTiming
  opacity?: NumericTextTiming
}

export interface NumericTextEffectOptions extends NumericTextLook {
  /** The effect to start from; whatever else is given here changes it. Default: "default". */
  preset?: NumericTextPreset
  /** Where a new glyph comes from, when that is not the mirror of where the old one goes. */
  enter?: NumericTextLook
  /** Where the old glyph goes. */
  leave?: NumericTextLook
  /** How long a glyph takes to come in, in ms. 0 swaps at once. */
  duration?: number
  /** How long it takes to leave. Given only `duration`, it keeps its share of it. */
  leaveDuration?: number
  /** Any CSS easing, instead of the spring. */
  easing?: string
  /** The easing for leaving. Default: `easing`, or the spring without bounce. */
  leaveEasing?: string
  /** How much the spring overshoots: 0 (not at all) to 0.9. */
  bounce?: number
  /** A wait before the roll, in ms, on top of the stagger. */
  delay?: number
  /** The `transform-origin` of the glyphs, for effects that turn or scale. */
  origin?: string
  /** How near the eye is for `rotateX` and `rotateY`, in em; 0 is flat. */
  perspective?: number
  /**
   * Which way glyphs roll: by the value ("auto"), always the way of a rising or a falling one,
   * against it, or "digit": each digit the way its own digit went (2001 → 1090: the 0 that
   * becomes 9 rolls up, though the value went down).
   */
  direction?: 'auto' | 'up' | 'down' | 'reverse' | 'digit'
  /** Parts of the roll with a time of their own, for coming and going alike. */
  tracks?: NumericTextTracks
  /** The same for the glyph that comes, and for the one that goes. */
  enterTracks?: NumericTextTracks
  leaveTracks?: NumericTextTracks
  /** What differs when the value goes up, and when it goes down. */
  up?: NumericTextEffectOptions
  down?: NumericTextEffectOptions
  /** Called for every glyph that changes; what it returns changes the effect for that glyph alone. */
  each?: (glyph: NumericTextGlyphChange) => NumericTextEffect | null | undefined | void
}

/** How a glyph rolls: a preset's name, or your own. */
export type NumericTextEffect = NumericTextPreset | NumericTextEffectOptions

/** An effect with nothing left open, as `resolveNumericTextEffect` gives it. */
export interface NumericTextResolvedEffect {
  enter: Required<Omit<NumericTextLook, 'css'>> & Pick<NumericTextLook, 'css'>
  leave: Required<Omit<NumericTextLook, 'css'>> & Pick<NumericTextLook, 'css'>
  duration: number
  leaveDuration: number
  easing: string
  leaveEasing: string
  bounce: number
  delay: number
  origin: string
  perspective: number
  direction: 'auto' | 'up' | 'down' | 'reverse' | 'digit'
  /** The parts with a time of their own, each with its duration and its easing as CSS. */
  enterTracks: Partial<Record<keyof NumericTextTracks, { duration: number, easing: string }>>
  leaveTracks: Partial<Record<keyof NumericTextTracks, { duration: number, easing: string }>>
}

/** Where a change starts rolling: at the last place, the first, the middle, both ends, or anywhere. */
export type NumericTextStaggerFrom = 'end' | 'start' | 'left' | 'right' | 'center' | 'edges' | 'random' | ((glyph: NumericTextGlyphChange) => number)

/**
 * What a glyph does when its place on the line shifts (the text before it got wider or narrower,
 * or it was matched to another position): glide there, be there at once, or not travel at all:
 * leave where it stood and come in anew where it belongs now.
 */
export type NumericTextShift = 'slide' | 'jump' | 'replace'

/** A glyph whose place shifts, as a `shift` function sees it. */
export interface NumericTextShiftedGlyph {
  key: string
  kind: NumericTextGlyphKind
  /** Its character now, and the one it had ("" for none). */
  char: string
  was: string
  /** Where it is, counted from the left and from the right, and how many glyphs there are. */
  index: number
  place: number
  count: number
  /** How far it would travel, in px: negative to the left. */
  by: number
  /** The text shown now and the one before. */
  text: string
  previous: string
}

/** A glyph whose character stayed the same, as a `roll` function sees it. */
export interface NumericTextPlace {
  key: string
  kind: NumericTextGlyphKind
  char: string
  /** Where it is, counted from the left and from the right, and how many glyphs there are. */
  index: number
  place: number
  count: number
  /** The text shown now and the one before. */
  text: string
  previous: string
}

/** When the parts of a change start, in ms after it: the glyphs that go, the shifts, and the glyphs that come. */
export interface NumericTextSequence {
  leave?: number
  shift?: number
  enter?: number
}

export interface NumericTextRapidOptions {
  /** Changes this close together (ms) roll at the quickest, and from this far apart get the whole roll. */
  gap?: number
  calmGap?: number
  /** The whole figure changing this many times faster than `calmGap` quickens every place. */
  span?: number
  /** The quickest roll: how long coming and leaving take. */
  duration?: number
  leaveDuration?: number
  /** How much of the effect's distance, turn and blur the quickest roll keeps: 0 to 1. */
  amount?: number
  /** How many glyphs a rapidly changing place lets leave at once. */
  maxLeaving?: number
}

export interface NumericTextChange {
  text: string
  previous: string
  value?: number
  direction: 1 | -1
  /** `false` when the text was swapped at once. */
  animated: boolean
}

export interface NumericTextOptions {
  /**
   * The locale the text is written in (BCP 47, "de", "en-GB"): it tells the decimal mark from
   * the grouping marks, and formats numbers given to `show`. Default: the nearest `lang`
   * attribute around the element.
   */
  locale?: string
  /** The decimal mark, when it should not come from the locale. */
  decimal?: string
  /** How numbers given to `show` are written (`Intl.NumberFormat` options). */
  format?: Intl.NumberFormatOptions
  /** Sets `font-variant-numeric: tabular-nums` on the element, so digits roll in place. Default true. */
  tabular?: boolean
  /** Swaps the text at once for people who prefer reduced motion. Default true. */
  respectReducedMotion?: boolean
  /** What people who prefer reduced motion get instead of a swap at once: "fade" is a plain crossfade. */
  reducedMotion?: NumericTextEffect
  /** How a glyph rolls. Default: "default", SwiftUI's. */
  effect?: NumericTextEffect
  /**
   * How much of the roll is drawn. "high": all of it. "medium": without the blur. "low": no blur,
   * shrinking or turning, no stagger, the width jumps, and a place that changes rapidly swaps
   * without rolling. "auto" (the default) times the frames while figures roll and follows what
   * the device keeps up with.
   */
  quality?: NumericTextQuality | 'auto'
  /** The delay from one changed place to the next (ms), `false` for none, or all of it. */
  stagger?: number | boolean | { each?: number, max?: number, from?: NumericTextStaggerFrom }
  /** How a place rolls that changes again and again; `false` gives every change the whole roll. */
  rapid?: boolean | NumericTextRapidOptions
  /**
   * What a glyph still coming in does when the next change reaches its place. "leave" (the
   * default): it leaves from where it is, like any other, and the new one comes in from the far
   * end. "carry": it takes the new character where it is, softens again and keeps coming in, as
   * SwiftUI's do; when values come fast, the figure stays as present as SwiftUI's instead of fading.
   */
  interrupt?: 'leave' | 'carry'
  /**
   * Which glyphs roll. "changed" (the default): those whose character changed. "span": in each
   * number, also every glyph between the first and the last that changed (2001 → 1000: the zeros
   * roll too). "number": every glyph of a number in which anything changed. "all": every glyph,
   * on every change. Or a function, asked for each glyph that stayed the same: true rolls it.
   */
  roll?: 'changed' | 'span' | 'number' | 'all' | ((glyph: NumericTextPlace) => boolean | undefined | void)
  /**
   * Digits count their way, like an odometer: 2 → 5 shows 3 and 4 on the way, and a digit that
   * rolls though it stays the same turns once round. `true`, or `{ passes, each }`: how many digits
   * a place shows on its way at most (9) and how long each is seen (55 ms). Changes that come
   * fast pass fewer.
   */
  continuous?: boolean | { passes?: number, each?: number }
  /**
   * Which glyph of the new text takes the place of which of the old. "place" (the default) goes
   * by place value: ones stay ones. "start" counts from the first character, "end" from the last;
   * with all three a glyph that is the same in its place holds still. "edges" keeps only what the
   * two texts share at their start and at their end and rolls everything between anew, glyph for
   * glyph from the left, even a character that happens to be the same: SwiftUI's way.
   */
  align?: 'place' | 'start' | 'end' | 'edges'
  /**
   * How the words around the numbers change, with `align: 'place'`. "morph" (the default): letters
   * the old and the new text share glide to their new place and the others come and go; a word
   * that has little in common with the one before is swapped whole. "roll": every letter rolls in
   * its place, like a digit.
   */
  letters?: 'morph' | 'roll'
  /**
   * When the text gets wider or narrower: `true` lets a glyph that leaves stay where it stood
   * while its successor comes in where it will stand. By default both slide there together.
   */
  leaveInPlace?: boolean
  /** How the other glyphs glide to their new places; `false` lets them jump. */
  slide?: boolean | NumericTextTiming
  /**
   * What a glyph does when its place on the line shifts. "slide" (the default): it glides there.
   * "jump": it is there at once. "replace": it does not travel; it leaves where it stood and comes
   * in anew where it belongs now (101 → 1: the 1 on the right goes, a 1 comes in on the left). Or a
   * function that decides glyph by glyph.
   */
  shift?: NumericTextShift | ((glyph: NumericTextShiftedGlyph) => NumericTextShift | undefined | void)
  /** How the figure's width follows, so what stands beside it glides along; `false` lets it jump. */
  width?: boolean | NumericTextTiming
  /**
   * Which edge of the figure holds still while it gets wider or narrower: "start" (what stands
   * after it glides along), "end" (what stands before it does), "center", or "left" and "right".
   * "auto" (the default) follows the `text-align` of the line the figure stands in.
   */
  anchor?: 'auto' | 'start' | 'end' | 'center' | 'left' | 'right'
  /**
   * The order of the parts of a change. "together" (the default): the old glyphs go, the others
   * shift and the new ones come all at once. "leave-first": the old glyphs go first, and the rest
   * shifts and the new ones come once they are well on their way. "shift-first": the glyphs shift
   * first, and the old ones go and the new ones come once they are well on their way. Or when each
   * part starts, in ms after the change. Changes that come fast close the gaps.
   */
  sequence?: 'together' | 'leave-first' | 'shift-first' | NumericTextSequence
  /** How much faster glyphs already leaving go once another follows them. Default 3. */
  hurry?: number
  /** How many glyphs a place lets leave at once. Default 4. */
  maxLeaving?: number
  /** The least time between two changes shown, in ms. Default 10. */
  interval?: number
  /** Roll while out of sight too. Default false: a figure that cannot be seen swaps at once. */
  animateOffscreen?: boolean
  /** Called when a change is shown. */
  onChange?: (change: NumericTextChange) => void
  /** Called when everything has come to rest again. */
  onRest?: () => void
}

export interface NumericTextShowOptions {
  /** The value shown, when the digits alone don't say which way it went (a countdown, negative dB). */
  value?: number
  /** `false` swaps the text at once. */
  animate?: boolean
}

export interface NumericText {
  /** Shows a text, or a number written by `Intl.NumberFormat`. Only what changed moves. */
  show(content: string | number, options?: NumericTextShowOptions): void
  /** Changes options; they apply from the next `show`. */
  configure(options: NumericTextOptions): void
  /** The text shown, or about to be. */
  readonly text: string
  /** The weight this figure rolls at right now. */
  readonly quality: NumericTextQuality
  /** Whether anything of it is still moving. */
  readonly animating: boolean
  /** Stops pending work. The element keeps the last text. */
  destroy(): void
}

// --- Looks: where a glyph is, in numbers ---

interface Look { x: number, y: number, scale: number, rotate: number, rotateX: number, rotateY: number, blur: number, opacity: number, css?: Record<string, string | number> }
/** How one roll moves: 0 rapid (a quick, sharp flick), 1 calm (the whole soft roll). */
type Pace = number

const REST: Look = { x: 0, y: 0, scale: 1, rotate: 0, rotateX: 0, rotateY: 0, blur: 0, opacity: 1 }
const LOOK_KEYS = ['x', 'y', 'scale', 'rotate', 'rotateX', 'rotateY', 'blur', 'opacity'] as const
/** What turns around when the value goes the other way. */
const MIRRORED: Partial<Record<keyof Look, true>> = { x: true, y: true, rotate: true, rotateX: true, rotateY: true }

const mix = (rapid: number, calm: number, pace: Pace) => rapid + (calm - rapid) * pace
const round = (n: number) => Math.round(n * 1e4) / 1e4
const isDigit = (char: string) => char >= '0' && char <= '9'


// --- Whole pixels ---
//
// While a glyph moves, the browser draws it once and moves that picture; when it has come to rest,
// its text is drawn anew where the page's own pixels are. Wherever the two differ, the glyph hops
// as its roll ends: by up to a pixel, and by how much depends on where the figure stands and on
// the zoom. Two things keep them the same. The way a glyph travels is a whole number of the
// screen's pixels (`em`, `whole`), so the picture ends where it was drawn. And the box of a glyph
// that rolls stands on whole pixels (`fit`): Chrome moves a box that shrinks or turns to whole
// pixels for as long as it does, and lets go of it at the end.

/** The room before a glyph's ink, left and top, once `fit` has moved it. */
const ROOM_X = '--nt-room-x'
const ROOM_Y = '--nt-room-y'

let snaps: boolean | undefined
/** One pixel of the screen in CSS px; 0 where CSS cannot round to it. */
function pixel(): number {
  snaps ??= typeof CSS !== 'undefined' && CSS.supports('padding', 'calc(round(1em - 1px, 1px) + 1px)') && CSS.supports('translate', 'round(1em, 1px)')
  const ratio = snaps && typeof devicePixelRatio === 'number' ? devicePixelRatio : 0
  return ratio > 0 ? 1 / ratio : 0
}

/** A distance in em as CSS, on whole pixels of the screen. */
function em(n: number): string {
  if (!n) return '0px'
  const step = pixel()
  return step ? `round(${round(n)}em, ${step}px)` : `${round(n)}em`
}

/** A distance in em as CSS, as it is. */
const length = (n: number) => n ? `${round(n)}em` : '0px'

/** A distance in px, on whole pixels of the screen; as it is where CSS cannot round to them. */
function whole(px: number): number {
  const step = pixel()
  return step ? Math.round(px / step) * step : px
}

/**
 * Puts the box of a glyph on whole pixels of the screen, for a place that stands at `left` and
 * `top` (CSS px, as the page lays it out). Only the room around its ink moves (`INK`): what one
 * side gains the other gives, and the margins give it all back, so the text stays where it was to
 * the last fraction of a pixel.
 */
function fit(el: HTMLElement, left: number, top: number) {
  const step = pixel()
  if (!step || !Number.isFinite(left) || !Number.isFinite(top)) return
  const past = (at: number) => round(((at % step) + step) % step)
  const room = (ink: number, at: number) => `(round(${ink}em - ${at}px, ${step}px) + ${at}px)`
  const l = room(INK_X, past(left))
  const t = room(INK_Y, past(top))
  const r = `(${2 * INK_X}em - ${l})`
  const b = `(${2 * INK_Y}em - ${t})`
  el.style.padding = `calc(${t}) calc(${r}) calc(${b}) calc(${l})`
  el.style.margin = `calc(-1 * ${t}) calc(-1 * ${r}) calc(-1 * ${b}) calc(-1 * ${l})`
  // A `transform-origin` counts from the room before the ink as it is now (`inkOrigin`).
  el.style.setProperty(ROOM_X, `calc(${l})`)
  el.style.setProperty(ROOM_Y, `calc(${t})`)
}

/**
 * The far end of a roll: the look on `side` (1 below the line, -1 above), `amount` of the way
 * out, with what `level` leaves out. A glyph that leaves fades all the way (`whole`), however
 * short its roll.
 */
function far(look: Look, side: number, amount: number, level: number, whole: boolean): Look {
  const rich = level > 0
  return {
    x: look.x * side * amount,
    y: look.y * side * amount,
    scale: rich ? 1 + (look.scale - 1) * amount : 1,
    rotate: rich ? look.rotate * side * amount : 0,
    rotateX: rich ? look.rotateX * side * amount : 0,
    rotateY: rich ? look.rotateY * side * amount : 0,
    blur: level > 1 ? look.blur * amount : 0,
    opacity: whole ? look.opacity : 1 + (look.opacity - 1) * amount,
    css: rich ? look.css : undefined,
  }
}

type Part = keyof NumericTextTracks
interface Timing { duration: number, easing: string }
type Tracks = Partial<Record<Part, Timing>>
const NO_TRACKS: Tracks = {}

/**
 * Two looks as keyframes. Both name the same transforms in the same order, so the browser moves
 * each on its own, and a look that has neither blur nor turn asks for no filter and no depth.
 * What runs on a track of its own (`apart`) is left out; null when nothing is left. The way is on
 * whole pixels, or as it is (`exact`).
 */
function frames(a: Look, b: Look, perspective: number, apart: Tracks = NO_TRACKS, exact = false): Keyframe[] | null {
  const way = exact ? length : em
  const move = !apart.move && (a.x || a.y || b.x || b.y)
  const turnX = a.rotateX || b.rotateX
  const turnY = a.rotateY || b.rotateY
  const turn = a.rotate || b.rotate
  const size = !apart.scale && (a.scale !== 1 || b.scale !== 1)
  const soft = !apart.blur && (a.blur > 0 || b.blur > 0)
  if (apart.opacity && !move && !turnX && !turnY && !turn && !size && !soft && !a.css && !b.css) return null
  const shot = (look: Look): Keyframe => {
    let transform = perspective && (turnX || turnY) ? `perspective(${round(perspective)}em) ` : ''
    if (move) transform += `translate(${way(look.x)},${way(look.y)}) `
    if (turnX) transform += `rotateX(${round(look.rotateX)}deg) `
    if (turnY) transform += `rotateY(${round(look.rotateY)}deg) `
    if (turn) transform += `rotate(${round(look.rotate)}deg) `
    if (size) transform += `scale(${round(look.scale)})`
    const key: Keyframe = { ...look.css }
    if (!apart.opacity) key.opacity = Math.min(1, Math.max(0, look.opacity))
    if (transform) key.transform = transform.trimEnd()
    if (soft) key.filter = `blur(${round(Math.max(0, look.blur))}em)`
    return key
  }
  return [shot(a), shot(b)]
}

// --- Springs ---

const curves = new Map<string, string>()

/**
 * A spring as a CSS `linear()` curve: without bounce it is SwiftUI's `.smooth`, with it the
 * figure overshoots and swings back. It is stiff enough to have come to rest when the time is up.
 * `until` (0 to 1) takes only that first part of it, stretched to the whole: the same spring,
 * done that much sooner.
 */
function springCurve(bounce: number, until = 1): string {
  const b = Math.min(0.9, Math.max(0, bounce || 0))
  const key = `${b} ${until}`
  let curve = curves.get(key)
  if (curve) return curve
  if (typeof CSS === 'undefined' || !CSS.supports('transition-timing-function', 'linear(0, 1)')) {
    curve = b ? `cubic-bezier(.3,${round(1.2 + b)},.4,1)` : EASE_OUT
  }
  else {
    const damping = 1 - b
    const k = 2 * Math.PI * Math.max(1.2, 1 / (1.185 * damping))
    const swing = k * Math.sqrt(1 - damping * damping)
    const steps = 30 + Math.ceil(b * 60)
    const at = (t: number) => b
      ? 1 - Math.exp(-damping * k * t) * (Math.cos(swing * t) + (damping * k / swing) * Math.sin(swing * t))
      : 1 - (1 + k * t) * Math.exp(-k * t)
    const end = at(until)
    const points: number[] = []
    for (let i = 0; i <= steps; i++) points.push(i === steps ? 1 : round(at(i / steps * until) / end))
    curve = `linear(${points.join(', ')})`
  }
  if (curves.size > 40) curves.clear()
  curves.set(key, curve)
  return curve
}

// --- Effects ---

interface Effect {
  enter: Look
  leave: Look
  duration: number
  leaveDuration: number
  easing?: string
  leaveEasing?: string
  bounce: number
  delay: number
  origin: string
  perspective: number
  direction: 'auto' | 'up' | 'down' | 'reverse' | 'digit'
  each?: NumericTextEffectOptions['each']
  /** The parts with a time of their own, as given. */
  enterTracks: NumericTextTracks
  leaveTracks: NumericTextTracks
  /** The easings as CSS and the tracks with their times, once nothing is left open. */
  curve: string
  leaveCurve: string
  coming: Tracks
  going: Tracks
  /** `origin` as it is set on a glyph, whose box holds room around its ink. */
  inkOrigin: string
  /** The tracks a glyph comes in on, with its blur on a track of its own that is over sooner (`CLEAR`). */
  clearing: Tracks
  /** Those, with its size there sooner too: for a glyph that comes in larger and does nothing else (`settling`). */
  shrinking: Tracks
}

/** A plain crossfade: what every preset starts from. */
const PLAIN: Effect = {
  enter: { ...REST, opacity: 0 },
  leave: { ...REST, opacity: 0 },
  duration: ENTER_MS,
  leaveDuration: LEAVE_MS,
  bounce: 0,
  delay: 0,
  origin: '',
  perspective: 0,
  direction: 'auto',
  enterTracks: {},
  leaveTracks: {},
  curve: '',
  leaveCurve: '',
  coming: NO_TRACKS,
  going: NO_TRACKS,
  inkOrigin: '',
  clearing: NO_TRACKS,
  shrinking: NO_TRACKS,
}

const presets: Record<string, NumericTextEffectOptions> = {
  /** A short rise, a little smaller and soft at the far end. */
  default: { y: 0.6, scale: 0.8, blur: 0.16 },
  /**
   * The glyph of SwiftUI's own numericText, as measured from a recording of it: about half its
   * size and 0.44 em away at the far end; the way on a spring that swings past its end (damping
   * 0.55, 14.5 rad/s) while size and fade follow calmly, the blur slow to clear and quick to come.
   */
  swiftui: {
    y: 0.44,
    blur: 0.12,
    enter: { scale: 0.6 },
    leave: { scale: 0.45 },
    duration: 360,
    leaveDuration: 420,
    tracks: { move: { duration: 665, bounce: 0.45 } },
    enterTracks: { scale: { duration: 430 }, blur: { duration: 490 } },
    leaveTracks: { blur: { duration: 300 } },
  },
  /** A plain roll, sharp all the way. */
  slide: { y: 0.9, duration: 520 },
  /** No movement at all. */
  fade: { duration: 320 },
  /** The old digit dissolves into the new one. */
  blur: { blur: 0.32, scale: 1.06, duration: 520 },
  /** Digits on a wheel. */
  flip: { rotateX: -90, y: 0.32, perspective: 5, duration: 640 },
  /** A door: digits turn around their upright. */
  swing: { rotateY: 90, perspective: 5, duration: 560 },
  /** The new digit grows in with a bounce while the old one bursts. */
  pop: { enter: { scale: 0.3 }, leave: { scale: 1.6, blur: 0.12 }, bounce: 0.45, duration: 640, leaveDuration: 300 },
  /** A slot machine: a long, slightly smeared way that settles with a bounce. */
  slot: { y: 1.15, blur: 0.1, bounce: 0.35, duration: 780, leaveDuration: 400 },
  /** Digits tumble in and out. */
  spin: { rotate: 140, scale: 0.4, bounce: 0.2, duration: 680 },
  /** Swaps at once. */
  none: { duration: 0 },
}
/** Bumped whenever the defaults or the presets change, so every figure works its settings out again. */
let defaultsVersion = 0
let defaults: NumericTextOptions = {}

/** The presets by name, to read. */
export const numericTextPresets: Readonly<Record<string, NumericTextEffectOptions>> = presets

/** Adds an effect by name, or replaces one. Every figure can use it from its next change on. */
export function defineNumericTextPreset(name: string, effect: NumericTextEffectOptions): void {
  presets[name] = effect
  defaultsVersion++
}

/** Options for every figure on the page; a figure's own options come on top. */
export function setNumericTextDefaults(options: NumericTextOptions): void {
  defaults = { ...defaults, ...options }
  defaultsVersion++
}

const PARTS: Part[] = ['move', 'scale', 'blur', 'opacity']

function mergeTracks(base: NumericTextTracks, given: NumericTextTracks): NumericTextTracks {
  const out = { ...base }
  for (const part of PARTS) if (given[part]) out[part] = { ...base[part], ...given[part] }
  return out
}

function mergeLook(into: Look, from: NumericTextLook, mirror: boolean) {
  for (const key of LOOK_KEYS) {
    const value = from[key]
    if (typeof value === 'number') into[key] = mirror && MIRRORED[key] ? -value : value
  }
  if (from.css) into.css = { ...into.css, ...from.css }
}

function apply(base: Effect, o: NumericTextEffectOptions, dir: number, depth: number): Effect {
  const start = o.preset !== undefined ? preset(o.preset, dir, depth + 1) : base
  const e: Effect = { ...start, enter: { ...start.enter }, leave: { ...start.leave } }
  // What is said for the glyph as such holds for coming, and mirrored for going.
  mergeLook(e.enter, o, false)
  mergeLook(e.leave, o, true)
  if (o.enter) mergeLook(e.enter, o.enter, false)
  if (o.leave) mergeLook(e.leave, o.leave, false)
  if (typeof o.duration === 'number') {
    e.leaveDuration = o.leaveDuration ?? (start.duration > 0 ? start.leaveDuration * o.duration / start.duration : o.duration * LEAVE_MS / ENTER_MS)
    e.duration = o.duration
  }
  else if (typeof o.leaveDuration === 'number') {
    e.leaveDuration = o.leaveDuration
  }
  if (typeof o.bounce === 'number') {
    e.bounce = o.bounce
    e.easing = undefined
  }
  if (o.easing !== undefined) e.easing = o.easing
  if (o.leaveEasing !== undefined) e.leaveEasing = o.leaveEasing
  if (typeof o.delay === 'number') e.delay = o.delay
  if (o.origin !== undefined) e.origin = o.origin
  if (typeof o.perspective === 'number') e.perspective = o.perspective
  if (o.direction) e.direction = o.direction
  if (o.each) e.each = o.each
  if (o.tracks) {
    e.enterTracks = mergeTracks(e.enterTracks, o.tracks)
    e.leaveTracks = mergeTracks(e.leaveTracks, o.tracks)
  }
  if (o.enterTracks) e.enterTracks = mergeTracks(e.enterTracks, o.enterTracks)
  if (o.leaveTracks) e.leaveTracks = mergeTracks(e.leaveTracks, o.leaveTracks)
  const side = dir > 0 ? o.up : o.down
  return side && depth < 8 ? apply(e, side, dir, depth + 1) : e
}

function preset(name: string, dir: number, depth: number): Effect {
  const found = presets[name] ?? presets.default!
  return depth > 8 ? { ...PLAIN } : apply(PLAIN, found, dir, depth)
}

function effectOf(input: NumericTextEffect | null | undefined | void, dir: number, base?: Effect): Effect {
  if (typeof input === 'string') return preset(input, dir, 0)
  const start = base ?? preset('default', dir, 0)
  return input ? apply(start, input, dir, 0) : start
}

/** The tracks with nothing left open: what one does not say, it takes from the effect. */
function tracksOf(tracks: NumericTextTracks, duration: number, curve: string): Tracks {
  let out: Tracks | undefined
  for (const part of PARTS) {
    const t = tracks[part]
    if (!t) continue
    out ??= {}
    out[part] = { duration: t.duration ?? duration, easing: t.easing ?? (typeof t.bounce === 'number' ? springCurve(t.bounce) : curve) }
  }
  return out ?? NO_TRACKS
}

const ORIGIN_X: Record<string, number> = { left: 0, center: 50, right: 100 }
const ORIGIN_Y: Record<string, number> = { top: 0, center: 50, bottom: 100 }

/**
 * A `transform-origin` written for the glyph as it stands, moved onto its box with the room
 * around its ink (`INK`): it counts from the room's inner edge, and a share of the glyph is that
 * share of the box without the room, in a `calc()` too. A var is taken to hold a length.
 */
function inkOrigin(origin: string): string {
  // The values, split where no bracket is open.
  const parts: string[] = []
  let depth = 0
  let part = ''
  for (const char of origin.trim()) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (/\s/.test(char) && !depth) {
      if (part) parts.push(part)
      part = ''
    }
    else {
      part += char
    }
  }
  if (part) parts.push(part)
  if (!parts.length || parts.length > 3) return origin
  const [a, b, z] = parts as [string, string?, string?]
  // "top", "bottom left": the first names the height; otherwise the first is the width.
  const yFirst = (a in ORIGIN_Y && a !== 'center') || (b !== undefined && b in ORIGIN_X && b !== 'center')
  const x = yFirst ? b ?? 'center' : a
  const y = yFirst ? a : b ?? 'center'
  const at = (v: string, keys: Record<string, number>, room: number, fitted: string) => {
    const share = keys[v]
    // A bare 0 is a number inside calc(), not a length.
    const given = share !== undefined ? `${share}%` : /^[-+]?\d*\.?\d+$/.test(v) ? `${v}px` : v
    // A percentage counts on the box with the room on both sides: so much less of that.
    const shares = given.replace(/(-?\d*\.?\d+)%/g, (_, p: string) => `(${p}% - ${round(2 * room * Number(p) / 100)}em)`)
    // The room before the ink is the one `fit` left there, where it has put the box on whole pixels.
    return `calc(${shares} + var(${fitted}, ${room}em))`
  }
  return `${at(x, ORIGIN_X, INK_X, ROOM_X)} ${at(y, ORIGIN_Y, INK_Y, ROOM_Y)}${z ? ` ${z}` : ''}`
}

function finish(e: Effect): Effect {
  e.curve = e.easing ?? springCurve(e.bounce)
  e.leaveCurve = e.leaveEasing ?? e.easing ?? springCurve(0)
  e.coming = tracksOf(e.enterTracks, e.duration, e.curve)
  e.going = tracksOf(e.leaveTracks, e.leaveDuration, e.leaveCurve)
  e.inkOrigin = e.origin ? inkOrigin(e.origin) : ''
  // While a glyph has a filter, Chrome draws it on a surface that sits on whole pixels: a glyph
  // settling slowly then moves a pixel at a time, and the last step falls on the end of its roll,
  // a visible hop. So its blur clears on a track of its own, the same spring done sooner, and the
  // rest of the way it glides without a filter.
  const sooner = (): Timing => ({ duration: e.duration * CLEAR, easing: e.easing ?? springCurve(0, CLEAR) })
  e.clearing = e.enter.blur > 0 && !e.coming.blur && e.duration > 0
    ? { ...e.coming, blur: sooner() }
    : e.coming
  // A glyph that comes in from larger than it is is drawn that large and shown smaller, a fraction
  // of a pixel off where its text will stand: its size, too, is there sooner, while it still clears.
  e.shrinking = e.enter.scale > 1 && !e.coming.scale && e.duration > 0
    ? { ...e.clearing, scale: sooner() }
    : e.clearing
  return e
}

/**
 * The tracks a glyph comes in on from `from`. Its size is on a track of its own, there sooner,
 * only where that changes nothing else: on its own it is the `scale` of CSS, which is applied
 * outside of `transform` and would scale a way or a turn written there along with the glyph.
 */
function settling(e: Effect, from: Look): Tracks {
  if (e.shrinking === e.clearing || from.scale <= 1) return e.clearing
  if (from.rotate || from.rotateX || from.rotateY) return e.clearing
  if ((from.x || from.y) && !e.clearing.move) return e.clearing
  return e.shrinking
}

/**
 * An effect with every number filled in, for a value going up (or down): what a preset is made
 * of, or what your own comes to.
 */
export function resolveNumericTextEffect(effect?: NumericTextEffect, direction: 1 | -1 = 1): NumericTextResolvedEffect {
  const e = finish(effectOf(effect, direction))
  return {
    enter: { ...e.enter },
    leave: { ...e.leave },
    duration: e.duration,
    leaveDuration: e.leaveDuration,
    easing: e.curve,
    leaveEasing: e.leaveCurve,
    bounce: e.bounce,
    delay: e.delay,
    origin: e.origin,
    perspective: e.perspective,
    direction: e.direction,
    enterTracks: { ...e.coming },
    leaveTracks: { ...e.going },
  }
}

// --- Settings: a figure's options with nothing left open ---

type Rapid = typeof RAPID

interface Settings {
  up: Effect
  down: Effect
  stagger: { each: number, max: number, from: NumericTextStaggerFrom }
  rapid: Rapid | null
  shift: NumericTextShift | ((glyph: NumericTextShiftedGlyph) => NumericTextShift | undefined | void)
  anchor: NonNullable<NumericTextOptions['anchor']>
  sequence: NonNullable<NumericTextOptions['sequence']>
  roll: NonNullable<NumericTextOptions['roll']>
  continuous: { passes: number, each: number } | null
  carry: boolean
  fromStart: boolean
  inPlace: boolean
  slide: Timing | null
  width: Timing | null
  hurry: number
  maxLeaving: number
  interval: number
  quality: NumericTextQuality | 'auto'
  offscreen: boolean
}

/**
 * The options that make a figure change the way SwiftUI's `.contentTransition(.numericText())`
 * does. Measured from a recording: what the old and the new text share at their start and at
 * their end stays (and glides over if the text gets wider or narrower), everything between is
 * rolled anew; a glyph that leaves stays where it stood and its successor comes in where it will
 * stand; the changed glyphs start one after another from the left, 120 ms apart and at most
 * 158 ms in all; every change gets the whole roll; and the width jumps. Use it whole or spread
 * it: `createNumericText(el, { ...numericTextSwiftUI, locale: 'de' })`.
 */
export const numericTextSwiftUI: NumericTextOptions = {
  effect: 'swiftui',
  align: 'edges',
  leaveInPlace: true,
  interrupt: 'carry',
  stagger: { each: 120, max: 158, from: 'start' },
  slide: { duration: 560 },
  width: false,
  rapid: false,
  hurry: 1,
}

/** `base` with what `given` says; a key left undefined says nothing. */
function withGiven<T extends object>(base: T, given: Partial<T>): T {
  const out = { ...base }
  for (const key in given) if (given[key] !== undefined) out[key] = given[key] as T[typeof key]
  return out
}

function resolve(o: NumericTextOptions, reduced: boolean): Settings {
  const input = reduced ? o.reducedMotion : o.effect
  const up = finish(effectOf(input, 1))
  const down = finish(effectOf(input, -1))
  // People who asked for less motion get the effect chosen for them, and nothing travels.
  const timing = (t: boolean | NumericTextTiming | undefined): Timing | null => {
    if (t === false || reduced) return null
    const own = typeof t === 'object' ? t : {}
    return {
      duration: own.duration ?? up.duration,
      easing: own.easing ?? (typeof own.bounce === 'number' ? springCurve(own.bounce) : up.curve),
    }
  }
  const s = o.stagger
  return {
    up,
    down,
    stagger: reduced || s === false
      ? { ...STAGGER, each: 0 }
      : typeof s === 'number' ? { ...STAGGER, each: s } : typeof s === 'object' ? withGiven(STAGGER, s) : STAGGER,
    rapid: o.rapid === false ? null : typeof o.rapid === 'object' ? withGiven(RAPID, o.rapid) : RAPID,
    shift: o.shift ?? 'slide',
    anchor: o.anchor ?? 'auto',
    sequence: reduced ? 'together' : o.sequence ?? 'together',
    roll: o.roll ?? 'changed',
    continuous: reduced || !o.continuous ? null : { passes: 9, each: 55, ...(typeof o.continuous === 'object' ? withGiven({ passes: 9, each: 55 }, o.continuous) : {}) },
    carry: o.interrupt === 'carry',
    fromStart: o.align === 'start' || o.align === 'edges',
    inPlace: !!o.leaveInPlace,
    slide: timing(o.slide),
    width: timing(o.width),
    hurry: o.hurry ?? HURRY,
    maxLeaving: Math.max(1, o.maxLeaving ?? MAX_LEAVING),
    interval: o.interval ?? INTERVAL,
    quality: o.quality ?? 'auto',
    offscreen: !!o.animateOffscreen,
  }
}

/** The pace for a change `gap` ms after the last one, eased so it shifts gently between the two. */
function paceOf(gap: number, rapid: Rapid): Pace {
  const t = Math.min(1, Math.max(0, (gap - rapid.gap) / Math.max(1, rapid.calmGap - rapid.gap)))
  return t * t * (3 - 2 * t)
}

/**
 * The order the changed places start in: for each place, how many steps of the stagger it waits.
 * The places come sorted from the last to the first.
 */
function waits(places: number[], from: 'end' | 'start' | 'center' | 'edges' | 'random'): Map<number, number> {
  const n = places.length
  const mid = (n - 1) / 2
  const shuffled = places.map((_, i) => i)
  if (from === 'random') {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const swap = shuffled[i]!
      shuffled[i] = shuffled[j]!
      shuffled[j] = swap
    }
  }
  const wait = new Map<number, number>()
  places.forEach((place, i) => wait.set(
    place,
    from === 'start' ? n - 1 - i : from === 'center' ? Math.abs(i - mid) : from === 'edges' ? mid - Math.abs(i - mid) : shuffled[i]!,
  ))
  return wait
}

// --- Text ---

const decimals = new Map<string, string>()

/**
 * The decimal mark a locale writes ("," for `de`, "." for `en`). Without a locale, the one of
 * the runtime's own.
 */
export function decimalMark(locale?: string): string {
  const cached = decimals.get(locale ?? '')
  if (cached) return cached
  let mark = '.'
  try {
    mark = new Intl.NumberFormat(locale).formatToParts(1.5).find(p => p.type === 'decimal')?.value ?? '.'
  }
  catch { /* not a locale Intl knows: "." */ }
  decimals.set(locale ?? '', mark)
  return mark
}

/** Formatters are slow to make and a slider asks for the same one every frame: they are kept. */
const formatters = new Map<string, Intl.NumberFormat>()
const formatKeys = new WeakMap<object, string>()

function formatterOf(locale?: string, format?: Intl.NumberFormatOptions) {
  let options = ''
  if (format) {
    options = formatKeys.get(format) ?? ''
    if (!options) formatKeys.set(format, options = JSON.stringify(format))
  }
  const key = `${locale ?? ''}\n${options}`
  let formatter = formatters.get(key)
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(locale, format)
    }
    catch {
      formatter = new Intl.NumberFormat(undefined, format)
    }
    if (formatters.size > 60) formatters.clear()
    formatters.set(key, formatter)
  }
  return formatter
}

/** A number as text, the way `Intl.NumberFormat` writes it. */
export function formatNumericText(value: number, locale?: string, format?: Intl.NumberFormatOptions): string {
  return formatterOf(locale, format).format(value)
}

/**
 * Scripts whose letters join one another or run from right to left. Taken apart letter by letter
 * they would lose their shapes or their order, so a word of them is one glyph.
 */
const JOINED = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Tibetan}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Balinese}\p{Script=Javanese}]/u
/** What clings to the character before it, where there is no Intl.Segmenter to tell. */
const CLINGS = /^[\p{M}‌‍︀-️]/u
let graphemes: Intl.Segmenter | null | undefined

/**
 * Text as the glyphs it is drawn with: a letter with its accents, an emoji with all it is made of,
 * and a word of a script that joins its letters or runs right to left, whole.
 */
function units(text: string): string[] {
  if (graphemes === undefined) graphemes = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  const out: string[] = []
  const pieces = graphemes ? Array.from(graphemes.segment(text), s => s.segment) : Array.from(text)
  for (const piece of pieces) {
    const last = out.length - 1
    const prev = out[last]
    if (prev !== undefined && ((!graphemes && (CLINGS.test(piece) || prev.endsWith('‍'))) || (JOINED.test(piece) && JOINED.test(prev)))) out[last] = prev + piece
    else out.push(piece)
  }
  return out
}

/**
 * Splits text into keyed glyphs. Numbers are counted from the end, so a prefix that comes or goes
 * ("−", "€") leaves the number's keys alone; the text before a number is keyed from the number
 * leftwards, text after the last number from there rightwards (" ct", " dB" keep their keys).
 */
export function parseNumericText(text: string, decimal = '.'): ParsedNumericText {
  const parts: Array<{ number: boolean, text: string }> = []
  let at = 0
  for (const m of text.matchAll(NUMBER)) {
    const index = m.index ?? 0
    if (index > at) parts.push({ number: false, text: text.slice(at, index) })
    parts.push({ number: true, text: m[0] })
    at = index + m[0].length
  }
  if (at < text.length) parts.push({ number: false, text: text.slice(at) })

  const glyphs: NumericTextGlyph[] = []
  const numbers: number[] = []
  let numbersAfter = parts.filter(p => p.number).length
  parts.forEach((part, i) => {
    const chars = part.number ? [...part.text] : units(part.text)
    if (!part.number) {
      // Before a number: keyed by distance to it. After the last one: by distance from it.
      const trailing = numbersAfter === 0
      chars.forEach((char, j) => glyphs.push({ key: trailing ? `t${j}` : `l${numbersAfter - 1}.${chars.length - 1 - j}`, char, kind: 'text' }))
      return
    }
    numbersAfter--
    const n = numbersAfter
    const point = chars.lastIndexOf(decimal)
    const intEnd = point < 0 ? chars.length : point
    chars.forEach((char, j) => {
      const digit = char >= '0' && char <= '9'
      if (j < intEnd) glyphs.push({ key: `n${n}.i${intEnd - 1 - j}`, char, kind: digit ? 'integer' : 'group' })
      else if (j === intEnd) glyphs.push({ key: `n${n}.d`, char, kind: 'decimal' })
      else glyphs.push({ key: `n${n}.f${j - intEnd - 1}`, char, kind: digit ? 'fraction' : 'group' })
    })
    const digits = chars.map((char, j) => (j === point ? '.' : char >= '0' && char <= '9' ? char : '')).join('')
    const before = parts[i - 1]
    const negative = !!before && !before.number && /[-−]$/.test(before.text)
    numbers.push((negative ? -1 : 1) * Number(digits))
  })
  return { glyphs, numbers }
}

/** The longest run two lists share in order, as pairs of indices; none when that would take too long. */
function common(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const n = a.length
  const m = b.length
  if (!n || !m || n * m > 40000) return []
  const table = new Uint16Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[at(i, j)] = a[i] === b[j] ? table[at(i + 1, j + 1)]! + 1 : Math.max(table[at(i + 1, j)]!, table[at(i, j + 1)]!)
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) pairs.push([i++, j++])
    else if (table[at(i + 1, j)]! >= table[at(i, j + 1)]!) i++
    else j++
  }
  return pairs
}

/** A word, or one mark between words: what text is matched by before its letters are. */
const WORDLIKE = /^[\p{L}\p{M}\p{N}]/u

/**
 * Which of the old letters each new one is (-1 for none), the way text morphs: whole words that
 * stay are the same, and between them, the letters of what changed are matched only where the two
 * have much in common, so a word that becomes another is swapped whole rather than torn apart.
 */
function matchLetters(from: readonly string[], to: readonly string[]): number[] {
  const words = (chars: readonly string[]) => {
    const out: Array<{ text: string, start: number, end: number }> = []
    chars.forEach((char, i) => {
      const last = out[out.length - 1]
      if (last && last.end === i && WORDLIKE.test(char) && WORDLIKE.test(chars[i - 1]!)) {
        last.text += char
        last.end = i + 1
      }
      else {
        out.push({ text: char, start: i, end: i + 1 })
      }
    })
    return out
  }
  const match = new Array<number>(to.length).fill(-1)
  const a = words(from)
  const b = words(to)
  // Letters between two words that stay: what they start and end with stays, and the rest is
  // matched one by one only if nearly all of it is alike ("ticket" and "karte" are not, nor are
  // "Mitgliedschaft" and "Tageskarte", though they share five letters). If all that comes to
  // less than two fifths of the longer, it is another word: swapped whole, not a lone "t" that
  // "Tagesticket" and "Mitgliedschaft" end with gliding across.
  const between = (fromStart: number, fromEnd: number, toStart: number, toEnd: number) => {
    const longest = Math.max(fromEnd - fromStart, toEnd - toStart)
    const found: Array<[number, number]> = []
    while (fromStart < fromEnd && toStart < toEnd && from[fromStart] === to[toStart]) found.push([toStart++, fromStart++])
    while (fromStart < fromEnd && toStart < toEnd && from[fromEnd - 1] === to[toEnd - 1]) found.push([--toEnd, --fromEnd])
    const x = from.slice(fromStart, fromEnd)
    const y = to.slice(toStart, toEnd)
    const pairs = common(x, y)
    if (pairs.length * 4 >= Math.max(x.length, y.length) * 3) for (const [i, j] of pairs) found.push([toStart + j, fromStart + i])
    if (found.length * 5 < longest * 2) return
    for (const [j, i] of found) match[j] = i
  }
  let fromAt = 0
  let toAt = 0
  for (const [i, j] of [...common(a.map(w => w.text), b.map(w => w.text)), [a.length, b.length] as [number, number]]) {
    between(fromAt, a[i]?.start ?? from.length, toAt, b[j]?.start ?? to.length)
    const word = b[j]
    if (word) for (let k = 0; k < word.end - word.start; k++) match[word.start + k] = a[i]!.start + k
    fromAt = a[i]?.end ?? from.length
    toAt = word?.end ?? to.length
  }
  return match
}

/** Which way the change goes: the value if given, else the first number that differs, read from the left. */
function directionOf(from: ParsedNumericText, to: ParsedNumericText, fromValue?: number, toValue?: number): 1 | -1 {
  if (fromValue !== undefined && toValue !== undefined && fromValue !== toValue) return toValue > fromValue ? 1 : -1
  if (from.numbers.length === to.numbers.length) {
    for (let i = 0; i < to.numbers.length; i++) {
      if (to.numbers[i] !== from.numbers[i]) return to.numbers[i]! > from.numbers[i]! ? 1 : -1
    }
  }
  return 1
}

// --- Glyphs on the page ---

/**
 * A glyph on its way out, or a place that went: what to take away, the animations taking it (the
 * longest first), how far it was moved to stay where it stood, and the glides it makes against
 * its place's slides to stay there (each with how far off it starts).
 */
interface Leaving { el: HTMLElement, anims: Animation[], shift: number, against: Array<{ anim: Animation, by: number }>, from?: Look }

/**
 * Whether these animations are all still waiting out their delay, so what they move has not begun
 * to change: a glyph waiting its turn in a stagger. Read from the animations' own clocks.
 */
function waiting(anims: Animation[]) {
  if (!anims.length) return false
  for (const a of anims) {
    const t = a.effect?.getComputedTiming()
    if (!t || t.localTime === null || t.localTime === undefined || Number(t.localTime) >= Number(t.delay ?? 0)) return false
  }
  return true
}
/** One animation of a glyph coming in, and the part of the roll it plays ('' for all the rest). */
interface Run { anim: Animation, part: Part | '' }

interface Slot {
  key: string
  char: string
  kind: NumericTextGlyphKind
  el: HTMLSpanElement
  glyph: HTMLSpanElement
  /** When it last changed. */
  changed: number
  /** The animations bringing its glyph in, and where they started from. */
  rolling: Run[]
  from: Look
  leaving: Leaving[]
  /** Digits it shows on its way to the new one (`continuous`), each flicking by. */
  passing: Leaving[]
  /** The slides it is on, to its place of now, each with how far off it starts. */
  slides: Array<{ anim: Animation, by: number }>
  /** The kerning between its letter and the next, in em: given as its right margin. */
  kern: number
  /** Its width as last measured; NaN when that may no longer hold. */
  width: number
  /** The change that last found it in the text, made it, and measured where it stood. */
  seen: number
  born: number
  measured: number
  left: number
  mid: number
  /** Where the page lays it out, slides aside, as last measured for a change (CSS px); NaN when not. */
  x: number
  y: number
  /** For the change under way: how far it has to slide, how far its middle moved, how much wider it got. */
  dx: number
  dmid: number
  grew: number
}

let glyphProto: HTMLSpanElement | undefined

function glyphEl(char: string) {
  if (!glyphProto) {
    glyphProto = document.createElement('span')
    glyphProto.className = 'nt-glyph'
    glyphProto.style.cssText = GLYPH_STYLE
  }
  const el = glyphProto.cloneNode() as HTMLSpanElement
  el.textContent = char
  return el
}

function slotOf(g: NumericTextGlyph): Slot {
  const el = document.createElement('span')
  el.className = `nt-slot nt-${g.kind}`
  el.style.cssText = SLOT_STYLE
  const glyph = glyphEl(g.char)
  el.append(glyph)
  return {
    key: g.key, char: g.char, kind: g.kind, el, glyph, changed: -Infinity, rolling: [], from: REST, leaving: [], passing: [], slides: [],
    kern: 0, width: NaN, seen: 0, born: 0, measured: 0, left: 0, mid: 0, x: NaN, y: NaN, dx: 0, dmid: 0, grew: 0,
  }
}

// --- Kerning: what the font sets between two letters, which glyphs apart from each other lose ---

/**
 * The figures that kern, to measure their letters again once a font has come in. Held weakly: a
 * figure that is thrown away without `destroy()` goes all the same.
 */
const kerners = new Set<WeakRef<() => void>>()

if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
  document.fonts.addEventListener('loadingdone', () => {
    for (const ref of [...kerners]) {
      const again = ref.deref()
      if (again) again()
      else kerners.delete(ref)
    }
  })
}

/** Where kerning is measured: out of sight and out of the flow, in the figure's own font. */
const RULER_STYLE = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none'

/**
 * How a glyph looks right now, mid-roll or not, so leaving can start from there. Worked out from
 * how far its roll has come, not read from the page: asking the page would make it work out its
 * styles in the middle of a frame.
 */
function lookNow(slot: Slot): Look {
  if (!slot.rolling.length) return REST
  // Each part is as far as its own animation; one that is over is at rest.
  const at: Partial<Record<Part | '', number>> = {}
  let moving = false
  for (const run of slot.rolling) {
    const progress = run.anim.effect?.getComputedTiming().progress
    if (typeof progress === 'number') moving = true
    at[run.part] = typeof progress === 'number' ? progress : 1
  }
  if (!moving) return REST
  const rest = 1 - (at[''] ?? 1)
  const left = (part: Part) => (at[part] === undefined ? rest : 1 - at[part])
  const from = slot.from
  const way = left('move')
  const look: Look = {
    x: from.x * way,
    y: from.y * way,
    scale: 1 + (from.scale - 1) * left('scale'),
    rotate: from.rotate * rest,
    rotateX: from.rotateX * rest,
    rotateY: from.rotateY * rest,
    blur: from.blur * left('blur'),
    opacity: 1 + (from.opacity - 1) * left('opacity'),
  }
  if (from.css) {
    // Other CSS has no numbers to work with: for that the page is asked after all.
    const style = getComputedStyle(slot.glyph)
    const css: Record<string, string> = {}
    for (const key in from.css) css[key] = key.startsWith('--') ? style.getPropertyValue(key) : (style as unknown as Record<string, string>)[key] ?? ''
    look.css = css
  }
  return look
}

function play(el: Element, keyframes: Keyframe[], timing: KeyframeAnimationOptions): Animation {
  try {
    return el.animate(keyframes, timing)
  }
  catch {
    // An easing this browser does not know: the roll still runs.
    return el.animate(keyframes, { ...timing, easing: EASE_OUT })
  }
}

/**
 * Plays a glyph from one look to another. The parts that keep a time of their own (the way, the
 * size, the blur, the fade) run as animations of their own, on the properties CSS has for each;
 * everything else runs together. `speed` shortens them all alike. The longest comes first.
 * The way is on whole pixels, so the glyph ends where the browser drew it; a glyph that is gone at
 * its end needs none of that and goes on from exactly where it was (`exact`).
 */
function roll(el: Element, a: Look, b: Look, perspective: number, tracks: Tracks, main: Timing, speed: number, delay: number, fill: FillMode, exact = false): Run[] {
  const way = exact ? length : em
  const runs: Run[] = []
  let longest = -1
  const add = (keyframes: Keyframe[], timing: Timing, part: Part | '') => {
    const duration = timing.duration * speed
    const run = { anim: play(el, keyframes, { duration, delay, easing: timing.easing, fill }), part }
    if (duration > longest) {
      longest = duration
      runs.unshift(run)
    }
    else {
      runs.push(run)
    }
  }
  const rest = frames(a, b, perspective, tracks, exact)
  if (rest) add(rest, main, '')
  if (tracks === NO_TRACKS) return runs
  if (tracks.move && (a.x || a.y || b.x || b.y)) {
    add([{ translate: `${way(a.x)} ${way(a.y)}` }, { translate: `${way(b.x)} ${way(b.y)}` }], tracks.move, 'move')
  }
  if (tracks.scale && (a.scale !== 1 || b.scale !== 1)) add([{ scale: String(round(a.scale)) }, { scale: String(round(b.scale)) }], tracks.scale, 'scale')
  if (tracks.blur && (a.blur > 0 || b.blur > 0)) {
    add([{ filter: `blur(${round(Math.max(0, a.blur))}em)` }, { filter: `blur(${round(Math.max(0, b.blur))}em)` }], tracks.blur, 'blur')
  }
  if (tracks.opacity) add([{ opacity: Math.min(1, Math.max(0, a.opacity)) }, { opacity: Math.min(1, Math.max(0, b.opacity)) }], tracks.opacity, 'opacity')
  return runs
}

/** Glyphs on their way out speed up instead of vanishing when the next change comes. */
function hurry(list: Leaving[], rate: number) {
  for (const { anims } of list) for (const anim of anims) if (anim.playbackRate < rate) anim.updatePlaybackRate(rate)
}

/** Takes one off its list and off the page. */
function drop(list: Leaving[], item: Leaving) {
  const i = list.indexOf(item)
  if (i >= 0) list.splice(i, 1)
  item.el.remove()
  for (const anim of item.anims) anim.cancel()
  for (const glide of item.against) glide.anim.cancel()
}

/** Puts a leaving glyph `shift` px beside the middle of its place. */
function offset(item: Leaving) {
  item.el.style.left = `${item.shift}px`
  item.el.style.right = `${-item.shift}px`
}

/** Keeps the newest `most`. */
function trim(list: Leaving[], most: number) {
  while (list.length > most) drop(list, list[0]!)
}

let motion: MediaQueryList | undefined
const prefersReducedMotion = () => {
  if (!motion && typeof matchMedia === 'function') motion = matchMedia('(prefers-reduced-motion: reduce)')
  return !!motion?.matches
}

/** The language the element is written in, from the nearest `lang` attribute. */
const langOf = (el: Element) => el.closest('[lang]')?.getAttribute('lang') || undefined

// --- How much of the roll the device carries ---

const LEVELS: NumericTextQuality[] = ['low', 'medium', 'high']
/** What `auto` came to, and what it was told to be instead. -1: not asked yet, not told. */
let autoAt = -1
let pinnedAt = -1
const qualityListeners = new Set<(quality: NumericTextQuality) => void>()

/** Where `auto` starts: lighter on a device that says it has little memory or few cores, lightest on a slow screen. */
function firstLevel() {
  if (typeof navigator === 'undefined') return 2
  if (typeof matchMedia === 'function' && matchMedia('(update: slow)').matches) return 0
  const device = navigator as Navigator & { deviceMemory?: number }
  return (device.deviceMemory ?? 8) <= 2 || (device.hardwareConcurrency ?? 8) <= 2 ? 1 : 2
}

function autoLevel() {
  if (pinnedAt >= 0) return pinnedAt
  if (autoAt < 0) autoAt = firstLevel()
  return autoAt
}

function setAuto(level: number) {
  const before = autoLevel()
  autoAt = Math.min(2, Math.max(0, level))
  const now = autoLevel()
  if (now !== before) for (const listener of [...qualityListeners]) listener(LEVELS[now]!)
}

/** The weight figures with `quality: 'auto'` roll at right now. */
export function numericTextQuality(): NumericTextQuality {
  return LEVELS[autoLevel()]!
}

/** Sets the weight for every figure on `auto`; "auto" lets it follow the device again. */
export function setNumericTextQuality(quality: NumericTextQuality | 'auto'): void {
  const before = autoLevel()
  pinnedAt = LEVELS.indexOf(quality as NumericTextQuality)
  const now = autoLevel()
  if (now !== before) for (const listener of [...qualityListeners]) listener(LEVELS[now]!)
}

/** Calls back whenever that weight changes. Returns a function that stops it. */
export function onNumericTextQuality(listener: (quality: NumericTextQuality) => void): () => void {
  qualityListeners.add(listener)
  return () => { qualityListeners.delete(listener) }
}

// The frames are timed only while figures roll, and for a moment after: those last frames, with
// nothing of ours moving, tell the pace the screen itself keeps (a phone saving power draws 30
// a second, and that is not the roll's doing).
let watching = 0
let busyUntil = 0
let lastTick = 0
let pulse = 1000 / 60
let pulses = 0
/** Frames that went by untimed, waiting for a quiet moment that may never come (a ticker never rests). */
let unsure = 0
let timed = 0
let timedFor = 0
let slow = 0
let calm = 0
/** How many smooth frames it takes to try the next heavier weight; doubled each time one proved too much. */
let patience = 240

function touch(until: number) {
  if (until > busyUntil) busyUntil = until
  if (!watching && pinnedAt < 0) watching = requestAnimationFrame(tick)
}

function tick(now: number) {
  watching = 0
  // Held at a weight by hand: there is nothing to decide.
  if (pinnedAt >= 0) {
    lastTick = 0
    return
  }
  const took = now - lastTick
  // A long gap is a tab that was away, not a slow device.
  if (lastTick && took < 250 && !document.hidden) {
    if (now > busyUntil) {
      pulse += (Math.min(50, Math.max(4, took)) - pulse) * 0.3
      pulses++
    }
    else if (document.readyState !== 'complete') {
      // The page is still loading, and that is what the frames would tell of.
    }
    else if (took <= 50 && pulses < 4) {
      // The screen's own pace is not known yet. No screen is slower than 50 ms a frame, so a
      // frame beyond that is judged all the same; the others wait, but not for ever.
      if (++unsure > 45) pulses = 4
    }
    else {
      timed++
      timedFor += took
      if (took > Math.max(22, pulse * 1.6)) slow++
      // A verdict every 24 frames, or every second when frames are that slow.
      if (timed >= 24 || (timed >= 6 && timedFor >= 1000)) {
        if (slow * 3 >= timed) {
          calm = 0
          patience = Math.min(patience * 2, 7200)
          setAuto(autoLevel() - 1)
        }
        else if (slow > 1) {
          calm = 0
        }
        else if ((calm += timed) >= patience) {
          calm = 0
          setAuto(autoLevel() + 1)
        }
        timed = timedFor = slow = 0
      }
    }
  }
  lastTick = now
  if (now < busyUntil + 120) watching = requestAnimationFrame(tick)
  else lastTick = 0
}

// --- What the page tells: which figures can be seen, and when one changes size ---

let eyes: IntersectionObserver | undefined
const seenBy = new WeakMap<Element, (visible: boolean) => void>()
let rulers: ResizeObserver | undefined
const sizedBy = new WeakMap<Element, (width: number) => void>()

function observe(el: Element, seen: (visible: boolean) => void, sized: (width: number) => void) {
  if (typeof IntersectionObserver !== 'undefined') {
    eyes ??= new IntersectionObserver((entries) => {
      for (const entry of entries) seenBy.get(entry.target)?.(entry.isIntersecting)
    }, { rootMargin: '200px' })
    seenBy.set(el, seen)
    eyes.observe(el)
  }
  if (typeof ResizeObserver !== 'undefined') {
    rulers ??= new ResizeObserver((entries) => {
      for (const entry of entries) sizedBy.get(entry.target)?.(entry.contentRect.width)
    })
    sizedBy.set(el, sized)
    rulers.observe(el)
  }
}

function unobserve(el: Element) {
  eyes?.unobserve(el)
  rulers?.unobserve(el)
  seenBy.delete(el)
  sizedBy.delete(el)
}

// --- One shared frame for every figure on the page: all reads, then all writes, twice ---

const PHASES = ['measure', 'mutate', 'size', 'fit', 'place', 'animate'] as const
type Job = Record<typeof PHASES[number], (now: number) => void> & { fail(): void }
const queue = new Set<Job>()
let frame = 0

function wake() {
  if (!frame) frame = requestAnimationFrame(run)
}

function run(now: number) {
  frame = 0
  const jobs = [...queue]
  queue.clear()
  for (const phase of PHASES) {
    for (const job of jobs) {
      try {
        job[phase](now)
      }
      catch (error) {
        // One figure's trouble (an effect of its own that throws) is not the others'.
        job.fail()
        if (typeof reportError === 'function') reportError(error)
        else setTimeout(() => { throw error })
      }
    }
  }
}

/**
 * The styles the element itself needs. `createNumericText` sets them; a server-rendered
 * element can carry them from the start, so nothing shifts when the script arrives.
 */
export function numericTextStyle(tabular = true): { display: string, whiteSpace: string, fontVariantNumeric?: string } {
  return tabular
    ? { display: 'inline-block', whiteSpace: 'pre', fontVariantNumeric: 'tabular-nums' }
    : { display: 'inline-block', whiteSpace: 'pre' }
}

/** What a change does, for the frame it is shown in: nothing, a swap at once, characters only, or places that come and go. */
const IDLE = 0
const AT_ONCE = 1
const SWAPS = 2
const PLACES = 3

interface Swap {
  slot: Slot, char: string, was: string, kind: NumericTextGlyphKind, from: Look, place: number, index: number, pace: Pace, quick: boolean, width: number, old?: Leaving
  /** The glyph that was to come in has not begun to (it waits its turn in the stagger): it was never seen. */
  unseen?: boolean
  /** Then this is what still stands in the place, waiting to leave: it stays until the new glyph comes. */
  standing?: Leaving
  /** The glyph still coming in takes the new character where it is and keeps coming (`interrupt: 'carry'`). */
  carry?: boolean
}
interface Added { slot: Slot, place: number, index: number }
interface Gone { slot: Slot, was: string, rect?: DOMRect, from: Look, place: number, index: number, item?: Leaving }

/**
 * Turns an element into a figure that changes like SwiftUI's `.contentTransition(.numericText())`.
 * The element's text, if it has any, is shown as it stands; every `show` after that rolls only
 * the glyphs that changed.
 */
export function createNumericText(root: HTMLElement, options: NumericTextOptions = {}): NumericText {
  let own: NumericTextOptions = { ...options }
  let merged: NumericTextOptions | undefined
  let version = -1
  let resolved: Array<Settings | undefined> = []

  /** The page's defaults with this figure's own options on top. */
  function config() {
    if (!merged || version !== defaultsVersion) {
      // An option set to undefined is one not set: the page's default shows through.
      merged = withGiven(defaults, own)
      version = defaultsVersion
      resolved = []
    }
    return merged
  }
  function settings(reduced: boolean) {
    const c = config()
    return (resolved[+reduced] ??= resolve(c, reduced))
  }
  const levelOf = (s: Settings) => (s.quality === 'auto' ? autoLevel() : Math.max(0, LEVELS.indexOf(s.quality)))

  /** The glyphs at their natural width; `root` around them keeps the old width's room on a spring. */
  const line = document.createElement('span')
  line.className = 'nt-line'
  line.style.cssText = SLOT_STYLE
  line.setAttribute('aria-hidden', 'true')
  /** What screen readers get: the plain text, whole. */
  const label = document.createElement('span')
  label.className = 'nt-label'
  label.style.cssText = LABEL_STYLE
  const labelText = document.createTextNode('')
  label.append(labelText)

  let slots: Slot[] = []
  const byKey = new Map<string, Slot>()
  let shown: ParsedNumericText = { glyphs: [], numbers: [] }
  let shownText = ''
  let shownValue: number | undefined
  let shownDecimal = '.'
  let previousText = ''
  let next: { text: string, value?: number, decimal: string, reduced: boolean } | null = null
  /** When the figure last changed, and how fast it is changing now (for places new to the change). */
  let lastChange = -Infinity
  /** How long before this change the last one came. */
  let lastGap = Infinity
  let pace: Pace = 1
  let visible = true
  /** The line's width as last measured; NaN when that may no longer hold. */
  let lineWidth = NaN
  /**
   * Whether the digits are known to be of one width (tabular figures): learnt when a "1", the
   * digit that is narrower wherever digits differ, changed places with another and nothing moved.
   * If that ever turns out wrong, the figure's size tells, and it is learnt again.
   */
  let steady = false
  /** Everything of this figure that is moving, and the places that went and are still fading. */
  const live = new Set<Animation>()
  const fading: Leaving[] = []
  /** Counts the changes, so a slot can say which one it was last part of. */
  let stamp = 0
  /** Matched by the edges: the keys that roll though their character is the same, and a count for new keys. */
  let anew: Set<string> | undefined
  let unique = 0
  /** Whether words morph: with letters left to morph, by place value. */
  const morphs = () => (!config().align || config().align === 'place') && config().letters !== 'roll'
  const alignment = () => `${config().align ?? 'place'} ${morphs() ? 'morph' : 'roll'}`
  /** The way the glyphs on the page are keyed; when the options say another, they are laid out anew. */
  let aligned = alignment()
  /**
   * Whether the font may kern (undefined: not read yet; false where the page turns kerning off),
   * and the kerning of pairs of letters as measured in this figure, in px. Kept until the figure's
   * size or a font coming in says the font may have changed.
   */
  let kerns: boolean | undefined
  const kerning = new Map<string, number>()

  // What one frame's change works with, from measuring to animating.
  let mode = IDLE
  let st!: Settings
  let level = 2
  let dir: 1 | -1 = 1
  let order: Slot[] = []
  let swaps: Swap[] = []
  let added: Added[] = []
  let gone: Gone[] = []
  let lineAfter: DOMRect | undefined
  /** Where the line's top was before the change, and its natural width before and after. */
  let topBefore = 0
  let widthBefore = 0
  let widthAfter = 0
  /** Whether this change measures, whether it can do without, and whether anything has to slide. */
  let reads = false
  let trusted = false
  let shifted = false
  /** When the parts of this change start, whether anything of it leaves, and which edge of the figure holds still. */
  let phase = { leave: 0, shift: 0, enter: 0 }
  let leaves = false
  let edge: 'left' | 'right' | 'center' = 'left'
  let widthMoves = false
  /** Where the line stood before this change's width began to ease (CSS px). */
  let leftAfter = 0

  /**
   * When the old glyphs go, the others shift and the new ones come, by `sequence`. A part that
   * comes after another starts once that one is well under way (`AFTER`), so the figure is never
   * empty in between.
   */
  function phasesOf(e: Effect) {
    const q = st.sequence
    const gone = leaves ? e.leaveDuration * AFTER : 0
    const slid = (st.slide?.duration ?? 0) * AFTER
    const t = q === 'together' ? { leave: 0, shift: 0, enter: 0 }
      : q === 'leave-first' ? { leave: 0, shift: gone, enter: gone }
        : q === 'shift-first' ? { leave: slid, shift: 0, enter: slid }
          : { leave: q.leave ?? 0, shift: q.shift ?? 0, enter: q.enter ?? 0 }
    // Changes that come fast close the gaps, as they close the stagger.
    return { leave: Math.max(0, t.leave) * pace, shift: Math.max(0, t.shift) * pace, enter: Math.max(0, t.enter) * pace }
  }

  function style() {
    const { fontVariantNumeric, ...rest } = numericTextStyle(config().tabular !== false)
    Object.assign(root.style, rest)
    if (fontVariantNumeric) root.style.fontVariantNumeric = fontVariantNumeric
    else if (root.style.fontVariantNumeric === 'tabular-nums') root.style.fontVariantNumeric = ''
  }

  function rest() {
    config().onRest?.()
  }

  /**
   * The text in glyphs, keyed the way this figure matches old with new. Matched by their edges,
   * the new glyphs take their keys from the old ones on the page: what the texts share at their
   * start and at their end is the same glyph, what lies between takes over one for one from the
   * left and rolls even where the character is the same (`anew`), and the rest is new.
   */
  function read(text: string, decimal: string) {
    const parsed = parseNumericText(text, decimal)
    const glyphs = parsed.glyphs
    const align = config().align
    anew = undefined
    if (align === 'start' || align === 'end') {
      const last = glyphs.length - 1
      glyphs.forEach((g, i) => { g.key = align === 'start' ? `s${i}` : `e${last - i}` })
    }
    else if (align === 'edges') {
      const a = slots.length
      const b = glyphs.length
      let head = 0
      while (head < a && head < b && slots[head]!.char === glyphs[head]!.char) head++
      let tail = 0
      while (tail < a - head && tail < b - head && slots[a - 1 - tail]!.char === glyphs[b - 1 - tail]!.char) tail++
      const between = Math.min(a, b) - head - tail
      for (let i = 0; i < b; i++) {
        const g = glyphs[i]!
        if (i < head) g.key = slots[i]!.key
        else if (i >= b - tail) g.key = slots[a - (b - i)]!.key
        else if (i < head + between) (anew ??= new Set()).add(g.key = slots[i]!.key)
        else g.key = `u${++unique}`
      }
    }
    else if (morphs()) {
      // The words take their keys from the letters they share with the words on the page.
      const was = slots.filter(s => s.kind === 'text')
      const now = glyphs.filter(g => g.kind === 'text')
      const match = matchLetters(was.map(s => s.char), now.map(g => g.char))
      now.forEach((g, i) => { g.key = match[i]! >= 0 ? was[match[i]!]!.key : `w${++unique}` })
    }
    return parsed
  }
  /**
   * Matched another way (by an option of its own or one for the whole page), the places are other
   * places: the text is laid out anew, as it stands.
   */
  function realign() {
    const align = alignment()
    if (align === aligned) return
    aligned = align
    if (!slots.length) return
    byKey.clear()
    const was = slots
    slots = []
    for (const slot of was) for (const item of [...slot.leaving, ...slot.passing]) item.el.remove()
    settle(shown = read(shownText, shownDecimal))
  }

  /**
   * By place value, a different count of numbers ("Any" → "2:45–5:00") is another text altogether:
   * every digit rolls in anew, and with rolling letters every letter too.
   */
  const regrouped = (from: ParsedNumericText, to: ParsedNumericText) => !config().align || config().align === 'place' ? from.numbers.length !== to.numbers.length : false

  /**
   * The glyphs that roll though they stayed the same (`roll`): none; in each number, those between
   * the first and the last that changed, or all of it; every one; or those a function picks.
   */
  function alongside(glyphs: NumericTextGlyph[], found: Array<Slot | undefined>, differs: boolean[]): Set<number> {
    const along = new Set<number>()
    const how = st.roll
    if (how === 'changed') return along
    const kept = (i: number) => !!found[i] && !differs[i]
    if (how === 'all' || typeof how === 'function') {
      glyphs.forEach((g, i) => {
        if (!kept(i)) return
        if (how === 'all' || how({ key: g.key, kind: g.kind, char: g.char, index: i, place: glyphs.length - 1 - i, count: glyphs.length, text: shownText, previous: previousText })) along.add(i)
      })
      return along
    }
    // A number is a run of digits with their marks; the text between numbers is not part of one.
    for (let i = 0; i < glyphs.length;) {
      if (glyphs[i]!.kind === 'text') {
        i++
        continue
      }
      let end = i
      while (end < glyphs.length && glyphs[end]!.kind !== 'text') end++
      let first = -1
      let last = -1
      for (let k = i; k < end; k++) {
        if (!differs[k]) continue
        if (first < 0) first = k
        last = k
      }
      if (first >= 0) {
        const [a, b] = how === 'number' ? [i, end - 1] : [first, last]
        for (let k = a; k <= b; k++) if (kept(k)) along.add(k)
      }
      i = end
    }
    return along
  }

  /** Keeps an animation in the books until it is over; `then` runs if it ran to its end. */
  function track(anim: Animation, then?: () => void) {
    live.add(anim)
    const done = () => {
      if (live.delete(anim) && !live.size) rest()
    }
    anim.finished.then(() => {
      then?.()
      done()
    }, done)
    return anim
  }

  /** Stops everything that moves and takes away what was leaving. */
  function halt() {
    for (const anim of live) anim.cancel()
    live.clear()
    for (const slot of slots) {
      for (const item of slot.leaving) item.el.remove()
      for (const item of slot.passing) item.el.remove()
      slot.leaving.length = 0
      slot.passing.length = 0
      slot.rolling = []
      slot.slides.length = 0
    }
    for (const item of fading) item.el.remove()
    fading.length = 0
  }

  /** Puts another character in a place, as it is. */
  function write(slot: Slot, char: string, kind: NumericTextGlyphKind) {
    (slot.glyph.firstChild as Text).data = char
    slot.char = char
    slot.width = NaN
    if (slot.kind !== kind) {
      slot.kind = kind
      slot.el.className = `nt-slot nt-${kind}`
    }
  }

  /** Shows a text at once: the places it shares with the one before stay, the rest is made or dropped. */
  function settle(parsed: ParsedNumericText) {
    halt()
    stamp++
    const glyphs = parsed.glyphs
    const to: Slot[] = []
    let moved = glyphs.length !== slots.length
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i]!
      let slot = byKey.get(g.key)
      if (!slot) byKey.set(g.key, slot = slotOf(g))
      else if (slot.char !== g.char) write(slot, g.char, g.kind)
      slot.seen = stamp
      if (slots[i] !== slot) moved = true
      to.push(slot)
    }
    if (moved) {
      for (const slot of slots) if (slot.seen !== stamp && byKey.get(slot.key) === slot) byKey.delete(slot.key)
      line.replaceChildren(...to.map(s => s.el))
    }
    slots = to
    measureKerning(to)
    kern(to)
  }

  const pair = (a: string, b: string) => `${a}\u0000${b}`

  /**
   * Measures how the font kerns the pairs of letters in `list` that are not known yet: all at once,
   * each pair beside its two letters, out of sight in the figure itself, so the page's font
   * settings all count. Reads the page; letters without a pair beside them cost nothing.
   */
  function measureKerning(list: ReadonlyArray<{ char: string, kind: NumericTextGlyphKind }>) {
    const wanted: Array<[string, string]> = []
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i]!
      const b = list[i + 1]!
      if (a.kind === 'text' && b.kind === 'text' && !kerning.has(pair(a.char, b.char))) wanted.push([a.char, b.char])
    }
    if (!wanted.length) return
    if (kerns === undefined) kerns = getComputedStyle(root).fontKerning !== 'none'
    if (!kerns) return
    const ruler = document.createElement('span')
    ruler.style.cssText = RULER_STYLE
    ruler.setAttribute('aria-hidden', 'true')
    for (const [a, b] of wanted) {
      for (const text of [a + b, a, b]) {
        // Each on its own, as the glyphs are: text is not shaped across them.
        const piece = document.createElement('span')
        piece.style.display = 'inline-block'
        piece.textContent = text
        ruler.append(piece)
      }
    }
    root.append(ruler)
    const pieces = ruler.children
    const width = (i: number) => pieces[i]!.getBoundingClientRect().width
    wanted.forEach(([a, b], i) => {
      const k = width(i * 3) - width(i * 3 + 1) - width(i * 3 + 2)
      kerning.set(pair(a, b), Math.abs(k) < 0.02 ? 0 : round(k))
    })
    ruler.remove()
    if (kerning.size > 2000) kerning.clear()
  }

  /** Sets the kerning between neighbouring letters, as the right margin of the first. */
  function kern(list: Slot[]) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      const b = list[i + 1]
      const k = kerns && b && a.kind === 'text' && b.kind === 'text' ? kerning.get(pair(a.char, b.char)) ?? 0 : 0
      if (k !== a.kern) {
        a.kern = k
        a.el.style.marginRight = k ? `${k}px` : ''
      }
    }
  }

  /** The font may be another now (it has come in, or the figure's size changed): the letters are kerned anew. */
  function rekern() {
    kerns = undefined
    kerning.clear()
    if (!slots.some(s => s.kind === 'text')) return
    measureKerning(slots)
    kern(slots)
  }

  function changed(animated: boolean) {
    config().onChange?.({ text: shownText, previous: previousText, value: shownValue, direction: dir, animated })
  }

  /** Swaps the text at once, outside the frame. `quiet` for the text the element came with: that is no change. */
  function setNow(text: string, decimal: string, value?: number, quiet = false) {
    queue.delete(job)
    next = null
    const parsed = read(text, decimal)
    shownDecimal = decimal
    const differs = text !== shownText
    const moving = live.size > 0
    dir = directionOf(shown, parsed, shownValue, value)
    previousText = shownText
    settle(parsed)
    shown = parsed
    shownText = text
    shownValue = value
    labelText.data = text
    if (line.parentNode !== root) root.replaceChildren(line, label)
    if (quiet) return
    if (differs) changed(false)
    if (differs || moving) rest()
  }

  /**
   * Where a glyph carried on by the next change starts from (`interrupt: 'carry'`): its place, size
   * and presence as they are, and as soft again as a glyph that just began to come in. Measured
   * against SwiftUI in the iOS simulator, with values 35 to 180 ms apart.
   */
  function carried(look: Look, e: Effect, side: number): Look {
    return { ...look, blur: Math.max(look.blur, far(e.enter, side, 1, level, false).blur) }
  }

  function enter(slot: Slot, e: Effect, side: number, delay: number, p: Pace, start?: Look) {
    const r = st.rapid
    const from = start ?? far(e.enter, side, r ? mix(r.amount, 1, p) : 1, level, false)
    if (e.inkOrigin) slot.glyph.style.transformOrigin = e.inkOrigin
    // A place that keeps changing rolls shorter, every part of it alike.
    const speed = r && e.duration > 0 ? mix(Math.min(r.duration, e.duration), e.duration, p) / e.duration : 1
    slot.from = from
    if (level > 0) fit(slot.glyph, slot.x, slot.y)
    slot.rolling = roll(slot.glyph, from, REST, e.perspective, settling(e, from), { duration: e.duration, easing: e.curve }, speed, delay, 'backwards')
    for (const run of slot.rolling) track(run.anim)
  }

  /**
   * Lets `el` leave from the look it has; when it is gone, `item` comes off its list and the page.
   * `brisk` (ms): it is off in that time, evenly and part of the way, as a digit counting its way
   * leaves for the next.
   */
  function leave(item: Leaving, list: Leaving[], el: HTMLElement, from: Look, e: Effect, side: number, delay: number, p: Pace, brisk = 0) {
    const r = st.rapid
    const to = far(e.leave, side, brisk ? PASS : r ? mix(r.amount, 1, p) : 1, level, true)
    if (e.inkOrigin) el.style.transformOrigin = e.inkOrigin
    const speed = brisk || !r || e.leaveDuration <= 0 ? 1 : mix(Math.min(r.leaveDuration, e.leaveDuration), e.leaveDuration, p) / e.leaveDuration
    const runs = brisk
      ? roll(el, from, to, e.perspective, NO_TRACKS, { duration: brisk, easing: 'linear' }, 1, delay, 'both', true)
      : roll(el, from, to, e.perspective, e.going, { duration: e.leaveDuration, easing: e.leaveCurve }, speed, delay, 'both', true)
    item.anims = runs.map(run => run.anim)
    item.from = from
    // It goes when the last of them is over.
    runs.forEach((run, i) => track(run.anim, i ? undefined : () => {
      const at = list.indexOf(item)
      if (at >= 0) list.splice(at, 1)
      item.el.remove()
    }))
  }

  /** Lets a place glide to where it belongs now, from `dx` away, once `delay` is over: until then it stays where it was. */
  function slide(slot: Slot, dx: number, timing: Timing, delay: number) {
    // By whole pixels, so the place ends its glide where the browser drew it.
    dx = whole(dx)
    if (!dx) return
    const anim = play(slot.el, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: timing.duration, easing: timing.easing, delay, fill: 'backwards', composite: 'add' })
    slot.slides.push({ anim, by: dx })
    track(anim)
    const over = () => {
      const i = slot.slides.findIndex(s => s.anim === anim)
      if (i >= 0) slot.slides.splice(i, 1)
    }
    anim.finished.then(over, over)
    // Glyphs leaving it stay where they stood: they are put that far off, and glide back against
    // it. As a `translate`, not a transform: that one is applied inside the glyph's own shrinking
    // and would fall short by as much as the glyph has shrunk.
    if (st.inPlace) {
      for (const item of slot.leaving) {
        item.shift += dx
        offset(item)
        item.against.push({ anim: track(play(item.el, [{ translate: `${-dx}px 0px` }, { translate: '0px 0px' }], { duration: timing.duration, easing: timing.easing, delay, fill: 'backwards', composite: 'add' })), by: -dx })
      }
    }
  }

  /**
   * Stops a place where it is in its slides; it is then where the page lays it out. The glyphs
   * leaving it stop gliding against it and keep the distance they had from it at that moment
   * (worked out from how far each glide has come), so they stay where they are seen.
   */
  function unslide(slot: Slot) {
    for (const { anim } of slot.slides) anim.cancel()
    slot.slides.length = 0
    for (const item of slot.leaving) {
      if (!item.against.length) continue
      for (const glide of item.against) {
        const progress = glide.anim.effect?.getComputedTiming().progress
        if (typeof progress === 'number') item.shift += glide.by * (1 - progress)
        glide.anim.cancel()
      }
      item.against.length = 0
      offset(item)
    }
  }

  /**
   * The digits a place shows on its way from `was` to `char` (`continuous`): those in between, the
   * way it rolls, or all the others once round if it stays the same; at most `passes` of them (the
   * last ones), and fewer as changes come faster.
   */
  function between(was: string, char: string, side: number, p: Pace): string[] {
    const c = st.continuous
    if (!c || !level || !isDigit(was) || !isDigit(char)) return []
    const a = was.charCodeAt(0) - 48
    const b = char.charCodeAt(0) - 48
    const steps = (side > 0 ? b - a + 10 : a - b + 10) % 10 || 10
    const way: string[] = []
    for (let k = 1; k < steps; k++) way.push(String((a + side * k + 20) % 10))
    const most = Math.round(Math.min(c.passes, way.length) * p)
    return most > 0 ? way.slice(way.length - most) : []
  }

  /** One digit flicking by on a place's way to its new one: in and out again, evenly, each in `each` ms. */
  function flick(slot: Slot, char: string, e: Effect, side: number, at: number, each: number) {
    const el = glyphEl(char)
    el.className = 'nt-glyph nt-passing'
    el.style.cssText = LEAVING_STYLE
    if (e.inkOrigin) el.style.transformOrigin = e.inkOrigin
    if (level > 0) fit(el, slot.x, slot.y)
    slot.el.append(el)
    const item: Leaving = { el, anims: [], shift: 0, against: [] }
    slot.passing.push(item)
    // Out of sight until its turn: it comes from all the way faded, part of the way off.
    const coming = play(el, frames(far(e.enter, side, PASS, level, true), REST, e.perspective)!, { duration: each, delay: at, easing: 'linear', fill: 'backwards' })
    const going = play(el, frames(REST, far(e.leave, side, PASS, level, true), e.perspective)!, { duration: each, delay: at + each, easing: 'linear', fill: 'forwards' })
    item.anims = [going, coming]
    track(coming)
    track(going, () => {
      const i = slot.passing.indexOf(item)
      if (i >= 0) slot.passing.splice(i, 1)
      el.remove()
    })
  }

  /** How far a place still has to glide in the slides it is on (worked out from their own clocks). */
  function remaining(slot: Slot) {
    let rest = 0
    for (const { anim, by } of slot.slides) {
      const progress = anim.effect?.getComputedTiming().progress
      rest += by * (1 - (typeof progress === 'number' ? progress : 1))
    }
    return rest
  }

  /** Notes where the page lays a place out, from where it is seen now: its slides still under way taken off. */
  function locate(slot: Slot, rect: DOMRect, off = 0) {
    slot.x = rect.left - remaining(slot) - off
    slot.y = rect.top
  }

  /**
   * Stops a place where the page lays it out now, for places that do not travel. What is leaving
   * it goes along (`stay` null), or stays where it was seen: `stay` px from the middle of the place
   * there, and as far as the place still had to glide.
   */
  function hold(slot: Slot, stay: number | null) {
    const rest = stay === null ? 0 : remaining(slot)
    unslide(slot)
    if (stay !== null) {
      for (const item of slot.leaving) {
        item.shift += stay + rest
        offset(item)
      }
    }
    slot.dx = slot.dmid = 0
  }

  /**
   * `shift: 'replace'`: a glyph that would travel does not. It leaves where it stood and comes in
   * anew where its place is now, as a glyph that changed would.
   */
  function replace(slot: Slot, e: Effect, side: number, leaveDelay: number, enterDelay: number, p: Pace) {
    while (slot.passing.length) drop(slot.passing, slot.passing[0]!)
    const from = lookNow(slot)
    for (const run of slot.rolling) run.anim.cancel()
    slot.rolling = []
    hurry(slot.leaving, st.hurry)
    const old = slot.glyph
    old.className = 'nt-glyph nt-leaving'
    old.style.cssText = LEAVING_STYLE
    const fresh = glyphEl(slot.char)
    slot.el.append(fresh)
    slot.glyph = fresh
    const item: Leaving = { el: old, anims: [], shift: 0, against: [] }
    slot.leaving.push(item)
    hold(slot, slot.dmid)
    trim(slot.leaving, level > 1 ? st.maxLeaving : 1)
    if (slot.leaving.includes(item)) {
      if (level > 0) fit(old, slot.x + item.shift, slot.y)
      leave(item, slot.leaving, old, from, e, side, leaveDelay, p)
    }
    enter(slot, e, side, enterDelay, p)
  }

  /** Which edge of the figure holds still while its width eases: as set, or as the line it stands in is aligned. */
  function anchorOf(): 'left' | 'right' | 'center' {
    const a = st.anchor
    if (a === 'left' || a === 'right' || a === 'center') return a
    const style = getComputedStyle(root)
    let edge: string = a
    if (a === 'auto') {
      const align = style.textAlign
      if (align.includes('center')) return 'center'
      if (align.includes('right')) return 'right'
      if (align.includes('left')) return 'left'
      edge = align === 'end' ? 'end' : 'start'
    }
    return (edge === 'end') !== (style.direction === 'rtl') ? 'right' : 'left'
  }

  const job: Job = {
    measure(now) {
      mode = IDLE
      if (!next) return
      st = settings(next.reduced)
      level = levelOf(st)
      // The change waits its turn; the latest text is the one shown when it comes.
      if (now - lastChange < (level ? st.interval : Math.max(st.interval, LOW_INTERVAL))) {
        queue.add(job)
        wake()
        return
      }
      const parsed = read(next.text, next.decimal)
      const regroup = regrouped(shown, parsed)
      shownDecimal = next.decimal
      dir = directionOf(shown, parsed, shownValue, next.value)
      previousText = shownText
      shown = parsed
      shownText = next.text
      shownValue = next.value
      next = null
      // A fast run of changes (a dragged slider) quickens every place; a place that keeps changing
      // on its own quickens too, while one that has been still for a while gets the whole roll.
      const r = st.rapid
      lastGap = now - lastChange
      pace = r ? paceOf(lastGap * r.span, r) : 1
      lastChange = now
      if (!(visible || st.offscreen) || !root.isConnected) {
        mode = AT_ONCE
        measureKerning(parsed.glyphs)
        return
      }

      stamp++
      order = []
      swaps = []
      added = []
      gone = []
      if (regroup) {
        // Morphing, the words go on; only the digits are new.
        if (morphs()) for (const slot of slots) slot.kind !== 'text' && byKey.get(slot.key) === slot && byKey.delete(slot.key)
        else byKey.clear()
      }
      // Places are counted from the right, where a number's ones are.
      const glyphs = parsed.glyphs
      const count = glyphs.length
      // Which glyphs are new or changed, and which roll along with them though they stayed (`roll`).
      const found = glyphs.map(g => byKey.get(g.key))
      const differs = glyphs.map((g, i) => !found[i] || found[i]!.char !== g.char || !!anew?.has(g.key))
      const along = alongside(glyphs, found, differs)
      for (let i = 0; i < count; i++) {
        const g = glyphs[i]!
        const place = count - 1 - i
        let slot = found[i]
        if (!slot) {
          byKey.set(g.key, slot = slotOf(g))
          slot.changed = now
          slot.born = stamp
          added.push({ slot, place, index: i })
        }
        else if (differs[i] || along.has(i)) {
          const own = r ? Math.min(pace, paceOf(now - slot.changed, r)) : 1
          swaps.push({ slot, char: g.char, was: slot.char, kind: g.kind, from: REST, place, index: i, pace: own, quick: !level && own < QUICK_PACE, width: 0 })
          slot.changed = now
        }
        slot.seen = stamp
        order.push(slot)
      }
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!
        if (slot.seen === stamp) continue
        if (byKey.get(slot.key) === slot) byKey.delete(slot.key)
        gone.push({ slot, was: slot.char, from: REST, place: slots.length - 1 - i, index: i })
      }

      // A place that changes while it is still gliding stops where the page lays it out, and its
      // old glyph is to stay where it is seen: that takes measuring, like places that come and go.
      const midSlide = st.inPlace && swaps.some(s => s.slot.slides.length > 0)
      // A letter that changes changes the kerning beside it too: that is measured as well.
      const letters = swaps.some(s => s.kind === 'text' || s.slot.kind === 'text')
      mode = added.length || gone.length || midSlide || letters ? PLACES : SWAPS
      // The pairs of letters the new text has, kerned as the font kerns them.
      if (mode === PLACES) measureKerning(parsed.glyphs)
      // Digits of one width changing among themselves move nothing: there is nothing to measure.
      trusted = mode === SWAPS && steady && swaps.every(s => isDigit(s.was) && isDigit(s.char))
      reads = mode === PLACES || (level > 0 && !trusted && !!(st.slide || st.width))
      if (mode === PLACES) {
        // Places come or go: where everything stands is measured, slides under way included.
        const lineBefore = line.getBoundingClientRect()
        widthBefore = lineBefore.width
        topBefore = lineBefore.top
        for (const slot of order) {
          if (slot.born === stamp) continue
          const rect = slot.el.getBoundingClientRect()
          slot.left = rect.left
          slot.mid = rect.left + rect.width / 2
          slot.measured = stamp
        }
        for (const g of gone) g.rect = g.slot.el.getBoundingClientRect()
      }
      else if (reads) {
        // Characters only: all that can change is the width of their places, and that is known
        // from the last time unless the figure has changed size since.
        for (const s of swaps) {
          if (!(s.slot.width >= 0)) s.slot.width = s.slot.el.getBoundingClientRect().width
          s.width = s.slot.width
        }
      }
      else if (level > 0 && pixel()) {
        // Nothing moves, so nothing is measured but where the places that roll stand: their
        // glyphs' boxes are put on whole pixels there (`fit`).
        for (const s of swaps) if (!s.quick) locate(s.slot, s.slot.el.getBoundingClientRect())
      }
      for (const s of swaps) {
        if (s.quick) continue
        // A place whose new glyph still waits its turn when the next change comes still shows what
        // was there: that keeps standing until the newest glyph comes, so no place goes blank.
        const slot = s.slot
        if (waiting(slot.rolling.map(run => run.anim))) {
          s.unseen = true
          const last = slot.leaving[slot.leaving.length - 1]
          if (last && waiting(last.anims)) {
            s.standing = last
            s.from = last.from ?? REST
          }
          continue
        }
        s.from = lookNow(slot)
        if (st.carry && slot.rolling.length && s.from.opacity < CARRY_BELOW) s.carry = true
      }
      for (const g of gone) g.from = lookNow(g.slot)
      leaves = gone.length > 0 || swaps.some(s => !s.quick)
      phase = phasesOf(dir > 0 ? st.up : st.down)
      widthMoves = false
      if (reads && st.width && level > 0) edge = anchorOf()
      // A place counting its way takes longer: the frames are timed for that long too.
      const passing = st.continuous ? st.continuous.passes * st.continuous.each : 0
      if (st.quality === 'auto') touch(now + (dir > 0 ? st.up : st.down).duration + st.stagger.max + Math.max(phase.leave, phase.shift, phase.enter) + passing)
    },
    mutate() {
      if (!mode) return
      labelText.data = shownText
      if (mode === AT_ONCE) {
        settle(shown)
        return
      }
      const r = st.rapid
      for (const s of swaps) {
        const slot = s.slot
        // Digits still flicking by on the way to the last change go: the next one takes over.
        while (slot.passing.length) drop(slot.passing, slot.passing[0]!)
        if (s.quick) {
          write(slot, s.char, s.kind)
          continue
        }
        const old = slot.glyph
        for (const run of slot.rolling) run.anim.cancel()
        slot.rolling = []
        if (st.inPlace && slot.slides.length) unslide(slot)
        if (s.unseen) {
          // Never seen, so it goes at once; what stands in the place waits for the new glyph.
          old.remove()
          if (s.standing) {
            for (const anim of s.standing.anims) anim.cancel()
            s.standing.anims = []
          }
          s.old = s.standing
        }
        else if (s.carry) {
          // Still coming in: the new character takes its place and look, and comes on from there.
          old.remove()
          s.old = undefined
        }
        else {
          hurry(slot.leaving, st.hurry)
          old.className = 'nt-glyph nt-leaving'
          old.style.cssText = LEAVING_STYLE
        }
        const fresh = glyphEl(s.char)
        slot.el.append(fresh)
        slot.glyph = fresh
        slot.char = s.char
        if (slot.kind !== s.kind) {
          slot.kind = s.kind
          slot.el.className = `nt-slot nt-${s.kind}`
        }
        if (!reads && !trusted) slot.width = NaN
        if (s.unseen || s.carry) continue
        slot.leaving.push(s.old = { el: old, anims: [], shift: 0, against: [] })
        // A lighter weight keeps fewer glyphs in the air: two, one where the place keeps changing, or one.
        const most = Math.round(r ? mix(r.maxLeaving, st.maxLeaving, s.pace) : st.maxLeaving)
        trim(slot.leaving, level > 1 ? most : level && s.pace >= QUICK_PACE ? Math.min(most, 2) : 1)
      }
      if (mode === SWAPS) return
      hurry(fading, st.hurry)
      for (const g of gone) {
        // It stays where it was seen, slides included, now placed by left/top.
        while (g.slot.passing.length) drop(g.slot.passing, g.slot.passing[0]!)
        unslide(g.slot)
        for (const run of g.slot.rolling) run.anim.cancel()
        g.slot.rolling = []
        g.slot.el.classList.add('nt-gone')
        g.slot.el.style.cssText = GONE_STYLE
        fading.push(g.item = { el: g.slot.el, anims: [], shift: 0, against: [] })
      }
      // Put the places in their new order, moving only the ones that are out of it; glyphs that
      // are going stay where they are, out of flow.
      let at: ChildNode | null = line.firstChild
      for (const slot of order) {
        while (at && (at as Element).classList.contains('nt-gone')) at = at.nextSibling
        if (at === slot.el) at = at.nextSibling
        else line.insertBefore(slot.el, at)
      }
      // Of those still fading from changes before, only the newest stay; all of this one's do.
      trim(fading, Math.max(MAX_GONE, gone.length))
      slots = order
      kern(slots)
    },
    size() {
      if (mode === PLACES) {
        const rect = line.getBoundingClientRect()
        widthAfter = rect.width
        leftAfter = rect.left
      }
      else if (mode === SWAPS && reads) {
        // What each place grew by moves everything after it.
        let grew = 0
        for (const s of swaps) {
          const rect = s.slot.el.getBoundingClientRect()
          const width = rect.width
          locate(s.slot, rect)
          const by = width - s.width
          s.slot.width = width
          if (Math.abs(by) > 0.1) {
            s.slot.grew = by
            grew += by
            shifted = true
            if (isDigit(s.was) && isDigit(s.char)) steady = false
          }
          else if (s.was !== s.char && (s.was === '1' || s.char === '1') && isDigit(s.was) && isDigit(s.char)) {
            steady = true
          }
        }
        widthBefore = 0
        widthAfter = grew
        if (shifted) {
          let before = 0
          for (const slot of slots) {
            slot.dx = -before
            slot.dmid = slot.dx - slot.grew / 2
            before += slot.grew
            slot.grew = 0
          }
        }
      }
    },
    fit() {
      if (mode < SWAPS) return
      // Unmeasured, the width is taken to be what it was; were it not, the figure's size would tell.
      if (!reads) return
      // The room it took before stays, as a margin on top of any still running, and eases away;
      // set now, so the glyphs are measured where they start from.
      const dw = widthBefore - widthAfter
      lineWidth = mode === PLACES ? widthAfter : lineWidth - dw
      if (st.width && level > 0 && Math.abs(dw) > 0.1) {
        // Held on the side away from the edge that stays: what stands on that side glides along.
        const sides = edge === 'right' ? ['marginLeft'] : edge === 'center' ? ['marginLeft', 'marginRight'] : ['marginRight']
        const by = edge === 'center' ? dw / 2 : dw
        const at = (px: number): Keyframe => Object.fromEntries(sides.map(side => [side, `${px}px`]))
        track(play(root, [at(by), at(0)], { duration: st.width.duration, easing: st.width.easing, delay: phase.shift, fill: 'backwards', composite: 'add' }))
        widthMoves = true
      }
    },
    place() {
      if (mode !== PLACES) return
      const lineNow = gone.length || widthMoves ? line.getBoundingClientRect() : undefined
      if (gone.length) lineAfter = lineNow
      // The margin the width eases on moves the line for as long as it lasts, or does not: that
      // is up to how the line the figure stands in is aligned, so it is measured.
      const nudge = widthMoves ? lineNow!.left - leftAfter : 0
      for (const slot of slots) {
        const rect = slot.el.getBoundingClientRect()
        slot.width = rect.width
        locate(slot, rect, nudge)
        if (slot.measured !== stamp) continue
        // Both measurements include the slides still running, so this is only the new shift;
        // added on top, it leaves those slides to finish on their own time.
        slot.dx = slot.left - rect.left
        slot.dmid = slot.mid - (rect.left + rect.width / 2)
        if (Math.abs(slot.dx) > 0.1 || Math.abs(slot.dmid) > 0.1) shifted = true
      }
    },
    animate() {
      if (mode < SWAPS) {
        if (mode === AT_ONCE) {
          changed(false)
          rest()
        }
        return
      }
      const base = dir > 0 ? st.up : st.down
      const count = slots.length
      const effectFor = (type: NumericTextGlyphChange['type'], slot: Slot, from: string, to: string, index: number, place: number, p: Pace) => {
        if (!base.each) return base
        const own = base.each({ type, key: slot.key, kind: slot.kind, from, to, index, place, count, direction: dir, pace: p, text: shownText, previous: previousText })
        return own ? finish(effectOf(own, dir, { ...base, each: undefined })) : base
      }
      const sideOf = (e: Effect) => (e.direction === 'up' ? 1 : e.direction === 'down' ? -1 : e.direction === 'reverse' ? -dir : dir)

      // Glyphs that stayed but whose place shifted: they glide, jump or come in anew (`shift`).
      const changedSlots = new Set<Slot>([...swaps.map(c => c.slot), ...added.map(c => c.slot)])
      const shiftOf = (slot: Slot, index: number, was: string): NumericTextShift => {
        const by = -slot.dx
        const given = typeof st.shift === 'function'
          ? st.shift({ key: slot.key, kind: slot.kind, char: slot.char, was, index, place: count - 1 - index, count, by, text: shownText, previous: previousText }) ?? 'slide'
          : st.shift
        return given === 'slide' && !st.slide ? 'jump' : given
      }
      const moved = (slot: Slot) => Math.abs(slot.dx) > 0.1 || Math.abs(slot.dmid) > 0.1
      const replaced: Array<{ slot: Slot, place: number, index: number }> = []
      slots.forEach((slot, index) => {
        if (changedSlots.has(slot) || !moved(slot)) return
        const how = shiftOf(slot, index, slot.char)
        if (how === 'replace') replaced.push({ slot, place: count - 1 - index, index })
        // At its new place at once; what leaves it in place stays where it was.
        else if (how === 'jump') hold(slot, st.inPlace ? slot.dx : null)
      })
      const swapShift = new Map<Swap, NumericTextShift>()
      for (const c of swaps) if (!c.quick) swapShift.set(c, moved(c.slot) ? shiftOf(c.slot, c.index, c.was) : 'slide')

      // The changed places start one after another; a long change staggers less per place, and
      // the stagger fades out as the pace quickens: a fast drag shows each value whole, at once.
      // Where a glyph is in the row is counted the way the glyphs are matched, so that one which
      // goes and one which comes share a count: from the right by place value, from the left when
      // the texts are matched from their start (the old text may be longer or shorter). Or the page
      // ranks them, glyph by glyph.
      type Change = { slot: Slot, place: number, index: number }
      const glyphOf = new Map<Change, NumericTextGlyphChange>()
      const describe = (c: Change, type: NumericTextGlyphChange['type'], from: string, to: string, p: Pace) => {
        glyphOf.set(c, { type, key: c.slot.key, kind: c.slot.kind, from, to, index: c.index, place: c.place, count, direction: dir, pace: p, text: shownText, previous: previousText })
      }
      for (const c of swaps) if (!c.quick) describe(c, 'swap', c.was, c.char, c.pace)
      for (const c of added) describe(c, 'enter', '', c.slot.char, pace)
      for (const c of gone) describe(c, 'leave', c.was, '', pace)
      for (const c of replaced) describe(c, 'replace', c.slot.char, c.slot.char, pace)
      let delayOf = (_: Change) => 0
      const from = st.stagger.from
      if (level > 0 && st.stagger.each > 0 && glyphOf.size > 1) {
        const ranked = typeof from === 'function'
        const rankOf = (c: Change) => {
          if (!ranked) return st.fromStart ? -c.index : c.place
          const rank = from(glyphOf.get(c)!)
          return Number.isFinite(rank) ? rank : 0
        }
        const ranks = new Map<Change, number>()
        for (const c of glyphOf.keys()) ranks.set(c, rankOf(c))
        const order = [...new Set(ranks.values())].sort((a, b) => a - b)
        if (order.length > 1) {
          // Values that come faster than the stagger spreads: it spreads over half the time between
          // them, so every place has begun to change before the next value comes.
          const step = Math.min(st.stagger.each, st.stagger.max / (order.length - 1), lastGap / 2 / (order.length - 1)) * pace
          const named = from === 'left' ? 'start' : from === 'right' ? 'end' : from
          const wait = typeof named === 'function' ? new Map(order.map((rank, i) => [rank, i])) : waits(order, named)
          delayOf = c => (wait.get(ranks.get(c)!) ?? 0) * step
        }
      }

      // The glyphs shift first: the rest waits for that, if anything shifts at all.
      if (st.sequence === 'shift-first' && !widthMoves) {
        const swapOf = new Map(swaps.map(c => [c.slot, c]))
        const glides = !!st.slide && slots.some((slot) => {
          if (Math.abs(slot.dx) <= 0.1 && Math.abs(slot.dmid - slot.dx) <= 0.1) return false
          if (replaced.some(r => r.slot === slot)) return false
          const swap = swapOf.get(slot)
          return !swap || (!st.inPlace && swapShift.get(swap) === 'slide')
        })
        if (!glides) phase.leave = phase.enter = 0
      }

      for (const s of swaps) {
        if (s.quick) continue
        const slot = s.slot
        const old = s.old
        const e = effectFor('swap', slot, s.was, s.char, s.index, s.place, s.pace)
        if (e.duration <= 0) {
          if (old) drop(slot.leaving, old)
          continue
        }
        const delay = delayOf(s) + e.delay
        // A digit rolls the way the value went, or the way it went itself (`direction: 'digit'`).
        const side = e.direction === 'digit' && isDigit(s.was) && isDigit(s.char) && s.was !== s.char ? (s.char > s.was ? 1 : -1) : sideOf(e)
        const how = swapShift.get(s) ?? 'slide'
        if (st.inPlace || how === 'replace') {
          // Its place jumps to where the new glyph will stand; what is leaving it is put back
          // where it stood, and stays there.
          if (st.inPlace) {
            if (Math.abs(slot.dmid) > 0.1) {
              for (const item of slot.leaving) {
                item.shift += slot.dmid
                offset(item)
              }
            }
            slot.dx = 0
          }
          else {
            hold(slot, slot.dmid)
          }
        }
        else if (how === 'jump') {
          hold(slot, null)
        }
        // Counting its way, the old digit is off at once, the ones in between flick by right behind
        // it, and the new one comes in last and settles: one run with no gap, which starts when the
        // old glyphs go and ends no sooner than the new ones come.
        const way = s.carry ? [] : between(s.was, s.char, side, s.pace)
        const each = st.continuous?.each ?? 0
        const going = delay + phase.leave
        if (old && slot.leaving.includes(old)) {
          if (level > 0) fit(old.el, slot.x + old.shift, slot.y)
          leave(old, slot.leaving, old.el, s.from, e, side, going, s.pace, way.length ? each : 0)
        }
        way.forEach((digit, k) => flick(slot, digit, e, side, going + k * each, each))
        const coming = way.length ? Math.max(going + way.length * each, delay + phase.enter) : delay + phase.enter
        enter(slot, e, side, coming, s.pace, s.carry ? carried(s.from, e, side) : undefined)
        // The place took the width of its new glyph, and what leaves it sits over the middle of
        // that: it glides there from the middle of the place as it was, along with the place.
        const off = slot.dmid - slot.dx
        if (!st.inPlace && how === 'slide' && st.slide && Math.abs(off) > 0.1) {
          for (const item of slot.leaving) {
            const glide = play(item.el, [{ translate: `${off}px 0px` }, { translate: '0px 0px' }], { duration: st.slide.duration, easing: st.slide.easing, delay: phase.shift, fill: 'backwards', composite: 'add' })
            item.against.push({ anim: track(glide), by: off })
          }
        }
      }
      for (const r of replaced) {
        const e = effectFor('replace', r.slot, r.slot.char, r.slot.char, r.index, r.place, pace)
        if (e.duration <= 0) hold(r.slot, null)
        else replace(r.slot, e, sideOf(e), delayOf(r) + e.delay + phase.leave, delayOf(r) + e.delay + phase.enter, pace)
      }
      for (const a of added) {
        const e = effectFor('enter', a.slot, '', a.slot.char, a.index, a.place, pace)
        if (e.duration > 0) enter(a.slot, e, sideOf(e), delayOf(a) + e.delay + phase.enter, pace)
      }
      for (const g of gone) {
        const item = g.item!
        if (!fading.includes(item)) continue
        const el = g.slot.el
        // Sideways it stays where it was seen. Up and down it keeps its place in the line, so
        // that it goes along, like every other glyph, if the page moves the line.
        el.style.left = `${g.rect!.left - lineAfter!.left}px`
        el.style.top = `${g.rect!.top - topBefore}px`
        const e = effectFor('leave', g.slot, g.was, '', g.index, g.place, pace)
        if (e.duration <= 0) {
          drop(fading, item)
          continue
        }
        if (level > 0) fit(g.slot.glyph, g.rect!.left, g.rect!.top)
        leave(item, fading, g.slot.glyph, g.from, e, sideOf(e), delayOf(g) + e.delay + phase.leave, pace)
      }
      if (shifted) {
        for (const slot of slots) {
          if (st.slide && Math.abs(slot.dx) > 0.1) slide(slot, slot.dx, st.slide, phase.shift)
          slot.dx = slot.dmid = 0
        }
        shifted = false
      }

      order = []
      swaps = []
      added = []
      gone = []
      lineAfter = undefined
      changed(true)
      if (!live.size) rest()
    },
    fail() {
      // Whatever went wrong half-way: the text is put there plainly, so the figure is whole again.
      mode = IDLE
      shifted = false
      order = []
      swaps = []
      added = []
      gone = []
      try {
        halt()
        byKey.clear()
        slots = []
        line.replaceChildren()
        settle(shown)
        labelText.data = shownText
      }
      catch { /* nothing more to try */ }
    },
  }

  style()
  // An element that was a figure before (taken over a second time) holds its text twice: once as
  // glyphs, once for screen readers. The second is the text.
  const initial = root.querySelector(':scope > .nt-label')?.textContent ?? root.textContent ?? ''
  if (initial) {
    const locale = config().locale ?? langOf(root)
    setNow(initial, config().decimal ?? (locale ? decimalMark(locale) : '.'), undefined, true)
  }
  observe(root, (seen) => { visible = seen }, (width) => {
    // The figure is not as wide as this change left it: its font or its size changed, and the
    // widths remembered may not hold any more.
    if (Math.abs(width - lineWidth) <= 0.5) return
    lineWidth = width
    steady = false
    for (const slot of slots) slot.width = NaN
    if (kerns !== undefined) rekern()
  })
  const kernRef = typeof WeakRef === 'function' ? new WeakRef(rekern) : undefined
  if (kernRef) kerners.add(kernRef)

  return {
    show(content, { value, animate } = {}) {
      const c = config()
      realign()
      const isNumber = typeof content === 'number'
      const locale = c.locale ?? langOf(root)
      // A number is written by Intl, so its mark is Intl's; a text without a known language is read with ".".
      const decimal = c.decimal ?? (isNumber || locale ? decimalMark(locale) : '.')
      const text = isNumber ? formatNumericText(content, locale, c.format) : content
      const to = value ?? (isNumber ? content : undefined)
      const reduced = c.respectReducedMotion !== false && prefersReducedMotion()
      const still = animate === false || !slots.length || (reduced && c.reducedMotion === undefined)
      if (still) return setNow(text, decimal, to)
      if (!next && text === shownText) {
        shownValue = to
        return
      }
      next = { text, value: to, decimal, reduced }
      queue.add(job)
      wake()
    },
    configure(options) {
      if ('tabular' in options && options.tabular !== own.tabular) steady = false
      own = { ...own, ...options }
      merged = undefined
      kerns = undefined
      kerning.clear()
      style()
      realign()
    },
    get text() {
      return next?.text ?? shownText
    },
    get quality() {
      return LEVELS[levelOf(settings(false))]!
    },
    get animating() {
      return live.size > 0 || !!next
    },
    destroy() {
      queue.delete(job)
      next = null
      unobserve(root)
      if (kernRef) kerners.delete(kernRef)
    },
  }
}
