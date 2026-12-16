import { describe, expect, it, vi } from "vitest"
import {
  type AcademicSliceKey,
  type ProviderRuntimeService,
  type ProviderRuntimeSnapshot,
  type QueryDescriptor,
  type QueryService,
  type QuerySnapshot,
  type SchoolProvider,
  type SessionService,
  type SessionSnapshot,
} from "@orahako/academic-sdk"
import { createObservableSource, type ObservableSource } from "@orahako/sdk"
import { createIdleQuerySnapshot } from "../../shared/query"
import type { XgxtProtocol } from "./client"
import { computeRadarPercent, createXgxtSources, formatTermLabel, formatTermValue } from "./sources"

const terms = [
  { year: "2025-2026", term: "1", yearDisplay: "2025-2026学年", termDisplay: "第一学期" },
  { year: "2024-2025", term: "2", yearDisplay: "2024-2025学年", termDisplay: "第二学期" },
]

function successSnapshot<T>(data: T): QuerySnapshot<T> {
  return {
    status: "success",
    data,
    error: null,
    isLoading: false,
    isRefreshing: false,
    isStale: false,
    updatedAt: Date.now(),
    refresh: async () => data,
  }
}

interface QueryHarness {
  readonly query: QueryService
  readonly descriptors: QueryDescriptor<unknown>[]
}

function createQueryHarness(): QueryHarness {
  const descriptors: QueryDescriptor<unknown>[] = []
  const query: QueryService = {
    source<T, K extends AcademicSliceKey>(descriptor: QueryDescriptor<T, K>): ObservableSource<QuerySnapshot<T>> {
      descriptors.push(descriptor as unknown as QueryDescriptor<unknown>)
      const state = createObservableSource<QuerySnapshot<T>>(createIdleQuerySnapshot<T>())
      let started = false
      let subscribers = 0
      return {
        getSnapshot: state.getSnapshot,
        subscribe: (listener) => {
          const unsubscribe = state.subscribe(listener)
          subscribers += 1
          const enabled =
            typeof descriptor.enabled === "function" ? descriptor.enabled() : descriptor.enabled !== false
          if (subscribers === 1 && !started && enabled) {
            started = true
            state.set({
              ...createIdleQuerySnapshot<T>(),
              status: "loading",
              isLoading: true,
            })
            void descriptor.fetcher(null as unknown as SchoolProvider).then(
              (data) => state.set(successSnapshot(data)),
              (error: unknown) =>
                state.set({
                  ...createIdleQuerySnapshot<T>(),
                  status: "error",
                  error: error instanceof Error ? error : new Error(String(error)),
                })
            )
          }
          return () => {
            subscribers -= 1
            unsubscribe()
          }
        },
      }
    },
    activity: createObservableSource({ loadingCount: 0, refreshingCount: 0, staleCount: 0 }),
    policy: () => ({ ttl: 0, persist: false }),
    registerPolicy: () => () => {},
    invalidate: () => {},
    key: () => [],
    cacheKey: () => "",
    readPersistent: () => null,
    writePersistent: () => {},
    clearPersistent: () => {},
  }
  return { query, descriptors }
}

function createSession(initial: Partial<SessionSnapshot> = {}) {
  const state = createObservableSource<SessionSnapshot>({
    activeSchoolId: "ysu",
    credential: "credential-old",
    username: "student-old",
    isAuthenticated: true,
    sessionExpired: false,
    hasHydrated: true,
    artifacts: {},
    ...initial,
  })
  const session = { state, getSnapshot: state.getSnapshot } as unknown as SessionService
  return { state, session }
}

function createProvider(withCas = true) {
  const provider = {
    id: "ysu",
    slices: withCas ? { cas: { acquireServiceTicket: async () => ({ ticket: "ST", redirectUrl: "" }) } } : {},
  } as unknown as SchoolProvider
  const state = createObservableSource<ProviderRuntimeSnapshot>({
    status: "ready",
    schoolId: "ysu",
    provider,
    error: null,
    generation: 1,
  })
  const runtime = { state, getSnapshot: state.getSnapshot } as unknown as ProviderRuntimeService
  return { state, runtime }
}

