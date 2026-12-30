// Which of the two languages the mod speaks. Every text is written as a pair, Russian and English,
// where it is used: `say('Выкл', 'Off')`.
import type { KeepWarmLang } from '../types'

export type Lang = 'ru' | 'en'

export const LANGS: readonly { id: KeepWarmLang; name: string }[] = [
  { id: 'auto', get name() { return say('Как в системе', 'Same as system') } },
  { id: 'ru', name: 'Русский' },
  { id: 'en', name: 'English' },
]

// Module variables: worked out anew by every load, from the shared setting and this computer.
let system: Lang = 'en'
let current: Lang = 'en'

export function say(ru: string, en: string) {
  return current === 'ru' ? ru : en
}

export function langNow() {
  return current
}

/** From now on the texts are in the language the person chose, or in the computer's own. */
export function speak(choice: KeepWarmLang) {
  current = choice === 'auto' ? system : choice
}

/** The computer's language, out of a name like "ru-RU", "ru_RU.UTF-8" or "russian". Anything but Russian is English. */
export function setSystemLang(name: string) {
  system = /^\s*(?:ru(?![a-z])|russian|рус)/i.test(name) ? 'ru' : 'en'
}

/** The first language in what `defaults read -g AppleLanguages` prints (macOS) or `reg query` (Windows). */
export function langInOutput(text: string) {
  return (/REG_SZ\s+(\S+)/.exec(text) ?? /([A-Za-z]{2,3}(?:[-_]\w+)*)/.exec(text))?.[1] ?? ''
}
