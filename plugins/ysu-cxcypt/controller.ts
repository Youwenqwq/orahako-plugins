import {
  hasSlice,
  type ProviderRuntimeService,
  type QueryService,
  type QuerySnapshot,
  type SessionService,
} from "@orahako/academic-sdk"
import { defineStore, type ObservableSource, type StoreInstance } from "@orahako/sdk"
import {
  createParameterizedQueryController,
  type ParameterizedQueryController,
} from "../../shared/query"
import type {
  CxcyptBatch,
  CxcyptCatalogPage,
  CxcyptClient,
  CxcyptCompetition,
  CxcyptDeclaration,
  CxcyptLibraryActivity,
  CxcyptRecord,
  CxcyptSummary,
} from "./client"

export type CxcyptTab = "records" | "declarations" | "competitions" | "activities"

export interface CxcyptUiState {
  readonly tab: CxcyptTab
  readonly batch: string | undefined
  readonly filterDrawerOpen: boolean
  readonly competitionsKeywordDraft: string
  readonly competitionsKeyword: string
  readonly competitionsPage: number
  readonly activitiesKeywordDraft: string
  readonly activitiesKeyword: string
  readonly activitiesPage: number
}

function isCxcyptTab(value: string): value is CxcyptTab {
  return (
    value === "records" ||
    value === "declarations" ||
    value === "competitions" ||
    value === "activities"
  )
}

export const cxcyptUiStore = defineStore({
  init: (): CxcyptUiState => ({
    tab: "records",
    batch: undefined,
    filterDrawerOpen: false,
    competitionsKeywordDraft: "",
    competitionsKeyword: "",
    competitionsPage: 1,
    activitiesKeywordDraft: "",
    activitiesKeyword: "",
    activitiesPage: 1,
  }),
  actions: {
    setTab(ctx, tab: string) {
      if (!isCxcyptTab(tab)) return
      ctx.set((prev) => (prev.tab === tab ? prev : { ...prev, tab, filterDrawerOpen: false }))
    },
    setBatch(ctx, batch: string | undefined) {
      ctx.set((prev) => (prev.batch === batch ? prev : { ...prev, batch }))
    },
    setFilterDrawerOpen(ctx, filterDrawerOpen: boolean) {
      ctx.set((prev) =>
        prev.filterDrawerOpen === filterDrawerOpen ? prev : { ...prev, filterDrawerOpen }
      )
    },
    setCompetitionsKeywordDraft(ctx, competitionsKeywordDraft: string) {
      ctx.set((prev) => ({ ...prev, competitionsKeywordDraft }))
    },
    searchCompetitions(ctx) {
      ctx.set((prev) => ({
        ...prev,
        competitionsKeyword: prev.competitionsKeywordDraft.trim(),
        competitionsPage: 1,
      }))
    },
    setCompetitionsPage(ctx, page: number) {
      const clamped = Math.max(1, Math.floor(page))
      ctx.set((prev) =>
        prev.competitionsPage === clamped ? prev : { ...prev, competitionsPage: clamped }
      )
    },
    setActivitiesKeywordDraft(ctx, activitiesKeywordDraft: string) {
      ctx.set((prev) => ({ ...prev, activitiesKeywordDraft }))
    },
    searchActivities(ctx) {
      ctx.set((prev) => ({
        ...prev,
        activitiesKeyword: prev.activitiesKeywordDraft.trim(),
        activitiesPage: 1,
      }))
    },
    setActivitiesPage(ctx, page: number) {
      const clamped = Math.max(1, Math.floor(page))
      ctx.set((prev) =>
        prev.activitiesPage === clamped ? prev : { ...prev, activitiesPage: clamped }
      )
    },
  },
})

export type CxcyptUiStoreInstance = StoreInstance<
  CxcyptUiState,
  typeof cxcyptUiStore.spec.actions
>

export interface CxcyptCatalogParams {
  readonly keyword: string
  readonly pageIndex: number
}

/** Keeps filtered query hooks observable while their parameters change. */
export class CxcyptDynamicQuerySource<T, P> {
  readonly source: ObservableSource<QuerySnapshot<T>>
  private readonly controller: ParameterizedQueryController<P, T>

  constructor(
    initialParams: P,
    serializeKey: (params: P) => string,
    buildSource: (params: P) => ObservableSource<QuerySnapshot<T>>
  ) {
    this.controller = createParameterizedQueryController(initialParams, buildSource, serializeKey)
    this.source = this.controller.source
  }

  setParams(params: P): void {
    this.controller.setParams(params)
  }

  dispose(): void {
    this.controller.dispose()
  }
}

export interface CxcyptControllerOptions {
  readonly provider: Pick<ProviderRuntimeService, "getSnapshot" | "subscribe">
  readonly session: Pick<SessionService, "getSnapshot" | "subscribe">
  readonly query: Pick<QueryService, "source">
  readonly client: CxcyptClient
}

