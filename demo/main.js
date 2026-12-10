import {
  createNumericText,
  numericTextQuality,
  numericTextSwiftUI,
  onNumericTextQuality,
  resolveNumericTextEffect,
  setNumericTextDefaults,
  setNumericTextQuality,
} from './dist/index.js'

const $ = id => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

// --- The big one: steps, runs while held, and counts up once when the page opens ---

const HERO_MAX = 999_999
const hero = createNumericText($('hero'))
let count = 0

/** The count-up under way, if any; a press of anything takes over from it. */
let counting = 0

function setCount(to, fromRun = 0) {
  if (fromRun !== counting) counting = 0
  count = Math.min(HERO_MAX, Math.max(0, Math.round(to)))
  hero.show(count)
}

function countTo(target, ms) {
  if (reduced.matches) return setCount(target)
  const from = count
  const start = performance.now()
  const run = (counting = start)
  const tick = (now) => {
    if (counting !== run) return
    const t = Math.min(1, (now - start) / ms)
    setCount(from + (target - from) * (1 - (1 - t) ** 4), run)
    if (t < 1) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

/** A press steps once; holding runs, faster and in larger steps the longer it lasts. */
function hold(button, dir) {
  let timer = 0
  let ticks = 0
  const stop = () => {
    clearTimeout(timer)
    timer = 0
    delete button.dataset.held
  }
  const run = (delay) => {
    ticks++
    setCount(count + dir * (ticks > 70 ? 137 : ticks > 30 ? 13 : 1))
    timer = setTimeout(run, Math.max(45, delay * 0.86), Math.max(45, delay * 0.86))
  }
  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    stop()
    ticks = 0
    button.dataset.held = ''
    setCount(count + dir)
    timer = setTimeout(run, 380, 190)
  })
  for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) button.addEventListener(type, stop)
  // The keyboard and assistive tech click without a pointer.
  button.addEventListener('click', (e) => { if (e.detail === 0) setCount(count + dir) })
  button.addEventListener('contextmenu', e => e.preventDefault())
}
hold($('less'), -1)
hold($('more'), 1)

$('shuffle').addEventListener('click', () => {
  const digits = 2 + Math.floor(Math.random() * 4)
  setCount(10 ** (digits - 1) + Math.random() * 9 * 10 ** (digits - 1))
})

document.fonts.ready.then(() => setTimeout(() => countTo(1259, 1900), 250))

// --- The slider: a log scale from one copy to a hundred thousand ---

const PRICE = 4.99
const copies = createNumericText($('copies-fig'))
const total = createNumericText($('total-fig'), { format: { style: 'currency', currency: 'EUR' } })
const slider = $('copies')

function sold() {
  const n = Math.round(10 ** Number(slider.value))
  copies.show(n)
  total.show(Math.round(n * PRICE * 100) / 100)
  slider.setAttribute('aria-valuetext', `${n} copies`)
}
slider.addEventListener('input', sold)
sold()

// --- The clock ---

const clock = createNumericText($('clock'))
const two = n => String(n).padStart(2, '0')

function time(animate) {
  const now = new Date()
  clock.show(`${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`, { animate })
  setTimeout(time, 1000 - now.getMilliseconds() + 5, true)
}
time(false)

// --- Any text ---

const free = createNumericText($('free-fig'))
const input = $('free')
input.addEventListener('input', () => free.show(input.value))
for (const chip of document.querySelectorAll('.chips button')) {
  chip.addEventListener('click', () => {
    input.value = chip.dataset.text
    free.show(input.value)
  })
}

// --- Locales ---

const FIGURE = 1234567.89
const localeFig = createNumericText($('locale-fig'), { locale: 'en', format: { minimumFractionDigits: 2 } })
const segments = [...document.querySelectorAll('button[data-locale]')]
for (const segment of segments) {
  segment.addEventListener('click', () => {
    for (const s of segments) s.setAttribute('aria-pressed', String(s === segment))
    localeFig.configure({ locale: segment.dataset.locale })
    localeFig.show(FIGURE)
  })
}

// --- The roll, set by hand: a preset, and whatever differs from it ---

