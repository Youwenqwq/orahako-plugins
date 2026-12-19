import { hasSlice, requireSlice, type SchoolProvider } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import { Hammer } from "lucide-react"
import { refreshActiveQueries } from "../../shared/query"
import { LdxtClient, type EnrollableActivity, type LaborRecord, type LaborSummary } from "./client"
import { laborDictionary, type LaborDictionary } from "./dictionary"
import manifest from "./manifest.json"
import {
  summarizeLaborYear,
  type LaborYearReviewService,
  type YearReviewSummary,
} from "./year-review"
import {
  LaborPage,
  laborUiStore,
  type LaborPageInject,
  type LaborPageProps,
  type LaborTab,
  type LaborUiState,
  type LaborUiStoreInstance,
} from "./page"

export const LDXT_PLUGIN_ID = "ysu.ldxt"

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    laborYearReview: LaborYearReviewService
  }
}

export type { LaborYearReviewService, YearReviewSummary }

const ONE_HOUR_TTL_MS = 60 * 60 * 1000
const SIX_HOUR_TTL_MS = 6 * ONE_HOUR_TTL_MS

export type {
  LaborDictionary,
  LaborPageInject,
  LaborPageProps,
  LaborTab,
  LaborUiState,
  LaborUiStoreInstance,
}

export const ldxtPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, i18n, provider, session, query } = ctx
    i18n.register(laborDictionary)

    let disposed = false
    const uiStore = laborUiStore.create()
    const client = new LdxtClient(
      {
        createCookieJar: () => session.createCookieJar(),
        fetchWithJar: (jar, request) => session.fetchWithJar(jar, request),
      },
      () => requireSlice(provider.getActive(), "cas")
    )

    query.registerPolicy("labor-summary", {
      ttl: SIX_HOUR_TTL_MS,
      persist: true,
    })
    query.registerPolicy("labor-records", {
      ttl: SIX_HOUR_TTL_MS,
      persist: true,
    })
    query.registerPolicy("labor-activities", {
      ttl: ONE_HOUR_TTL_MS,
      persist: true,
    })

    const isEnabled = (): boolean =>
      !disposed &&
      session.getSnapshot().isAuthenticated &&
      hasSlice(provider.getSnapshot().provider, "cas")

    const summarySource = query.source<LaborSummary>({
      feature: "labor-summary",
      enabled: isEnabled,
      requireActiveSession: true,
      fetcher: () => client.queryLaborSummary(),
    })
    const recordsSource = query.source<LaborRecord[]>({
      feature: "labor-records",
      enabled: isEnabled,
      requireActiveSession: true,
      fetcher: () => client.queryLaborRecords(),
    })
    const activitiesSource = query.source<EnrollableActivity[]>({
      feature: "labor-activities",
      enabled: isEnabled,
      requireActiveSession: true,
      fetcher: () => client.queryEnrollableActivities(),
    })

    ctx.set("laborYearReview", {
      async summarize(year, through) {
        const requestIdentity = JSON.stringify([
          readSessionIdentity(),
          provider.getSnapshot().schoolId,
          provider.getSnapshot().generation,
        ])
        const records = await client.queryAllLaborRecords()
        const responseIdentity = JSON.stringify([
          readSessionIdentity(),
          provider.getSnapshot().schoolId,
          provider.getSnapshot().generation,
        ])
        if (requestIdentity !== responseIdentity) {
          throw new Error("Session changed while preparing the labor year review")
        }
        return summarizeLaborYear(records, year, through)
      },
    })

    ui.registerPage(
      {
        id: "index",
        route: "labor",
        title: "劳动教育",
        titleKey: "labor.title",
        requiresProvider: true,
        dictionary: laborDictionary,
        store: uiStore,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): LaborPageInject => ({
          hooks: {
            summary: summarySource,
            records: recordsSource,
            activities: activitiesSource,
          },
        }),
      },
      LaborPage
    )

    ui.registerNavigation({
      id: "labor",
      title: "劳动教育",
      titleKey: "labor.nav",
      page: "index",
      icon: Hammer,
      group: "platform",
      order: 10,
    })

    let sessionIdentity = readSessionIdentity()
    let activeProvider: SchoolProvider | null = provider.getSnapshot().provider
    let providerGeneration = provider.getSnapshot().generation

    function readSessionIdentity(): string {
      const snapshot = session.getSnapshot()
      return JSON.stringify([
        snapshot.activeSchoolId,
        snapshot.username,
        snapshot.credential,
        snapshot.isAuthenticated,
      ])
    }

    const unsubscribeSession = session.subscribe(() => {
      const nextIdentity = readSessionIdentity()
      if (nextIdentity === sessionIdentity) return
      sessionIdentity = nextIdentity
      client.reset()
    })
    const unsubscribeProvider = provider.subscribe(() => {
      const snapshot = provider.getSnapshot()
      if (snapshot.provider === activeProvider && snapshot.generation === providerGeneration) return
      activeProvider = snapshot.provider
      providerGeneration = snapshot.generation
      client.reset()
    })

    ctx.effect(() => () => {
      disposed = true
      unsubscribeSession()
      unsubscribeProvider()
      client.reset()
      uiStore.dispose()
    })
  },
})

export default ldxtPlugin
