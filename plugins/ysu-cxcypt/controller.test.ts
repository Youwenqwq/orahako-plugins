import { describe, expect, it, vi } from "vitest"
import {
  createObservableSource,
  type ObservableSource,
} from "@orahako/sdk"
import type {
  AcademicSliceKey,
  ProviderRuntimeService,
  ProviderRuntimeSnapshot,
  QueryDescriptor,
  QueryService,
  QuerySnapshot,
  SchoolProvider,
  SessionService,
  SessionSnapshot,
} from "@orahako/academic-sdk"
import { createIdleQuerySnapshot } from "../../shared/query"
import type { CxcyptClient } from "./client"
import { createCxcyptController } from "./controller"

function schoolProvider(withCas = true): SchoolProvider {
  return {
    id: "ysu",
    name: "燕山大学",
    timeZone: "Asia/Shanghai",
    slices: withCas ? { cas: { acquireServiceTicket: vi.fn() } } : {},
    initialize: vi.fn(),
    reset: vi.fn(),
    logout: vi.fn(),
    dispose: vi.fn(),
    relogin: vi.fn(),
  }
}

function createClientMock(): CxcyptClient {
  const emptyPage = { items: [], pageIndex: 1, totalPages: 1, totalRecords: 0 }
  return {
    getJar: vi.fn(),
    setTimeoutMs: vi.fn(),
    reset: vi.fn(),
    queryBatches: vi.fn().mockResolvedValue([]),
    queryDeclarations: vi.fn().mockResolvedValue([]),
    queryRecords: vi.fn().mockResolvedValue([]),
    queryAllRecords: vi.fn().mockResolvedValue([]),
    querySummary: vi.fn().mockResolvedValue({ studentId: "2026001", totalCredits: 6 }),
    queryCompetitions: vi.fn().mockResolvedValue(emptyPage),
    queryLibraryActivities: vi.fn().mockResolvedValue(emptyPage),
  }
}

function setup(authenticated = true, withCas = true) {
  const sessionState = createObservableSource<SessionSnapshot>({
    activeSchoolId: "ysu",
    credential: authenticated ? "credential-a" : null,
    username: authenticated ? "student-a" : null,
    isAuthenticated: authenticated,
    sessionExpired: false,
    hasHydrated: true,
    artifacts: {},
  })
  const providerState = createObservableSource<ProviderRuntimeSnapshot>({
    status: "ready",
    schoolId: "ysu",
    provider: schoolProvider(withCas),
    error: null,
    generation: 1,
  })
  const descriptors: QueryDescriptor<unknown, "cas">[] = []
  const sources: ObservableSource<QuerySnapshot<unknown>>[] = []
  const query: Pick<QueryService, "source"> = {
    source<T, K extends AcademicSliceKey>(descriptor: QueryDescriptor<T, K>) {
      descriptors.push(descriptor as unknown as QueryDescriptor<unknown, "cas">)
      const source = createObservableSource<QuerySnapshot<T>>(createIdleQuerySnapshot())
      sources.push(source as ObservableSource<QuerySnapshot<unknown>>)
      return source
    },
  }
  const session: Pick<SessionService, "getSnapshot" | "subscribe"> = {
    getSnapshot: sessionState.getSnapshot,
    subscribe: sessionState.subscribe,
  }
  const provider: Pick<ProviderRuntimeService, "getSnapshot" | "subscribe"> = {
    getSnapshot: providerState.getSnapshot,
    subscribe: providerState.subscribe,
  }
  const client = createClientMock()
  const controller = createCxcyptController({ provider, session, query, client })
  return {
    controller,
    client,
    descriptors,
    sources,
    sessionState,
    providerState,
  }
}

function enabled(descriptor: QueryDescriptor<unknown, "cas">): boolean {
  return typeof descriptor.enabled === "function" ? descriptor.enabled() : Boolean(descriptor.enabled)
}

