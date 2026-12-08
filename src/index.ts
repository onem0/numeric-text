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
// (and nothing pops away). The roll also keeps pace with the changes, so that every value can be
// read: when values come faster than a roll takes to become legible, the whole roll (its stagger,
// its springs, the glyphs leaving) is sped up until each value is legible at least half of the
// time before the next one comes. A place that changes again soon after its last roll also
// travels less, and the new glyph starts partly there. A change after a pause gets the whole roll
// again. The slides and the width are additive: each change adds only its own shift on top of the
// ones still running, so a slider moving on never restarts a rearrangement that is under way.
// (The width moves as a margin, which may be negative while the figure grows; a width may not.)
//
// Built for slow devices too. A change that only swaps characters reads nothing from the page
// before it writes: where a glyph is in its roll is worked out from the animation's own clock, the
// animations are kept track of here instead of asked for, and the widths of the places are
// remembered until the figure's size says they changed. Once the digits have shown to be of one
// width, a digit ticking over is not measured at all, so it costs the page one layout, the one it
// needed anyway, at the time the page would have done it. A figure out of sight swaps without rolling. And the roll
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
 * (`amount`), so the new glyph comes in partly there already rather than going blank. `gap` and
 * `calmGap` are the gaps between changes that roll rapidly and that get the whole roll ("auto":
 * as long as a roll takes to become legible, twice over); while the whole figure changes `span`
 * times faster than a calm pace, every place rolls quickly. A rapidly changing place lets
 * `maxLeaving` glyphs leave at once.
 */
const RAPID: { gap: number, calmGap: number | 'auto', span: number, duration: number, leaveDuration: number, amount: number, maxLeaving: number } = {
  gap: 80, calmGap: 'auto', span: 4, duration: 220, leaveDuration: 110, amount: 0.5, maxLeaving: 2,
}
/** How far a place travels is eased by its own pace between `gap` and this, when `calmGap` is "auto". */
const PACE_CALM_MS = 450
/**
 * Values that come fast stay legible at least this share of the time. A roll counts as legible
 * once it is this far through the longest of its parts that blur, fade or shrink the glyph (the
 * way only half as much: a glyph that is nearly there reads, even while it swings).
 */
const LEGIBLE = 0.5
const LEGIBLE_AT = 0.5
/** A roll that would have to become legible in less than two frames is not seen as one: the glyph is swapped. */
const SWAP_BELOW_MS = 34
/** How much faster glyphs already leaving go once another follows them; how many are kept at most. */
const HURRY = 3
const MAX_LEAVING = 4
const MAX_GONE = 12
/** The least time between two changes shown: every frame up to 100 Hz, every other one beyond. */
const INTERVAL = 10
/** At the lightest weight: every other frame at 60 Hz, and a place this rapid swaps without rolling. */
const LOW_INTERVAL = 30
const QUICK_PACE = 0.5
/** The curve where CSS `linear()` is missing. */
const EASE_OUT = 'cubic-bezier(.2,.7,.2,1)'

