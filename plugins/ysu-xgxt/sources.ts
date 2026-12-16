import {
  hasSlice,
  type ComprehensiveIndicatorDetail,
  type ComprehensiveRadarItem,
  type ComprehensiveReportPage,
  type ComprehensiveReportYears,
  type ComprehensiveResult,
  type ComprehensiveTerm,
  type ComprehensiveYearScore,
  type ProviderRuntimeService,
  type QueryService,
  type QuerySnapshot,
  type SessionService,
} from "@orahako/academic-sdk"
import { createObservableSource, type ObservableSource } from "@orahako/sdk"
import {
  createIdleQuerySnapshot,
  createParameterizedQueryController,
} from "../../shared/query"
import type { XgxtProtocol } from "./client"

export interface XgxtTermSelection {
  readonly year: string
  readonly term: string
}

export function formatTermValue(item: XgxtTermSelection): string {
  return `${item.year}-${item.term}`
}

export function formatTermLabel(item: ComprehensiveTerm): string {
  return (
    [item.yearDisplay, item.termDisplay].filter(Boolean).join(" ") || `${item.year}-${item.term}`
  )
}

export function computeRadarPercent(value: number, max: number): number {
  if (max <= 0 || !Number.isFinite(value) || !Number.isFinite(max)) return 0
  return Math.max(0, Math.min(100, (value / max) * 100))
}

interface ParameterizedSourceController<T> {
  readonly source: ObservableSource<QuerySnapshot<T>>
  dispose(): void
}

function createParameterizedSource<P, T>(options: {
  readonly paramSource: ObservableSource<P | null>
  readonly paramKey: (param: P) => string
  readonly createInner: (param: P) => ObservableSource<QuerySnapshot<T>>
}): ParameterizedSourceController<T> {
  const idleSnapshot = createIdleQuerySnapshot<T>()
  const idleSource = createObservableSource<QuerySnapshot<T>>(idleSnapshot)
  const controller = createParameterizedQueryController<P | null, T>(
    null,
    (param) => (param === null ? idleSource : options.createInner(param)),
    (param) => (param === null ? "" : options.paramKey(param))
  )
  const listeners = new Set<() => void>()
  let unsubParams: (() => void) | null = null
  let unsubController: (() => void) | null = null
  let currentParamKey: string | null = null
  let disposed = false

  const syncParams = (): void => {
    if (disposed) return
    const param = options.paramSource.getSnapshot()
    const key = param === null ? "" : options.paramKey(param)
    if (key === currentParamKey) return
    currentParamKey = key
    controller.setParams(param)
  }

  return {
    source: {
      getSnapshot: () => {
        if (disposed) return idleSnapshot
        syncParams()
        return controller.source.getSnapshot()
      },
      subscribe: (listener) => {
        if (disposed) return () => {}
        listeners.add(listener)
        if (listeners.size === 1) {
          unsubController = controller.source.subscribe(() => {
            for (const fn of [...listeners]) fn()
          })
          unsubParams = options.paramSource.subscribe(syncParams)
          syncParams()
        }
        return () => {
          listeners.delete(listener)
          if (listeners.size === 0) {
            unsubParams?.()
            unsubController?.()
            unsubParams = null
            unsubController = null
            currentParamKey = null
          }
        }
      },
    },
    dispose() {
      if (disposed) return
      disposed = true
      unsubParams?.()
      unsubController?.()
      unsubParams = null
      unsubController = null
      listeners.clear()
      controller.dispose()
    },
  }
}

export interface XgxtSources {
  readonly termsSource: ObservableSource<QuerySnapshot<ComprehensiveTerm[]>>
  readonly selectedTermSource: ObservableSource<XgxtTermSelection | null>
  readonly resultSource: ObservableSource<QuerySnapshot<ComprehensiveResult>>
  readonly indicatorsSource: ObservableSource<QuerySnapshot<ComprehensiveIndicatorDetail[]>>
  readonly radarSource: ObservableSource<QuerySnapshot<ComprehensiveRadarItem[]>>
  readonly yearScoresSource: ObservableSource<QuerySnapshot<ComprehensiveYearScore[]>>
  readonly reportYearsSource: ObservableSource<QuerySnapshot<ComprehensiveReportYears>>
  readonly selectedReportYearSource: ObservableSource<string | null>
  readonly reportSource: ObservableSource<QuerySnapshot<ComprehensiveReportPage>>
  readonly selectTerm: (term: XgxtTermSelection) => void
  readonly selectReportYear: (year: string) => void
  readonly dispose: () => void
}