function createClient() {
  const queryEvaluationTerms = vi.fn(async () => terms)
  const queryEvaluationResult = vi.fn(async (year = "", term = "") => ({
    totalScore: year === "2024-2025" ? "88.5" : "93.2",
    classRank: 2,
    classSize: 32,
    gradeRank: 7,
    gradeSize: 160,
    year,
    term,
    indicators: [{ name: "智育素质", score: "64.7", rank: 2 }],
  }))
  const queryEvaluationIndicators = vi.fn(async () => [
    { name: "智育素质", score: "64.7", maxScore: "70", proportion: "70%" },
  ])
  const queryEvaluationRadar = vi.fn(async () => [
    { name: "智育", personal: "64.7", average: "58.2", maxScore: "70" },
  ])
  const queryYearScoreStatics = vi.fn(async () => [
    { ...terms[0], score: "93.2" },
  ])
  const queryAcademicReportYears = vi.fn(async () => ({
    years: terms.map((item) => ({ year: item.year, yearDisplay: item.yearDisplay })),
    defaultYear: terms[0].year,
  }))
  const queryAcademicReport = vi.fn(async (year = "") => ({
    entries: [
      {
        courseName: year === terms[1].year ? "离散数学" : "算法设计与分析",
        score: "95",
        credit: "4",
      },
    ],
    totalSize: 1,
    pageNumber: 1,
    pageSize: 100,
  }))
  const resetXgxt = vi.fn()
  const client = {
    queryEvaluationTerms,
    queryEvaluationResult,
    queryEvaluationIndicators,
    queryEvaluationRadar,
    queryYearScoreStatics,
    queryAcademicReportYears,
    queryAcademicReport,
    resetXgxt,
  } as unknown as XgxtProtocol
  return {
    client,
    queryEvaluationTerms,
    queryEvaluationResult,
    queryEvaluationIndicators,
    queryEvaluationRadar,
    queryYearScoreStatics,
    queryAcademicReportYears,
    queryAcademicReport,
    resetXgxt,
  }
}

