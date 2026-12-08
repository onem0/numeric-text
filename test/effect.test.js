import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defineNumericTextPreset,
  formatNumericText,
  numericTextPresets,
  numericTextQuality,
  numericTextSwiftUI,
  onNumericTextQuality,
  parseNumericText,
  resolveNumericTextEffect,
  setNumericTextQuality,
} from '../dist/index.js'

const kinds = (text, decimal) => parseNumericText(text, decimal).glyphs.map(g => g.kind)

test('glyphs know what they are', () => {
  assert.deepEqual(kinds('€1,234.50'), ['text', 'integer', 'group', 'integer', 'integer', 'integer', 'decimal', 'fraction', 'fraction'])
  assert.deepEqual(kinds('1.234,5', ','), ['integer', 'group', 'integer', 'integer', 'integer', 'decimal', 'fraction'])
  assert.deepEqual(kinds('5 ct'), ['integer', 'text', 'text', 'text'])
})

test('the default effect is the roll the package always had', () => {
  const e = resolveNumericTextEffect()
  assert.deepEqual(e.enter, { x: 0, y: 0.6, scale: 0.8, rotate: 0, rotateX: 0, rotateY: 0, blur: 0.16, opacity: 0 })
  // Leaving is the mirror: up where coming was from below.
  assert.deepEqual(e.leave, { x: 0, y: -0.6, scale: 0.8, rotate: 0, rotateX: 0, rotateY: 0, blur: 0.16, opacity: 0 })
  assert.equal(e.duration, 600)
  assert.equal(e.leaveDuration, 420)
  assert.equal(e.bounce, 0)
  assert.equal(e.direction, 'auto')
  assert.deepEqual(resolveNumericTextEffect('default'), e)
  assert.deepEqual(resolveNumericTextEffect({}), e)
})

test('what is given changes the preset it starts from', () => {
  const flip = resolveNumericTextEffect('flip')
  assert.equal(flip.enter.rotateX, -90)
  assert.equal(flip.leave.rotateX, 90)
  assert.equal(flip.perspective, 5)
  assert.equal(flip.enter.blur, 0)

  const slower = resolveNumericTextEffect({ preset: 'flip', duration: 1280, blur: 0.2 })
  assert.equal(slower.enter.rotateX, -90)
  assert.equal(slower.enter.blur, 0.2)
  assert.equal(slower.leave.blur, 0.2)
  // Leaving keeps its share of the time.
  assert.equal(slower.duration, 1280)
  assert.equal(slower.leaveDuration, flip.leaveDuration * 2)
  assert.equal(resolveNumericTextEffect({ duration: 1200, leaveDuration: 100 }).leaveDuration, 100)

  // An object without a preset changes the default one.
  assert.equal(resolveNumericTextEffect({ y: 1 }).enter.scale, 0.8)
  // A name nobody defined is the default.
  assert.deepEqual(resolveNumericTextEffect('no such effect'), resolveNumericTextEffect())
})

test('coming and going can differ', () => {
  const e = resolveNumericTextEffect({ y: 1, enter: { scale: 0.5 }, leave: { y: 0, blur: 0.4 } })
  assert.equal(e.enter.y, 1)
  assert.equal(e.enter.scale, 0.5)
  assert.equal(e.leave.y, 0)
  assert.equal(e.leave.scale, 0.8)
  assert.equal(e.leave.blur, 0.4)
  assert.deepEqual(resolveNumericTextEffect({ css: { color: 'red' }, enter: { css: { fontWeight: 700 } } }).enter.css, { color: 'red', fontWeight: 700 })
})

test('a rising and a falling value can roll differently', () => {
  const effect = { up: { enter: { css: { color: 'green' } } }, down: { enter: { css: { color: 'red' } }, duration: 300 } }
  assert.deepEqual(resolveNumericTextEffect(effect, 1).enter.css, { color: 'green' })
  assert.deepEqual(resolveNumericTextEffect(effect, -1).enter.css, { color: 'red' })
  assert.equal(resolveNumericTextEffect(effect, 1).duration, 600)
  assert.equal(resolveNumericTextEffect(effect, -1).duration, 300)
})

test('an easing replaces the spring, and a bounce brings it back', () => {
  assert.equal(resolveNumericTextEffect({ easing: 'linear' }).easing, 'linear')
  assert.equal(resolveNumericTextEffect({ easing: 'linear' }).leaveEasing, 'linear')
  assert.equal(resolveNumericTextEffect({ easing: 'linear', leaveEasing: 'ease-in' }).leaveEasing, 'ease-in')
  defineNumericTextPreset('test-eased', { easing: 'ease-out' })
  const bouncy = resolveNumericTextEffect({ preset: 'test-eased', bounce: 0.4 })
  assert.equal(bouncy.bounce, 0.4)
  assert.notEqual(bouncy.easing, 'ease-out')
  // Leaving stays calm unless it is given an easing of its own.
  assert.equal(resolveNumericTextEffect({ bounce: 0.4 }).leaveEasing, resolveNumericTextEffect().easing)
})