describe("ysu-cxcypt controller", () => {
  it("gates every query on authenticated CAS and calls the client directly", async () => {
    const unauthenticated = setup(false)
    expect(unauthenticated.descriptors.map(enabled)).toEqual([false, false, false])
    unauthenticated.controller.dispose()

    const withoutCas = setup(true, false)
    expect(withoutCas.descriptors.map(enabled)).toEqual([false, false, false])
    withoutCas.controller.dispose()

    const { controller, client, descriptors } = setup()
    expect(descriptors.map((descriptor) => descriptor.feature)).toEqual([
      "cxcypt-summary",
      "cxcypt-batches",
      "cxcypt-declarations",
    ])
    expect(descriptors.every((descriptor) => descriptor.slice === "cas" && enabled(descriptor))).toBe(
      true
    )

    await descriptors[0]!.fetcher(null as unknown as SchoolProvider)
    await descriptors[1]!.fetcher(null as unknown as SchoolProvider)
    await descriptors[2]!.fetcher(null as unknown as SchoolProvider)
    expect(client.querySummary).toHaveBeenCalledTimes(1)
    expect(client.queryBatches).toHaveBeenCalledTimes(1)
    expect(client.queryDeclarations).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it("rebinds record, competition and activity queries without a credits slice", async () => {
    const { controller, client, descriptors } = setup()
    const subscriptions = [
      controller.recordsSource.subscribe(() => {}),
      controller.competitionsSource.subscribe(() => {}),
      controller.activitiesSource.subscribe(() => {}),
    ]
    expect(descriptors.map((descriptor) => descriptor.feature)).toEqual([
      "cxcypt-summary",
      "cxcypt-batches",
      "cxcypt-declarations",
      "cxcypt-records",
      "cxcypt-competitions",
      "cxcypt-library-activities",
    ])
    expect(descriptors.every((descriptor) => descriptor.slice === "cas")).toBe(true)

    controller.uiStore.actions.setBatch("batch-b")
    let descriptor = descriptors.at(-1)!
    expect(descriptor).toMatchObject({ feature: "cxcypt-records", params: { batchId: "batch-b" } })
    await descriptor.fetcher(null as unknown as SchoolProvider)
    expect(client.queryRecords).toHaveBeenCalledWith({ batchId: "batch-b" })

    controller.uiStore.actions.setBatch("all")
    descriptor = descriptors.at(-1)!
    expect(descriptor.params).toEqual({ all: true })
    await descriptor.fetcher(null as unknown as SchoolProvider)
    expect(client.queryAllRecords).toHaveBeenCalledTimes(1)

    controller.uiStore.actions.setCompetitionsKeywordDraft(" 机器人 ")
    controller.uiStore.actions.searchCompetitions()
    controller.uiStore.actions.setCompetitionsPage(2)
    descriptor = descriptors.at(-1)!
    expect(descriptor.params).toEqual({ keyword: "机器人", pageIndex: 2 })
    await descriptor.fetcher(null as unknown as SchoolProvider)
    expect(client.queryCompetitions).toHaveBeenCalledWith({ itemName: "机器人", pageIndex: 2 })

    controller.uiStore.actions.setActivitiesKeywordDraft(" 讲座 ")
    controller.uiStore.actions.searchActivities()
    descriptor = descriptors.at(-1)!
    expect(descriptor.params).toEqual({ keyword: "讲座", pageIndex: 1 })
    await descriptor.fetcher(null as unknown as SchoolProvider)
    expect(client.queryLibraryActivities).toHaveBeenCalledWith({ name: "讲座", pageIndex: 1 })

    for (const unsubscribe of subscriptions) unsubscribe()
    controller.dispose()
  })

  it("resets client authentication and batch cache on session/provider identity changes", () => {
    const { controller, client, descriptors, sessionState, providerState } = setup()
    expect(client.reset).not.toHaveBeenCalled()

    providerState.set({ ...providerState.getSnapshot(), status: "initializing" })
    expect(client.reset).not.toHaveBeenCalled()

    sessionState.set({ ...sessionState.getSnapshot(), username: "student-b" })
    expect(client.reset).toHaveBeenCalledTimes(1)

    providerState.set({ ...providerState.getSnapshot(), generation: 2 })
    expect(client.reset).toHaveBeenCalledTimes(2)

    sessionState.set({ ...sessionState.getSnapshot(), isAuthenticated: false })
    expect(client.reset).toHaveBeenCalledTimes(3)
    expect(descriptors[0] && enabled(descriptors[0])).toBe(false)

    controller.dispose()
    controller.dispose()
    providerState.set({ ...providerState.getSnapshot(), generation: 3 })
    sessionState.set({ ...sessionState.getSnapshot(), username: "student-c" })
    expect(client.reset).toHaveBeenCalledTimes(3)
    expect(descriptors[0] && enabled(descriptors[0])).toBe(false)
  })
})