/** The stagger the engine starts with. */
const STAGGER = 40
const tuned = createNumericText($('tune-fig'), { locale: 'en' })
const everywhere = $('everywhere')
const presetButtons = [...document.querySelectorAll('#presets button')]
/** Each dial: the option it sets, how its value is written, and where a preset keeps that value. */
const DIALS = [
  { key: 'duration', digits: 0, unit: ' ms', of: effect => effect.duration },
  { key: 'y', digits: 2, unit: ' em', of: effect => effect.enter.y },
  { key: 'blur', digits: 2, unit: ' em', of: effect => effect.enter.blur },
  { key: 'scale', digits: 2, unit: '', of: effect => effect.enter.scale },
  { key: 'bounce', digits: 2, unit: '', of: effect => effect.bounce },
  { key: 'stagger', digits: 0, unit: ' ms', of: () => STAGGER },
].map(dial => ({ ...dial, input: $(`dial-${dial.key}`), out: createNumericText($(`out-${dial.key}`), { locale: 'en' }) }))

let preset = 'default'
let stagger = STAGGER
/** What the dials say that the preset does not. */
let changes = {}
/** How the digits move sideways and in what order, and where the stagger starts: as picked, and as the engine has it. */
const MOVES = { shift: 'slide', anchor: 'auto', sequence: 'together' }
const moves = { ...MOVES }
/** Which digits roll, whether they count their way, and which way they roll: as picked, and as the engine has it. */
const ROLLS = { roll: 'changed', continuous: 'direct', direction: 'auto' }
const rolls = { ...ROLLS }
const FROM = 'end'
let from = FROM

const written = (dial, value) => `${value.toFixed(dial.digits)}${dial.unit}`

/** What only SwiftUI's set of options and the movement set; any other choice takes it back. */
const PLAIN = Object.fromEntries([...Object.keys(numericTextSwiftUI), ...Object.keys(MOVES), 'roll', 'continuous'].map(key => [key, undefined]))

/** The options as they stand, and the same as code. */
function recipe() {
  const keys = Object.keys(changes)
  const swiftui = preset === 'swiftui'
  // The way it rolls belongs to the effect, beside what the dials changed.
  const turned = rolls.direction !== ROLLS.direction
  const effect = keys.length || turned ? { ...(preset === 'default' ? {} : { preset }), ...changes, ...(turned ? { direction: rolls.direction } : {}) } : preset
  // A stagger is more than a number once it starts elsewhere; SwiftUI's also caps how long it takes in all.
  const fromDefault = swiftui ? numericTextSwiftUI.stagger.from : FROM
  const staggered = swiftui ? { ...numericTextSwiftUI.stagger, each: stagger, from } : from === FROM ? stagger : { each: stagger, from }
  const lines = []
  if (swiftui) lines.push('  ...numericTextSwiftUI,')
  if (keys.length || turned) {
    lines.push('  effect: {')
    if (preset !== 'default') lines.push(`    preset: '${preset}',`)
    for (const key of keys) lines.push(`    ${key}: ${changes[key]},`)
    if (turned) lines.push(`    direction: '${rolls.direction}',`)
    lines.push('  },')
  }
  else if (preset !== 'default' && !swiftui) {
    lines.push(`  effect: '${preset}',`)
  }
  if (swiftui && (stagger !== numericTextSwiftUI.stagger.each || from !== fromDefault)) lines.push(`  stagger: { each: ${stagger}, max: ${staggered.max}, from: '${from}' },`)
  if (!swiftui && from !== FROM) lines.push(`  stagger: { ${stagger === STAGGER ? '' : `each: ${stagger}, `}from: '${from}' },`)
  else if (!swiftui && stagger !== STAGGER) lines.push(`  stagger: ${stagger},`)
  if (rolls.roll !== ROLLS.roll) lines.push(`  roll: '${rolls.roll}',`)
  if (rolls.continuous !== ROLLS.continuous) lines.push('  continuous: true,')
  for (const key of Object.keys(MOVES)) if (moves[key] !== MOVES[key]) lines.push(`  ${key}: '${moves[key]}',`)
  const call = everywhere.checked ? 'setNumericTextDefaults(' : 'createNumericText(el'
  const whole = swiftui && lines.length === 1
  const code = whole
    ? `${call}${everywhere.checked ? '' : ', '}numericTextSwiftUI)`
    : lines.length
      ? `${call}${everywhere.checked ? '' : ', '}{\n${lines.join('\n')}\n})`
      : everywhere.checked ? 'setNumericTextDefaults({})' : 'createNumericText(el)'
  return { options: { ...PLAIN, ...(swiftui ? numericTextSwiftUI : {}), effect, stagger: staggered, ...moves, roll: rolls.roll, continuous: rolls.continuous === 'continuous' }, code }
}

