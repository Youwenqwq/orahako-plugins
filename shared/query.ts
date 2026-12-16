import type { QueryService } from "@orahako/academic-sdk"
import { createObservableSource, type ObservableSource } from "@orahako/sdk"
import type { QuerySnapshot } from "@orahako/academic-sdk"

const DEFAULT_TIMEOUT_MS = 15_000

export async function refreshActiveQueries(
  query: Pick<QueryService, "invalidate" | "activity">,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<void> {
  query.invalidate()
  const { promise, resolve } = Promise.withResolvers<void>()
  let settled = false
  let unsubscribe = (): void => {}
  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    unsubscribe()
    resolve()
  }, timeoutMs)
  const finish = (): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    unsubscribe()
    resolve()
  }
  const check = (): void => {
    const activity = query.activity.getSnapshot()
    if (activity.loadingCount === 0 && activity.refreshingCount === 0) finish()
  }
  unsubscribe = query.activity.subscribe(check)
  setTimeout(check, 0)
  await promise
}

export function createIdleQuerySnapshot<T>(): QuerySnapshot<T> {
  return {
    status: "idle",
    data: undefined,
    error: null,
    isLoading: false,
    isRefreshing: false,
    isStale: false,
    updatedAt: null,
    refresh: async () => undefined,
  }
}

export interface ParameterizedQueryController<P, T> {
  readonly source: ObservableSource<QuerySnapshot<T>>
  setParams(params: P): void
  dispose(): void
}

/** Rebindable query handle for filters and selected terms. */
export function createParameterizedQueryController<P, T>(
  initialParams: P,
  buildSource: (params: P) => ObservableSource<QuerySnapshot<T>>,
  serializeKey: (params: P) => string
): ParameterizedQueryController<P, T> {
  const paramsSource = createObservableSource(initialParams)
  const idle = createIdleQuerySnapshot<T>()
  const listeners = new Set<() => void>()
  let currentKey: string | null = null
  let inner: ObservableSource<QuerySnapshot<T>> | null = null
  let unsubscribeInner: (() => void) | null = null
  let disposed = false

  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }
  const rebind = (subscribed: boolean): void => {
    const key = serializeKey(paramsSource.getSnapshot())
    if (key === currentKey) return
    unsubscribeInner?.()
    currentKey = key
    inner = disposed ? null : buildSource(paramsSource.getSnapshot())
    unsubscribeInner = subscribed && inner ? inner.subscribe(notify) : null
  }
  const unsubscribeParams = paramsSource.subscribe(() => {
    rebind(listeners.size > 0)
    notify()
  })

  return {
    source: {
      getSnapshot: () => {
        if (listeners.size === 0) rebind(false)
        return inner?.getSnapshot() ?? idle
      },
      subscribe: (listener) => {
        listeners.add(listener)
        if (listeners.size === 1) {
          rebind(false)
          unsubscribeInner = inner?.subscribe(notify) ?? null
        }
        return () => {
          listeners.delete(listener)
          if (listeners.size === 0) {
            unsubscribeInner?.()
            unsubscribeInner = null
            currentKey = null
          }
        }
      },
    },
    setParams: paramsSource.set,
    dispose: () => {
      if (disposed) return
      disposed = true
      unsubscribeParams()
      unsubscribeInner?.()
      listeners.clear()
      inner = null
    },
  }
}
