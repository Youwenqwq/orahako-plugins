import { describe, expect, it, vi } from "vitest"
import { createObservableSource } from "@orahako/sdk"
import type { QuerySnapshot } from "@orahako/academic-sdk"
import { createParameterizedQueryController, refreshActiveQueries } from "./query"

function snapshot(value: string): QuerySnapshot<string> {
  return {
    status: "success",
    data: value,
    error: null,
    isLoading: false,
    isRefreshing: false,
    isStale: false,
    updatedAt: 1,
    refresh: async () => value,
  }
}

describe("query helpers", () => {
  it("rebinds filtered sources and resubscribes after the last listener detaches", () => {
    const buildSource = vi.fn((params: { batch: string }) => createObservableSource(snapshot(params.batch)))
    const controller = createParameterizedQueryController(
      { batch: "current" },
      buildSource,
      (params) => params.batch
    )

    const listener = vi.fn()
    const unsubscribe = controller.source.subscribe(listener)
    expect(controller.source.getSnapshot().data).toBe("current")
    controller.setParams({ batch: "all" })
    expect(controller.source.getSnapshot().data).toBe("all")
    expect(listener).toHaveBeenCalled()

    unsubscribe()
    const secondListener = vi.fn()
    controller.source.subscribe(secondListener)
    expect(controller.source.getSnapshot().data).toBe("all")
    controller.dispose()
    expect(controller.source.getSnapshot().status).toBe("idle")
  })

  it("activates the initial source when a render reads it before subscribing", () => {
    const inner = createObservableSource(snapshot("current"))
    const subscribe = vi.fn(inner.subscribe)
    const controller = createParameterizedQueryController(
      "current",
      () => ({ getSnapshot: inner.getSnapshot, subscribe }),
      (params) => params
    )

    expect(controller.source.getSnapshot().data).toBe("current")
    const listener = vi.fn()
    const unsubscribe = controller.source.subscribe(listener)
    expect(subscribe).toHaveBeenCalledOnce()

    inner.set(snapshot("updated"))
    expect(listener).toHaveBeenCalledOnce()
    expect(controller.source.getSnapshot().data).toBe("updated")

    unsubscribe()
    controller.dispose()
  })

  it("refreshes active queries and waits for current activity to settle", async () => {
    const activity = createObservableSource({ loadingCount: 1, refreshingCount: 0, staleCount: 0 })
    const invalidate = vi.fn(() => activity.set({ loadingCount: 0, refreshingCount: 0, staleCount: 0 }))
    await refreshActiveQueries({ invalidate, activity })
    expect(invalidate).toHaveBeenCalledOnce()
  })
})