export interface CxcyptController {
  readonly uiStore: CxcyptUiStoreInstance
  readonly summarySource: ObservableSource<QuerySnapshot<CxcyptSummary>>
  readonly batchesSource: ObservableSource<QuerySnapshot<CxcyptBatch[]>>
  readonly declarationsSource: ObservableSource<QuerySnapshot<CxcyptDeclaration[]>>
  readonly recordsSource: ObservableSource<QuerySnapshot<CxcyptRecord[]>>
  readonly competitionsSource: ObservableSource<QuerySnapshot<CxcyptCatalogPage<CxcyptCompetition>>>
  readonly activitiesSource: ObservableSource<
    QuerySnapshot<CxcyptCatalogPage<CxcyptLibraryActivity>>
  >
  dispose(): void
}

export function createCxcyptController(options: CxcyptControllerOptions): CxcyptController {
  const { provider, session, query, client } = options
  const uiStore = cxcyptUiStore.create()
  let disposed = false

  const isEnabled = (): boolean =>
    !disposed &&
    session.getSnapshot().isAuthenticated &&
    hasSlice(provider.getSnapshot().provider, "cas")

  const identity = (): string => {
    const sessionState = session.getSnapshot()
    const providerState = provider.getSnapshot()
    return JSON.stringify([
      sessionState.activeSchoolId,
      sessionState.username,
      sessionState.credential,
      sessionState.isAuthenticated,
      sessionState.sessionExpired,
      providerState.schoolId,
      providerState.generation,
    ])
  }
  let currentIdentity = identity()
  const resetOnIdentityChange = (): void => {
    const nextIdentity = identity()
    if (nextIdentity === currentIdentity) return
    currentIdentity = nextIdentity
    client.reset()
  }
  const unsubscribeSession = session.subscribe(resetOnIdentityChange)
  const unsubscribeProvider = provider.subscribe(resetOnIdentityChange)

  const summarySource = query.source<CxcyptSummary, "cas">({
    feature: "cxcypt-summary",
    slice: "cas",
    enabled: isEnabled,
    requireActiveSession: true,
    fetcher: () => client.querySummary(),
  })

  const batchesSource = query.source<CxcyptBatch[], "cas">({
    feature: "cxcypt-batches",
    slice: "cas",
    enabled: isEnabled,
    requireActiveSession: true,
    fetcher: () => client.queryBatches(),
  })

  const declarationsSource = query.source<CxcyptDeclaration[], "cas">({
    feature: "cxcypt-declarations",
    slice: "cas",
    enabled: isEnabled,
    requireActiveSession: true,
    fetcher: () => client.queryDeclarations(),
  })

  const recordsProxy = new CxcyptDynamicQuerySource<CxcyptRecord[], string | undefined>(
    undefined,
    (batch) => batch ?? "__current__",
    (batch) =>
      query.source<CxcyptRecord[], "cas">({
        feature: "cxcypt-records",
        slice: "cas",
        params: batch === "all" ? { all: true } : batch ? { batchId: batch } : undefined,
        enabled: isEnabled,
        requireActiveSession: true,
        fetcher: () =>
          batch === "all"
            ? client.queryAllRecords()
            : client.queryRecords(batch ? { batchId: batch } : undefined),
      })
  )

  const competitionsProxy = new CxcyptDynamicQuerySource<
    CxcyptCatalogPage<CxcyptCompetition>,
    CxcyptCatalogParams
  >({ keyword: "", pageIndex: 1 }, (params) => `${params.keyword}|${params.pageIndex}`, (params) =>
    query.source<CxcyptCatalogPage<CxcyptCompetition>, "cas">({
      feature: "cxcypt-competitions",
      slice: "cas",
      params,
      enabled: isEnabled,
      requireActiveSession: true,
      fetcher: () =>
        client.queryCompetitions({ itemName: params.keyword, pageIndex: params.pageIndex }),
    })
  )

  const activitiesProxy = new CxcyptDynamicQuerySource<
    CxcyptCatalogPage<CxcyptLibraryActivity>,
    CxcyptCatalogParams
  >({ keyword: "", pageIndex: 1 }, (params) => `${params.keyword}|${params.pageIndex}`, (params) =>
    query.source<CxcyptCatalogPage<CxcyptLibraryActivity>, "cas">({
      feature: "cxcypt-library-activities",
      slice: "cas",
      params,
      enabled: isEnabled,
      requireActiveSession: true,
      fetcher: () =>
        client.queryLibraryActivities({ name: params.keyword, pageIndex: params.pageIndex }),
    })
  )

  const unsubscribeStore = uiStore.source.subscribe(() => {
    const state = uiStore.source.getSnapshot()
    recordsProxy.setParams(state.batch)
    competitionsProxy.setParams({
      keyword: state.competitionsKeyword,
      pageIndex: state.competitionsPage,
    })
    activitiesProxy.setParams({
      keyword: state.activitiesKeyword,
      pageIndex: state.activitiesPage,
    })
  })

  return {
    uiStore,
    summarySource,
    batchesSource,
    declarationsSource,
    recordsSource: recordsProxy.source,
    competitionsSource: competitionsProxy.source,
    activitiesSource: activitiesProxy.source,
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribeSession()
      unsubscribeProvider()
      unsubscribeStore()
      recordsProxy.dispose()
      competitionsProxy.dispose()
      activitiesProxy.dispose()
      uiStore.dispose()
    },
  }
}