export function createXgxtSources(deps: {
  readonly query: QueryService
  readonly provider: ProviderRuntimeService
  readonly session: SessionService
  readonly client: XgxtProtocol
}): XgxtSources {
  const { query, provider, session, client } = deps
  let disposed = false

  const isSliceEnabled = (): boolean =>
    !disposed && session.getSnapshot().isAuthenticated && hasSlice(provider.getSnapshot().provider, "cas")

  const termsSource = query.source<ComprehensiveTerm[]>({
    feature: "comprehensive-terms",
    enabled: isSliceEnabled,
    requireActiveSession: true,
    fetcher: () => client.queryEvaluationTerms(),
  })

  const yearScoresSource = query.source<ComprehensiveYearScore[]>({
    feature: "comprehensive-year-scores",
    enabled: isSliceEnabled,
    requireActiveSession: true,
    fetcher: () => client.queryYearScoreStatics(),
  })

  const reportYearsSource = query.source<ComprehensiveReportYears>({
    feature: "comprehensive-report-years",
    enabled: isSliceEnabled,
    requireActiveSession: true,
    fetcher: () => client.queryAcademicReportYears(),
  })

  const userTermSource = createObservableSource<XgxtTermSelection | null>(null)
  const userReportYearSource = createObservableSource<string | null>(null)

  const computeIdentityKey = (): string => {
    const currentSession = session.getSnapshot()
    const currentProvider = provider.getSnapshot()
    return `${currentSession.activeSchoolId ?? ""}|${currentSession.username ?? ""}|${currentSession.credential ?? ""}|${currentProvider.generation}`
  }

  let lastIdentityKey = computeIdentityKey()
  const resetOnIdentityChange = (): void => {
    if (disposed) return
    const nextKey = computeIdentityKey()
    if (nextKey === lastIdentityKey) return
    lastIdentityKey = nextKey
    client.resetXgxt()
    cachedTermRef = null
    userTermSource.set(null)
    userReportYearSource.set(null)
  }

  const unsubSession = session.state.subscribe(resetOnIdentityChange)
  const unsubProvider = provider.state.subscribe(resetOnIdentityChange)

  let cachedTermRef: XgxtTermSelection | null = null
  const resolveEffectiveTerm = (): XgxtTermSelection | null => {
    if (disposed) return null
    const explicit = userTermSource.getSnapshot()
    const loadedTerms = termsSource.getSnapshot().data
    let targetYear: string | null = null
    let targetTerm: string | null = null

    if (
      explicit &&
      (!loadedTerms || loadedTerms.some((item) => item.year === explicit.year && item.term === explicit.term))
    ) {
      targetYear = explicit.year
      targetTerm = explicit.term
    }
    if (targetYear === null || targetTerm === null) {
      const first = loadedTerms?.[0]
      if (first) {
        targetYear = first.year
        targetTerm = first.term
      }
    }
    if (targetYear === null || targetTerm === null) {
      cachedTermRef = null
      return null
    }
    if (cachedTermRef?.year === targetYear && cachedTermRef.term === targetTerm) return cachedTermRef
    cachedTermRef = { year: targetYear, term: targetTerm }
    return cachedTermRef
  }

  const termListeners = new Set<() => void>()
  let unsubTermDeps: (() => void) | null = null
  const selectedTermSource: ObservableSource<XgxtTermSelection | null> = {
    getSnapshot: resolveEffectiveTerm,
    subscribe: (listener) => {
      termListeners.add(listener)
      if (termListeners.size === 1) {
        const notify = (): void => {
          for (const fn of [...termListeners]) fn()
        }
        const offUser = userTermSource.subscribe(notify)
        const offTerms = termsSource.subscribe(notify)
        unsubTermDeps = () => {
          offUser()
          offTerms()
        }
      }
      return () => {
        termListeners.delete(listener)
        if (termListeners.size === 0) {
          unsubTermDeps?.()
          unsubTermDeps = null
        }
      }
    },
  }

  const resolveEffectiveReportYear = (): string | null => {
    if (disposed) return null
    const explicit = userReportYearSource.getSnapshot()
    const loadedYears = reportYearsSource.getSnapshot().data
    if (
      explicit !== null &&
      explicit.length > 0 &&
      (!loadedYears || loadedYears.years.some((item) => item.year === explicit))
    ) {
      return explicit
    }
    const fallback = loadedYears?.defaultYear || loadedYears?.years[0]?.year
    return fallback && fallback.length > 0 ? fallback : null
  }

  const reportYearListeners = new Set<() => void>()
  let unsubReportYearDeps: (() => void) | null = null
  const selectedReportYearSource: ObservableSource<string | null> = {
    getSnapshot: resolveEffectiveReportYear,
    subscribe: (listener) => {
      reportYearListeners.add(listener)
      if (reportYearListeners.size === 1) {
        const notify = (): void => {
          for (const fn of [...reportYearListeners]) fn()
        }
        const offUser = userReportYearSource.subscribe(notify)
        const offYears = reportYearsSource.subscribe(notify)
        unsubReportYearDeps = () => {
          offUser()
          offYears()
        }
      }
      return () => {
        reportYearListeners.delete(listener)
        if (reportYearListeners.size === 0) {
          unsubReportYearDeps?.()
          unsubReportYearDeps = null
        }
      }
    },
  }

  const resultController = createParameterizedSource<XgxtTermSelection, ComprehensiveResult>({
    paramSource: selectedTermSource,
    paramKey: (param) => `${param.year}|${param.term}`,
    createInner: (param) =>
      query.source<ComprehensiveResult>({
        feature: "comprehensive-result",
        params: { year: param.year, term: param.term },
        enabled: isSliceEnabled,
        requireActiveSession: true,
        fetcher: () => client.queryEvaluationResult(param.year, param.term),
      }),
  })

  const indicatorsController = createParameterizedSource<
    XgxtTermSelection,
    ComprehensiveIndicatorDetail[]
  >({
    paramSource: selectedTermSource,
    paramKey: (param) => `${param.year}|${param.term}`,
    createInner: (param) =>
      query.source<ComprehensiveIndicatorDetail[]>({
        feature: "comprehensive-indicators",
        params: { year: param.year, term: param.term },
        enabled: isSliceEnabled,
        requireActiveSession: true,
        fetcher: () => client.queryEvaluationIndicators(param.year, param.term),
      }),
  })

  const radarController = createParameterizedSource<XgxtTermSelection, ComprehensiveRadarItem[]>({
    paramSource: selectedTermSource,
    paramKey: (param) => `${param.year}|${param.term}`,
    createInner: (param) =>
      query.source<ComprehensiveRadarItem[]>({
        feature: "comprehensive-radar",
        params: { year: param.year, term: param.term },
        enabled: isSliceEnabled,
        requireActiveSession: true,
        fetcher: () => client.queryEvaluationRadar(param.year, param.term),
      }),
  })

  const reportController = createParameterizedSource<string, ComprehensiveReportPage>({
    paramSource: selectedReportYearSource,
    paramKey: (year) => year,
    createInner: (year) =>
      query.source<ComprehensiveReportPage>({
        feature: "comprehensive-report",
        params: { year },
        enabled: () => isSliceEnabled() && year.length > 0,
        requireActiveSession: true,
        fetcher: () => client.queryAcademicReport(year),
      }),
  })

  const selectTerm = (term: XgxtTermSelection): void => {
    if (!disposed) userTermSource.set({ year: term.year, term: term.term })
  }

  const selectReportYear = (year: string): void => {
    if (!disposed && year) userReportYearSource.set(year)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsubSession()
    unsubProvider()
    resultController.dispose()
    indicatorsController.dispose()
    radarController.dispose()
    reportController.dispose()
    unsubTermDeps?.()
    unsubReportYearDeps?.()
    unsubTermDeps = null
    unsubReportYearDeps = null
    termListeners.clear()
    reportYearListeners.clear()
  }

  return {
    termsSource,
    selectedTermSource,
    resultSource: resultController.source,
    indicatorsSource: indicatorsController.source,
    radarSource: radarController.source,
    yearScoresSource,
    reportYearsSource,
    selectedReportYearSource,
    reportSource: reportController.source,
    selectTerm,
    selectReportYear,
    dispose,
  }
}