test('presets can be added and build on each other', () => {
  defineNumericTextPreset('test-quick-flip', { preset: 'flip', duration: 100 })
  assert.ok('test-quick-flip' in numericTextPresets)
  const e = resolveNumericTextEffect('test-quick-flip')
  assert.equal(e.duration, 100)
  assert.equal(e.enter.rotateX, -90)
  // A preset that names itself does not go round for ever.
  defineNumericTextPreset('test-loop', { preset: 'test-loop', y: 2 })
  assert.equal(resolveNumericTextEffect('test-loop').enter.y, 2)
  for (const name of Object.keys(numericTextPresets)) assert.ok(resolveNumericTextEffect(name).duration >= 0, name)
})

test('parts of a roll can keep a time of their own', () => {
  assert.deepEqual(resolveNumericTextEffect().enterTracks, {})
  const e = resolveNumericTextEffect({ tracks: { move: { bounce: 0.4 } }, enterTracks: { blur: { duration: 900, easing: 'linear' } } })
  // What a track does not say, it takes from the effect: coming 600 ms, going 420.
  assert.equal(e.enterTracks.move.duration, 600)
  assert.equal(e.leaveTracks.move.duration, 420)
  assert.notEqual(e.enterTracks.move.easing, e.easing)
  assert.deepEqual(e.enterTracks.blur, { duration: 900, easing: 'linear' })
  assert.equal(e.leaveTracks.blur, undefined)
  // A track given twice is one track.
  const twice = resolveNumericTextEffect({ tracks: { move: { duration: 800 } }, leaveTracks: { move: { bounce: 0.2 } } })
  assert.equal(twice.leaveTracks.move.duration, 800)
  assert.notEqual(twice.leaveTracks.move.easing, twice.enterTracks.move.easing)
})

test('the SwiftUI set is the roll as measured', () => {
  const e = resolveNumericTextEffect('swiftui')
  assert.equal(e.enter.y, 0.44)
  assert.equal(e.leave.y, -0.44)
  assert.equal(e.enter.scale, 0.6)
  assert.equal(e.leave.scale, 0.45)
  assert.equal(e.enter.blur, 0.12)
  // The way swings on its own spring; the size and the blur take their own time.
  assert.equal(e.enterTracks.move.duration, 665)
  assert.equal(e.leaveTracks.move.duration, 665)
  assert.equal(e.enterTracks.scale.duration, 430)
  assert.equal(e.enterTracks.blur.duration, 490)
  assert.equal(e.leaveTracks.blur.duration, 300)
  assert.equal(numericTextSwiftUI.effect, 'swiftui')
  assert.equal(numericTextSwiftUI.align, 'edges')
  assert.equal(numericTextSwiftUI.leaveInPlace, true)
  assert.deepEqual(numericTextSwiftUI.stagger, { each: 120, max: 158, from: 'start' })
  // Every change gets the whole roll, as recorded; values too fast to read still swap at once.
  assert.equal(numericTextSwiftUI.rapid, false)
  assert.equal('swapWhenFast' in numericTextSwiftUI, false)
})

test('the weight can be held and let go again', () => {
  const heard = []
  const stop = onNumericTextQuality(q => heard.push(q))
  const own = numericTextQuality()
  setNumericTextQuality('low')
  assert.equal(numericTextQuality(), 'low')
  setNumericTextQuality('auto')
  assert.equal(numericTextQuality(), own)
  stop()
  setNumericTextQuality('medium')
  setNumericTextQuality('auto')
  assert.deepEqual(heard, own === 'low' ? [] : ['low', own])
})

test('a formatter made once writes the same every time', () => {
  const format = { style: 'currency', currency: 'EUR' }
  assert.equal(formatNumericText(0.5, 'en', format), '€0.50')
  assert.equal(formatNumericText(12, 'en', format), '€12.00')
  assert.equal(formatNumericText(12, 'en', { style: 'currency', currency: 'EUR' }), '€12.00')
  assert.equal(formatNumericText(12, 'de', format), new Intl.NumberFormat('de', format).format(12))
  assert.equal(formatNumericText(1.5, 'not a locale'), new Intl.NumberFormat().format(1.5))
})
