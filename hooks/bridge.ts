// What the Orca plugin (pf-orca-cache-warmer) and this mod say to each other through the store file.
// Pure functions only: everything that touches `$` is in register.tsx.
import type { KeepWarmFailure, KeepWarmOrder } from '../types'
import { say } from './lang'
import type { Mode } from './look'

/** The state of one session, for Orca to draw. The mod alone writes it. */
export const VIEW_PREFIX = 'orca-view:'
/** What the person asked for in Orca. The Orca plugin alone writes it. */
export const ORDER_PREFIX = 'orca-order:'
export const VIEW_VERSION = 1
/** How often the orders are looked at, and how long an unchanged view may go without a new date. */
export const ORDER_TICK_MS = 3_000
export const VIEW_BEAT_MS = 60_000
/** An order no session took in this time is dropped: a chat reopened tomorrow must not obey today's button. */
export const ORDER_MAX_AGE_MS = 120_000
export const VIEW_MAX_AGE_MS = 24 * 60 * 60_000

// Everything an order does ends in the store, so that is what fails.
export const failedText = () => say('Не удалось сохранить выбор', 'Could not save the choice')
const lateText = () => say('Команда устарела, повторите', 'The request came too late, try again')
const unknownText = () => say('Мод не понял команду, обновите его', 'The mod did not understand the request, update it')

const ORDER_MODES: readonly (Mode | 'common')[] = ['off', 'auto', 'timer', 'open', 'common']

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function readOrder(value: unknown): KeepWarmOrder | undefined {
  const v = record(value)
  if (!v || typeof v.id !== 'number' || !Number.isSafeInteger(v.id) || v.id <= 0) return undefined
  if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return undefined
  const base = { id: v.id, at: v.at }
  if (v.kind === 'mode') {
    const mode = ORDER_MODES.find(m => m === v.mode)
    return mode && { ...base, kind: 'mode', mode }
  }
  if (v.kind === 'hours') return typeof v.hours === 'number' && Number.isFinite(v.hours) ? { ...base, kind: 'hours', hours: v.hours } : undefined
  if (v.kind === 'apply') return { ...base, kind: 'apply' }
  if (v.kind === 'own' || v.kind === 'prefs') {
    const change = record(v.change)
    return change && { ...base, kind: v.kind, change }
  }
  return undefined
}

/** The orders not carried out yet, oldest first. `last` is the newest number seen, `dropped` the newest broken or late one. */
export function readOrders(value: unknown, done: number, now: number) {
  const list = Array.isArray(value) ? value : []
  let last = done
  const orders: KeepWarmOrder[] = []
  let dropped: KeepWarmFailure | undefined
  for (const item of list) {
    const id = record(item)?.id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= done) continue
    last = Math.max(last, id)
    const order = readOrder(item)
    if (order && Math.abs(now - order.at) <= ORDER_MAX_AGE_MS) orders.push(order)
    else if (!dropped || id > dropped.id) dropped = { id, text: order ? lateText() : unknownText() }
  }
  return { orders: orders.sort((a, b) => a.id - b.id), last, dropped }
}