describe("ysu-xgxt query sources", () => {
  it("uses the direct client with auth+CAS gating and rebinds term, radar, indicator, and report queries", async () => {
    const queryHarness = createQueryHarness()
    const { session } = createSession()
    const { runtime } = createProvider()
    const client = createClient()
    const sources = createXgxtSources({
      query: queryHarness.query,
      session,
      provider: runtime,
      client: client.client,
    })
    const subscriptions = [sources.selectedTermSource.subscribe(() => {})]
    // Simulate a persisted terms cache resolving before the tab's query mounts.
    await vi.waitFor(() => expect(sources.selectedTermSource.getSnapshot()).not.toBeNull())
    subscriptions.push(
      sources.resultSource.subscribe(() => {}),
      sources.indicatorsSource.subscribe(() => {}),
      sources.radarSource.subscribe(() => {}),
      sources.yearScoresSource.subscribe(() => {}),
      sources.reportSource.subscribe(() => {})
    )

    await vi.waitFor(() => {
      expect(sources.selectedTermSource.getSnapshot()).toEqual({ year: terms[0].year, term: "1" })
      expect(sources.resultSource.getSnapshot().data?.totalScore).toBe("93.2")
      expect(sources.reportSource.getSnapshot().data?.entries[0]?.courseName).toBe("算法设计与分析")
    })
    expect(client.queryEvaluationResult).toHaveBeenCalledWith(terms[0].year, "1")
    expect(client.queryEvaluationIndicators).toHaveBeenCalledWith(terms[0].year, "1")
    expect(client.queryEvaluationRadar).toHaveBeenCalledWith(terms[0].year, "1")
    expect(client.queryYearScoreStatics).toHaveBeenCalledTimes(1)
    expect(client.queryAcademicReport).toHaveBeenCalledWith(terms[0].year)
    expect(
      Object.is(
        sources.selectedTermSource.getSnapshot(),
        sources.selectedTermSource.getSnapshot()
      )
    ).toBe(true)

    sources.selectTerm({ year: terms[1].year, term: "2" })
    sources.selectReportYear(terms[1].year)
    await vi.waitFor(() => {
      expect(sources.resultSource.getSnapshot().data?.totalScore).toBe("88.5")
      expect(sources.reportSource.getSnapshot().data?.entries[0]?.courseName).toBe("离散数学")
    })
    expect(client.queryEvaluationResult).toHaveBeenCalledWith(terms[1].year, "2")
    expect(client.queryEvaluationIndicators).toHaveBeenCalledWith(terms[1].year, "2")
    expect(client.queryEvaluationRadar).toHaveBeenCalledWith(terms[1].year, "2")
    expect(client.queryAcademicReport).toHaveBeenCalledWith(terms[1].year)
    expect(queryHarness.descriptors.every((descriptor) => descriptor.slice === undefined)).toBe(true)
    expect(queryHarness.descriptors.every((descriptor) => descriptor.requireActiveSession)).toBe(true)

    for (const unsubscribe of subscriptions) unsubscribe()
    sources.dispose()
    expect(sources.selectedTermSource.getSnapshot()).toBeNull()
    expect(sources.resultSource.getSnapshot().status).toBe("idle")
  })

  it("resets the CAS jar, term inflight cache, and user selections when identity changes", async () => {
    const queryHarness = createQueryHarness()
    const { state: sessionState, session } = createSession()
    const { runtime } = createProvider()
    const client = createClient()
    const sources = createXgxtSources({
      query: queryHarness.query,
      session,
      provider: runtime,
      client: client.client,
    })
    const unsubscribe = sources.selectedTermSource.subscribe(() => {})
    const unsubscribeReportYear = sources.selectedReportYearSource.subscribe(() => {})
    await vi.waitFor(() => {
      expect(sources.selectedTermSource.getSnapshot()).not.toBeNull()
      expect(sources.selectedReportYearSource.getSnapshot()).toBe(terms[0].year)
    })

    sources.selectTerm({ year: terms[1].year, term: "2" })
    sources.selectReportYear(terms[1].year)
    expect(sources.selectedTermSource.getSnapshot()).toEqual({ year: terms[1].year, term: "2" })
    sessionState.set({
      ...sessionState.getSnapshot(),
      username: "student-new",
      credential: "credential-new",
    })

    expect(client.resetXgxt).toHaveBeenCalledTimes(1)
    expect(sources.selectedTermSource.getSnapshot()).toEqual({ year: terms[0].year, term: "1" })
    expect(sources.selectedReportYearSource.getSnapshot()).toBe(terms[0].year)
    unsubscribe()
    unsubscribeReportYear()
    sources.dispose()
  })

  it("disables every source without authentication or the CAS slice", () => {
    const queryHarness = createQueryHarness()
    const { state: sessionState, session } = createSession({ isAuthenticated: false })
    const { state: providerState, runtime } = createProvider(false)
    const client = createClient()
    const sources = createXgxtSources({
      query: queryHarness.query,
      session,
      provider: runtime,
      client: client.client,
    })
    const unsubscribe = sources.termsSource.subscribe(() => {})
    const termsDescriptor = queryHarness.descriptors.find(
      (descriptor) => descriptor.feature === "comprehensive-terms"
    )!
    const enabled = termsDescriptor.enabled as () => boolean

    expect(enabled()).toBe(false)
    expect(client.queryEvaluationTerms).not.toHaveBeenCalled()
    sessionState.set({ ...sessionState.getSnapshot(), isAuthenticated: true })
    expect(enabled()).toBe(false)
    providerState.set({
      ...providerState.getSnapshot(),
      provider: createProvider(true).state.getSnapshot().provider,
    })
    expect(enabled()).toBe(true)
    unsubscribe()
    sources.dispose()
  })

  it("keeps formatting and radar values safe at boundaries", () => {
    expect(formatTermValue(terms[0])).toBe("2025-2026-1")
    expect(formatTermLabel(terms[0])).toBe("2025-2026学年 第一学期")
    expect(formatTermLabel({ ...terms[0], yearDisplay: "", termDisplay: "" })).toBe("2025-2026-1")
    expect(computeRadarPercent(85, 100)).toBe(85)
    expect(computeRadarPercent(120, 100)).toBe(100)
    expect(computeRadarPercent(-1, 100)).toBe(0)
    expect(computeRadarPercent(50, 0)).toBe(0)
    expect(computeRadarPercent(Number.NaN, 100)).toBe(0)
  })
})