let rolled = 0
let rolling = 0
/**
 * What the figure shows off: "roll", another number, so the whole roll shows; "move", the same
 * number losing its first digit or gaining one, so the digits that stay have to move; or
 * "count", a number whose first and last digits change while the zeros between stay (2,001 →
 * 1,000). Each control shows what it sets.
 */
let showing = 'roll'
function roll() {
  rolled = performance.now()
  const now = Number(tuned.text.replace(/\D/g, ''))
  if (showing === 'count') {
    const first = Math.floor(now / 1000) % 10
    const last = now % 10
    let a = first
    let b = last
    while (a === first) a = 1 + Math.floor(Math.random() * 9)
    while (b === last) b = Math.floor(Math.random() * 10)
    tuned.show(a * 1000 + b)
    return
  }
  if (showing === 'move') {
    // One digit comes in at the front or goes, and the digits that stay have to move: 8,205 <-> 58,205.
    // A number whose second digit is 0 would lose more than one: it gets a new start instead.
    const digits = String(now).length
    const rest = now % 10 ** (digits - 1)
    if (digits >= 5 && String(rest).length === digits - 1) tuned.show(rest)
    else {
      const base = digits === 4 ? now : 1000 + Math.floor(Math.random() * 9000)
      tuned.show((1 + Math.floor(Math.random() * 9)) * 10 ** String(base).length + base)
    }
    return
  }
  let to = tuned.text
  while (to === tuned.text) to = String(10000 + Math.floor(Math.random() * 90000))
  tuned.show(Number(to))
}
/** Rolls now, or as soon as the last roll is far enough behind to get the whole effect again. */
function rollSoon(kind) {
  showing = kind
  clearTimeout(rolling)
  rolling = setTimeout(roll, Math.max(0, 520 - (performance.now() - rolled)))
}

function tune(kind = 'roll') {
  const { options, code } = recipe()
  tuned.configure(options)
  setNumericTextDefaults(everywhere.checked ? options : PLAIN)
  $('recipe').textContent = code
  rollSoon(kind)
}

/** Marks the button of a group of options that holds `value`. */
function press(option, value) {
  for (const b of document.querySelectorAll(`[data-option="${option}"] button`)) b.setAttribute('aria-pressed', String(b.dataset.value === value))
}

function choose(name) {
  preset = name
  changes = {}
  const effect = resolveNumericTextEffect(name)
  for (const button of presetButtons) button.setAttribute('aria-pressed', String(button.dataset.preset === name))
  // The stagger belongs to the set, not to the glyph: SwiftUI's is 120 ms from the start, any other goes back to 40 from the end.
  stagger = name === 'swiftui' ? numericTextSwiftUI.stagger.each : STAGGER
  from = name === 'swiftui' ? numericTextSwiftUI.stagger.from : FROM
  press('from', from)
  // The way it rolls is the effect's too: a preset brings its own.
  rolls.direction = ROLLS.direction
  press('direction', rolls.direction)
  for (const dial of DIALS) {
    const value = dial.key === 'stagger' ? stagger : dial.of(effect)
    dial.input.value = String(value)
    dial.out.show(written(dial, value))
    dial.input.setAttribute('aria-valuetext', written(dial, value).trim())
  }
  tune()
}

for (const button of presetButtons) button.addEventListener('click', () => choose(button.dataset.preset))

