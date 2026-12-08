// <NumericText> for Vue 3 and Nuxt: text with numbers in it that changes the way SwiftUI's
// numericText content transition does. Rendered as plain text on the server; the engine takes
// the element over once it is mounted.
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PropType } from 'vue'
import { createNumericText, decimalMark, formatNumericText, numericTextStyle } from './index.js'
import type { NumericTextChange, NumericTextEffect, NumericText as Engine, NumericTextOptions, NumericTextQuality } from './index.js'

export const NumericText = defineComponent({
  name: 'NumericText',
  props: {
    /** The text to show. Leave it out to show `value`, written by `Intl.NumberFormat`. */
    text: { type: String, default: undefined },
    /** The number shown. Beside `text` it only says which way a change rolls (negative dB, a countdown). */
    value: { type: Number, default: undefined },
    /** The locale the text is written in. Default: the nearest `lang` attribute. Set it when rendering on a server. */
    locale: { type: String, default: undefined },
    /** The decimal mark, when it should not come from the locale. */
    decimal: { type: String, default: undefined },
    /** How `value` is written (`Intl.NumberFormat` options). */
    format: { type: Object as PropType<Intl.NumberFormatOptions>, default: undefined },
    /** Digits of equal width, so they roll in place. */
    tabular: { type: Boolean, default: true },
    /** `false` swaps the text at once. */
    animate: { type: Boolean, default: true },
    /** Also roll for people who prefer reduced motion. */
    ignoreReducedMotion: { type: Boolean, default: false },
    /** How a glyph rolls: a preset's name ("flip", "pop", "slot", …) or an effect of your own. */
    effect: { type: [String, Object] as PropType<NumericTextEffect>, default: undefined },
    /** How much of the roll is drawn: "auto" (the default) follows the device. */
    quality: { type: String as PropType<NumericTextQuality | 'auto'>, default: undefined },
    /** The delay from one changed place to the next (ms), `false` for none, or `{ each, max, from }`. */
    stagger: { type: [Number, Boolean, Object] as PropType<NumericTextOptions['stagger']>, default: undefined },
    /** Every other option of the engine (`swapWhenFast`, `rapid`, `roll`, `slide`, `width`, `interval`, …); the props above come on top. */
    options: { type: Object as PropType<NumericTextOptions>, default: undefined },
    tag: { type: String, default: 'span' },
  },
  emits: {
    /** A change is shown. */
    change: (_change: NumericTextChange) => true,
    /** Everything has come to rest again. */
    rest: () => true,
  },
  setup(props, { emit }) {
    const root = ref<HTMLElement>()
    let engine: Engine | undefined
    /** What was last handed to the engine, so an option that is taken away again is unset there too. */
    let handed: string[] = []

    const written = () => props.text ?? (props.value === undefined ? '' : formatNumericText(props.value, props.locale, props.format))
    const options = (): NumericTextOptions => {
      const given = props.options ?? {}
      const o: NumericTextOptions = {
        ...given,
        tabular: props.tabular,
        respectReducedMotion: !props.ignoreReducedMotion,
        onChange(change) {
          given.onChange?.(change)
          emit('change', change)
        },
        onRest() {
          given.onRest?.()
          emit('rest')
        },
      }
      if (props.locale !== undefined) o.locale = props.locale
      // A value written here uses the runtime's locale when none is given, so its mark is that one's.
      const decimal = props.decimal ?? given.decimal ?? (props.text === undefined && !(props.locale ?? given.locale) ? decimalMark() : undefined)
      if (decimal !== undefined) o.decimal = decimal
      if (props.effect !== undefined) o.effect = props.effect
      if (props.quality !== undefined) o.quality = props.quality
      if (props.stagger !== undefined) o.stagger = props.stagger
      const unset: Record<string, undefined> = {}
      for (const key of handed) if (!(key in o)) unset[key] = undefined
      handed = Object.keys(o)
      return { ...unset, ...o }
    }
    /** Rendered once (on the server too); from then on the engine owns what is inside. */
    const initial = written()

    onMounted(() => {
      engine = createNumericText(root.value!, options())
      // The text may have changed between rendering and mounting.
      if (written() !== initial) engine.show(written(), { value: props.value, animate: false })
    })
    watch(
      () => [props.locale, props.decimal, props.tabular, props.ignoreReducedMotion, props.text === undefined, props.effect, props.quality, props.stagger, props.options],
      () => engine?.configure(options()),
    )
    watch(() => [written(), props.value] as const, ([text, value]) => engine?.show(text, { value, animate: props.animate }))
    onBeforeUnmount(() => engine?.destroy())

    return () => h(props.tag, { ref: root, class: 'numeric-text', style: numericTextStyle(props.tabular) }, initial)
  },
})

export default NumericText