/** Digits with the marks that group them: . , ' ’ and the no-break, narrow no-break and thin spaces. */
const NUMBER = /\d+(?:[.,'’\u00A0\u202F\u2009]\d+)*/g

const SLOT_STYLE = 'position:relative;display:inline-block'
const GLYPH_STYLE = 'display:inline-block'
/**
 * A digit on its way out sits over the middle of its place while the new one comes in. As a flex
 * line it stays centred where the place is narrower than it (a digit giving way to a comma);
 * centred text would stick out to one side there.
 */
const LEAVING_STYLE = 'display:flex;justify-content:center;position:absolute;top:0;left:0;right:0;pointer-events:none'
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
  /** Its place holds another character now, it is new, or it goes. */
  type: 'swap' | 'enter' | 'leave'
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
  /** Which way glyphs roll: by the value ("auto"), always the way of a rising or a falling one, or against it. */
  direction?: 'auto' | 'up' | 'down' | 'reverse'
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
  direction: 'auto' | 'up' | 'down' | 'reverse'
  /** The parts with a time of their own, each with its duration and its easing as CSS. */
  enterTracks: Partial<Record<keyof NumericTextTracks, { duration: number, easing: string }>>
  leaveTracks: Partial<Record<keyof NumericTextTracks, { duration: number, easing: string }>>
}

/** Where a change starts rolling: at the last place, the first, the middle, both ends, or anywhere. */
export type NumericTextStaggerFrom = 'end' | 'start' | 'center' | 'edges' | 'random'

export interface NumericTextRapidOptions {
  /**
   * Changes this close together (ms) roll at the quickest, and from `calmGap` apart get the whole
   * roll. Below `calmGap` every roll is sped up so that each value is legible at least half of
   * the time before the next one comes. "auto" (the default): twice as long as the roll takes
   * to become legible.
   */
  gap?: number
  calmGap?: number | 'auto'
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
  /** "all" rolls every glyph on every change, not only the ones that changed. */
  roll?: 'changed' | 'all'
  /**
   * Which glyph of the new text takes the place of which of the old. "place" (the default) goes
   * by place value: ones stay ones. "start" counts from the first character, "end" from the last;
   * with all three a glyph that is the same in its place holds still. "edges" keeps only what the
   * two texts share at their start and at their end and rolls everything between anew, glyph for
   * glyph from the left, even a character that happens to be the same: SwiftUI's way.
   */
  align?: 'place' | 'start' | 'end' | 'edges'
  /**
   * When the text gets wider or narrower: `true` lets a glyph that leaves stay where it stood
   * while its successor comes in where it will stand. By default both slide there together.
   */
  leaveInPlace?: boolean
  /** How the other glyphs glide to their new places; `false` lets them jump. */
  slide?: boolean | NumericTextTiming
  /** How the figure's width follows, so what stands beside it glides along; `false` lets it jump. */
  width?: boolean | NumericTextTiming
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
 * What runs on a track of its own (`apart`) is left out; null when nothing is left.
 */
function frames(a: Look, b: Look, perspective: number, apart: Tracks = NO_TRACKS): Keyframe[] | null {
  const move = !apart.move && (a.x || a.y || b.x || b.y)
  const turnX = a.rotateX || b.rotateX
  const turnY = a.rotateY || b.rotateY
  const turn = a.rotate || b.rotate
  const size = !apart.scale && (a.scale !== 1 || b.scale !== 1)
  const soft = !apart.blur && (a.blur > 0 || b.blur > 0)
  if (apart.opacity && !move && !turnX && !turnY && !turn && !size && !soft && !a.css && !b.css) return null
  const shot = (look: Look): Keyframe => {
    let transform = perspective && (turnX || turnY) ? `perspective(${round(perspective)}em) ` : ''
    if (move) transform += `translate(${round(look.x)}em,${round(look.y)}em) `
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

const curves = new Map<number, string>()

/**
 * A spring as a CSS `linear()` curve: without bounce it is SwiftUI's `.smooth`, with it the
 * figure overshoots and swings back. It is stiff enough to have come to rest when the time is up.
 */
function springCurve(bounce: number): string {
  const b = Math.min(0.9, Math.max(0, bounce || 0))
  let curve = curves.get(b)
  if (curve) return curve
  if (typeof CSS === 'undefined' || !CSS.supports('transition-timing-function', 'linear(0, 1)')) {
    curve = b ? `cubic-bezier(.3,${round(1.2 + b)},.4,1)` : EASE_OUT
  }
  else {
    const damping = 1 - b
    const k = 2 * Math.PI * Math.max(1.2, 1 / (1.185 * damping))
    const swing = k * Math.sqrt(1 - damping * damping)
    const steps = 30 + Math.ceil(b * 60)
    const points: number[] = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = b
        ? 1 - Math.exp(-damping * k * t) * (Math.cos(swing * t) + (damping * k / swing) * Math.sin(swing * t))
        : 1 - (1 + k * t) * Math.exp(-k * t)
      points.push(i === steps ? 1 : round(x))
    }
    curve = `linear(${points.join(', ')})`
  }
  if (curves.size > 40) curves.clear()
  curves.set(b, curve)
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
  direction: 'auto' | 'up' | 'down' | 'reverse'
  each?: NumericTextEffectOptions['each']
  /** The parts with a time of their own, as given. */
  enterTracks: NumericTextTracks
  leaveTracks: NumericTextTracks
  /** The easings as CSS and the tracks with their times, once nothing is left open. */
  curve: string
  leaveCurve: string
  coming: Tracks
  going: Tracks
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

function finish(e: Effect): Effect {
  e.curve = e.easing ?? springCurve(e.bounce)
  e.leaveCurve = e.leaveEasing ?? e.easing ?? springCurve(0)
  e.coming = tracksOf(e.enterTracks, e.duration, e.curve)
  e.going = tracksOf(e.leaveTracks, e.leaveDuration, e.leaveCurve)
  return e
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
  all: boolean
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
 * 158 ms in all; changes 450 ms apart or more get the whole roll (faster ones are sped up so they
 * stay legible); and the width jumps. Use it whole or spread it:
 * `createNumericText(el, { ...numericTextSwiftUI, locale: 'de' })`.
 */
export const numericTextSwiftUI: NumericTextOptions = {
  effect: 'swiftui',
  align: 'edges',
  leaveInPlace: true,
  stagger: { each: 120, max: 158, from: 'start' },
  slide: { duration: 560 },
  width: false,
  rapid: { calmGap: 450 },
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
    all: o.roll === 'all',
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
  const calm = typeof rapid.calmGap === 'number' ? rapid.calmGap : PACE_CALM_MS
  const t = Math.min(1, Math.max(0, (gap - rapid.gap) / Math.max(1, calm - rapid.gap)))
  return t * t * (3 - 2 * t)
}

/** How long after it starts a roll of this effect becomes legible, before any stagger. */
function legibleSpan(e: Effect): number {
  const c = e.coming
  return e.delay + LEGIBLE_AT * Math.max(e.duration, c.opacity?.duration ?? 0, c.blur?.duration ?? 0, c.scale?.duration ?? 0, (c.move?.duration ?? 0) / 2)
}

/**
 * How much of its time a roll gets when it comes `gap` ms after the last change and takes
 * `legibleIn` ms to become legible: 1 from the calm gap on; below half of it, just enough that the
 * value is legible at least `LEGIBLE` of the time before the next one; eased between the two.
 */
function tempoOf(gap: number, rapid: Rapid, legibleIn: number): number {
  if (!(legibleIn > 0)) return 1
  const calm = typeof rapid.calmGap === 'number' ? rapid.calmGap : legibleIn / (1 - LEGIBLE)
  if (!(gap < calm)) return 1
  const legible = Math.min(1, ((1 - LEGIBLE) * gap) / legibleIn)
  const low = calm / 2
  if (gap <= low) return legible
  const t = (gap - low) / (calm - low)
  return legible + (1 - legible) * t * t * (3 - 2 * t)
}

/**
 * The order the changed places start in: for each place, how many steps of the stagger it waits.
 * The places come sorted from the last to the first.
 */
function waits(places: number[], from: NumericTextStaggerFrom): Map<number, number> {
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
    const chars = [...part.text]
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
interface Leaving { el: HTMLElement, anims: Animation[], shift: number, against: Array<{ anim: Animation, by: number }> }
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
  /** The slides it is on, to its place of now. */
  slides: Animation[]
  /** Its width as last measured; NaN when that may no longer hold. */
  width: number
  /** The change that last found it in the text, made it, and measured where it stood. */
  seen: number
  born: number
  measured: number
  left: number
  mid: number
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
    key: g.key, char: g.char, kind: g.kind, el, glyph, changed: -Infinity, rolling: [], from: REST, leaving: [], slides: [],
    width: NaN, seen: 0, born: 0, measured: 0, left: 0, mid: 0, dx: 0, dmid: 0, grew: 0,
  }
}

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
 */
function roll(el: Element, a: Look, b: Look, perspective: number, tracks: Tracks, main: Timing, speed: number, delay: number, fill: FillMode): Run[] {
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
  const rest = frames(a, b, perspective, tracks)
  if (rest) add(rest, main, '')
  if (tracks === NO_TRACKS) return runs
  if (tracks.move && (a.x || a.y || b.x || b.y)) {
    add([{ translate: `${round(a.x)}em ${round(a.y)}em` }, { translate: `${round(b.x)}em ${round(b.y)}em` }], tracks.move, 'move')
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

interface Swap { slot: Slot, char: string, was: string, kind: NumericTextGlyphKind, from: Look, place: number, index: number, pace: Pace, quick: boolean, width: number, old?: Leaving }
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
  let pace: Pace = 1
  /** How much of its time this change's roll gets: 1, or less when values come too fast to read. */
  let tempo = 1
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
  /** The way the glyphs on the page are keyed; when the options say another, they are laid out anew. */
  let aligned = config().align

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
    return parsed
  }
  /**
   * Matched another way (by an option of its own or one for the whole page), the places are other
   * places: the text is laid out anew, as it stands.
   */
  function realign() {
    const align = config().align
    if (align === aligned) return
    aligned = align
    if (!slots.length) return
    byKey.clear()
    const was = slots
    slots = []
    for (const slot of was) for (const item of slot.leaving) item.el.remove()
    settle(shown = read(shownText, shownDecimal))
  }

  /** By place value, a different count of numbers ("Any" → "2:45–5:00") is another text altogether: every glyph rolls. */
  const regrouped = (from: ParsedNumericText, to: ParsedNumericText) => !config().align || config().align === 'place' ? from.numbers.length !== to.numbers.length : false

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
      slot.leaving.length = 0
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

  function enter(slot: Slot, e: Effect, side: number, delay: number, p: Pace) {
    const r = st.rapid
    const from = far(e.enter, side, r ? mix(r.amount, 1, p) : 1, level, false)
    if (e.origin) slot.glyph.style.transformOrigin = e.origin
    // A place that keeps changing rolls shorter, and values that come fast roll as fast as it takes
    // to read them; every part of the roll alike.
    const speed = Math.min(tempo, r && e.duration > 0 ? mix(Math.min(r.duration, e.duration), e.duration, p) / e.duration : 1)
    slot.from = from
    slot.rolling = roll(slot.glyph, from, REST, e.perspective, e.coming, { duration: e.duration, easing: e.curve }, speed, delay, 'backwards')
    for (const run of slot.rolling) track(run.anim)
  }

  /** Lets `el` leave from the look it has; when it is gone, `item` comes off its list and the page. */
  function leave(item: Leaving, list: Leaving[], el: HTMLElement, from: Look, e: Effect, side: number, delay: number, p: Pace) {
    const r = st.rapid
    const to = far(e.leave, side, r ? mix(r.amount, 1, p) : 1, level, true)
    if (e.origin) el.style.transformOrigin = e.origin
    const speed = Math.min(tempo, r && e.leaveDuration > 0 ? mix(Math.min(r.leaveDuration, e.leaveDuration), e.leaveDuration, p) / e.leaveDuration : 1)
    const runs = roll(el, from, to, e.perspective, e.going, { duration: e.leaveDuration, easing: e.leaveCurve }, speed, delay, 'both')
    item.anims = runs.map(run => run.anim)
    // It goes when the last of them is over.
    runs.forEach((run, i) => track(run.anim, i ? undefined : () => {
      const at = list.indexOf(item)
      if (at >= 0) list.splice(at, 1)
      item.el.remove()
    }))
  }

  /** Lets a place glide to where it belongs now, from `dx` away. */
  function slide(slot: Slot, dx: number, timing: Timing) {
    const anim = play(slot.el, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: timing.duration * tempo, easing: timing.easing, composite: 'add' })
    slot.slides.push(anim)
    track(anim)
    const over = () => {
      const i = slot.slides.indexOf(anim)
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
        item.against.push({ anim: track(play(item.el, [{ translate: `${-dx}px 0px` }, { translate: '0px 0px' }], { duration: timing.duration * tempo, easing: timing.easing, composite: 'add' })), by: -dx })
      }
    }
  }

  /**
   * Stops a place where it is in its slides; it is then where the page lays it out. The glyphs
   * leaving it stop gliding against it and keep the distance they had from it at that moment
   * (worked out from how far each glide has come), so they stay where they are seen.
   */
  function unslide(slot: Slot) {
    for (const anim of slot.slides) anim.cancel()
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
      const gap = now - lastChange
      pace = r ? paceOf(gap * r.span, r) : 1
      tempo = 1
      lastChange = now
      if (!(visible || st.offscreen) || !root.isConnected) {
        mode = AT_ONCE
        return
      }

      stamp++
      order = []
      swaps = []
      added = []
      gone = []
      if (regroup) byKey.clear()
      // Places are counted from the right, where a number's ones are.
      const glyphs = parsed.glyphs
      const count = glyphs.length
      for (let i = 0; i < count; i++) {
        const g = glyphs[i]!
        const place = count - 1 - i
        let slot = byKey.get(g.key)
        if (!slot) {
          byKey.set(g.key, slot = slotOf(g))
          slot.changed = now
          slot.born = stamp
          added.push({ slot, place, index: i })
        }
        else if (slot.char !== g.char || st.all || anew?.has(g.key)) {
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

      // Values that come faster than this one would take to become legible: the roll is sped up.
      if (r && level > 0) {
        const changed = new Set([...swaps.filter(s => !s.quick), ...added, ...gone].map(c => (st.fromStart ? -c.index : c.place))).size
        const staggered = st.stagger.each > 0 && changed > 1 ? Math.min(st.stagger.each * (changed - 1), st.stagger.max) : 0
        const legibleIn = staggered + legibleSpan(dir > 0 ? st.up : st.down)
        tempo = tempoOf(gap, r, legibleIn)
        if (tempo * legibleIn < SWAP_BELOW_MS) for (const s of swaps) s.quick = true
      }
      // A place that changes while it is still gliding stops where the page lays it out, and its
      // old glyph is to stay where it is seen: that takes measuring, like places that come and go.
      const midSlide = st.inPlace && swaps.some(s => s.slot.slides.length > 0)
      mode = added.length || gone.length || midSlide ? PLACES : SWAPS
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
      for (const s of swaps) if (!s.quick) s.from = lookNow(s.slot)
      for (const g of gone) g.from = lookNow(g.slot)
      if (st.quality === 'auto') touch(now + (dir > 0 ? st.up : st.down).duration + st.stagger.max)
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
        if (s.quick) {
          // Swapped as it stands: a roll still bringing the last glyph in ends, and what is still
          // leaving the place clears out of the way.
          for (const run of slot.rolling) run.anim.cancel()
          slot.rolling = []
          hurry(slot.leaving, Math.max(st.hurry, 1 / tempo))
          write(slot, s.char, s.kind)
          continue
        }
        const old = slot.glyph
        for (const run of slot.rolling) run.anim.cancel()
        slot.rolling = []
        if (st.inPlace && slot.slides.length) unslide(slot)
        // What is still leaving is gone by the time the new value is to be legible.
        hurry(slot.leaving, Math.max(st.hurry, 1 / tempo))
        old.className = 'nt-glyph nt-leaving'
        old.style.cssText = LEAVING_STYLE
        const fresh = glyphEl(s.char)
        slot.el.append(fresh)
        slot.glyph = fresh
        slot.char = s.char
        if (slot.kind !== s.kind) {
          slot.kind = s.kind
          slot.el.className = `nt-slot nt-${s.kind}`
        }
        if (!reads && !trusted) slot.width = NaN
        slot.leaving.push(s.old = { el: old, anims: [], shift: 0, against: [] })
        // A lighter weight keeps fewer glyphs in the air: two, one where the place keeps changing, or
        // one; and values that come fast leave only the last one over the new.
        const most = Math.round(r ? mix(r.maxLeaving, st.maxLeaving, s.pace) : st.maxLeaving)
        trim(slot.leaving, tempo < 0.5 ? 1 : level > 1 ? most : level && s.pace >= QUICK_PACE ? Math.min(most, 2) : 1)
      }
      if (mode === SWAPS) return
      hurry(fading, Math.max(st.hurry, 1 / tempo))
      for (const g of gone) {
        // It stays where it was seen, slides included, now placed by left/top.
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
      trim(fading, MAX_GONE)
      slots = order
    },
    size() {
      if (mode === PLACES) {
        widthAfter = line.getBoundingClientRect().width
      }
      else if (mode === SWAPS && reads) {
        // What each place grew by moves everything after it.
        let grew = 0
        for (const s of swaps) {
          const width = s.slot.el.getBoundingClientRect().width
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
        track(play(root, [{ marginRight: `${dw}px` }, { marginRight: '0px' }], { duration: st.width.duration * tempo, easing: st.width.easing, composite: 'add' }))
      }
    },
    place() {
      if (mode !== PLACES) return
      if (gone.length) lineAfter = line.getBoundingClientRect()
      for (const slot of slots) {
        const rect = slot.el.getBoundingClientRect()
        slot.width = rect.width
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

      // The changed places start one after another; a long change staggers less per place, and
      // the stagger fades out as the pace quickens: a fast drag shows each value whole, at once.
      // Where a glyph is in the row is counted the way the glyphs are matched, so that one which
      // goes and one which comes share a count: from the right by place value, from the left when
      // the texts are matched from their start (the old text may be longer or shorter).
      let step = 0
      let wait: Map<number, number> | undefined
      const fromStart = st.fromStart
      if (level > 0 && st.stagger.each > 0 && swaps.length + added.length + gone.length > 1) {
        const places = [...new Set([...swaps.filter(s => !s.quick), ...added, ...gone].map(c => (fromStart ? -c.index : c.place)))].sort((a, b) => a - b)
        if (places.length > 1) {
          step = Math.min(st.stagger.each, st.stagger.max / (places.length - 1)) * Math.min(pace, tempo)
          wait = waits(places, st.stagger.from)
        }
      }
      const delayOf = (c: { place: number, index: number }) => (wait ? (wait.get(fromStart ? -c.index : c.place) ?? 0) * step : 0)

      for (const s of swaps) {
        if (s.quick) continue
        const slot = s.slot
        const old = s.old!
        const e = effectFor('swap', slot, s.was, s.char, s.index, s.place, s.pace)
        if (e.duration <= 0) {
          drop(slot.leaving, old)
          continue
        }
        const delay = delayOf(s) + e.delay * tempo
        const side = sideOf(e)
        if (st.inPlace) {
          // Its place jumps to where the new glyph will stand; what is leaving it is put back
          // where it stood, and stays there.
          if (Math.abs(slot.dmid) > 0.1) {
            for (const item of slot.leaving) {
              item.shift += slot.dmid
              offset(item)
            }
          }
          slot.dx = 0
        }
        if (slot.leaving.includes(old)) leave(old, slot.leaving, old.el, s.from, e, side, delay, s.pace)
        enter(slot, e, side, delay, s.pace)
      }
      for (const a of added) {
        const e = effectFor('enter', a.slot, '', a.slot.char, a.index, a.place, pace)
        if (e.duration > 0) enter(a.slot, e, sideOf(e), delayOf(a) + e.delay * tempo, pace)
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
        if (e.duration <= 0) drop(fading, item)
        else leave(item, fading, g.slot.glyph, g.from, e, sideOf(e), delayOf(g) + e.delay * tempo, pace)
      }
      if (shifted) {
        for (const slot of slots) {
          if (st.slide && Math.abs(slot.dx) > 0.1) slide(slot, slot.dx, st.slide)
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
  })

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
    },
  }
}