/** The faces the figures can be set in, each with the weight it reads best at (none: every figure keeps its own). */
const FONTS = {
  serif: {},
  sans: { family: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif", weight: 600 },
  rounded: { family: "ui-rounded, 'SF Pro Rounded', 'Arial Rounded MT Bold', 'Nunito', system-ui, sans-serif", weight: 700 },
  mono: { family: 'var(--mono)', weight: 400 },
}
const fontButtons = [...document.querySelectorAll('#fonts button')]
for (const button of fontButtons) {
  button.addEventListener('click', () => {
    const { family, weight } = FONTS[button.dataset.font]
    for (const b of fontButtons) b.setAttribute('aria-pressed', String(b === button))
    const page = document.documentElement.style
    if (family) page.setProperty('--figure', family)
    else page.removeProperty('--figure')
    if (weight) page.setProperty('--figure-weight', String(weight))
    else page.removeProperty('--figure-weight')
  })
}
for (const dial of DIALS) {
  dial.input.addEventListener('input', () => {
    const value = Number(dial.input.value)
    dial.out.show(written(dial, value))
    dial.input.setAttribute('aria-valuetext', written(dial, value).trim())
    if (dial.key === 'stagger') stagger = value
    else if (Math.abs(value - dial.of(resolveNumericTextEffect(preset))) < 1e-6) delete changes[dial.key]
    else changes[dial.key] = value
    tune()
  })
}
// Which digits roll and how: shown on a number whose zeros between stay. How the digits move
// sideways and in what order: on a number that loses or gains digits. Where the stagger starts:
// on a whole roll.
for (const group of document.querySelectorAll('.segments[data-option]')) {
  const option = group.dataset.option
  for (const button of group.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const value = button.dataset.value
      press(option, value)
      if (option === 'from') from = value
      else if (option in ROLLS) rolls[option] = value
      else moves[option] = value
      // An edge holds still where the figure is set against it: the figure glides to that edge.
      if (option === 'anchor') {
        const figure = $('tune-fig')
        const before = figure.getBoundingClientRect().left
        figure.parentElement.dataset.align = value
        const by = before - figure.getBoundingClientRect().left
        if (Math.abs(by) > 0.5 && !reduced.matches) {
          figure.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.2,.7,.2,1)' })
        }
      }
      tune(option === 'from' ? 'roll' : option in ROLLS ? 'count' : 'move')
    })
  }
}
everywhere.addEventListener('change', () => tune(showing))
$('reroll').addEventListener('click', roll)

// --- How heavy the roll is: left to the device, or held ---

const lap = createNumericText($('lap'))
const levels = [...document.querySelectorAll('#quality button')]
const note = $('quality-note')
let held = 'auto'

function weigh() {
  note.textContent = held === 'auto' ? `Auto is at ${numericTextQuality()} on this device.` : `Held at ${held}, on every figure of this page.`
}
for (const level of levels) {
  level.addEventListener('click', () => {
    held = level.dataset.quality
    for (const l of levels) l.setAttribute('aria-pressed', String(l === level))
    setNumericTextQuality(held)
    weigh()
  })
}
onNumericTextQuality(weigh)
weigh()

/** A stopwatch whose hundredths change every frame; it runs only while it can be seen. */
let lapStart = 0
let lapFrame = 0
let lapTimer = 0
function lapShow(now) {
  const t = ((now - lapStart) / 1000) % 600
  const whole = `${Math.floor(t / 60)}:${two(Math.floor(t % 60))}`
  // Hundredths racing by are motion too: with reduced motion the seconds tick alone.
  lap.show(reduced.matches ? `${whole}.00` : `${whole}.${two(Math.floor((t * 100) % 100))}`, { value: t })
}
function lapRun(now) {
  lapShow(now)
  if (reduced.matches) lapTimer = setTimeout(() => lapRun(performance.now()), 1000)
  else lapFrame = requestAnimationFrame(lapRun)
}
new IntersectionObserver(([entry]) => {
  cancelAnimationFrame(lapFrame)
  clearTimeout(lapTimer)
  if (!entry.isIntersecting) return
  lapStart = performance.now()
  lapRun(lapStart)
}).observe($('light'))

// --- Install ---

/** A button that copies what `source` holds, and says so in place. */
function copyButton(button, source) {
  let copied = 0
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(source.textContent)
      button.textContent = 'Copied'
    }
    catch {
      button.textContent = 'Select it'
      getSelection()?.selectAllChildren(source)
    }
    clearTimeout(copied)
    copied = setTimeout(() => { button.textContent = 'Copy' }, 1800)
  })
}
copyButton($('copy'), $('command'))
copyButton($('copy-recipe'), $('recipe'))

const tabs = [...document.querySelectorAll('[role="tab"]')]
function select(tab) {
  for (const t of tabs) {
    const on = t === tab
    t.setAttribute('aria-selected', String(on))
    t.tabIndex = on ? 0 : -1
    $(t.getAttribute('aria-controls')).hidden = !on
  }
}
for (const tab of tabs) {
  tab.addEventListener('click', () => select(tab))
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const next = tabs[(tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    select(next)
    next.focus()
  })
}
