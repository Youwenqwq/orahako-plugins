import { Lightbulb } from "lucide-react"
import { requireSlice } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import { refreshActiveQueries } from "../../shared/query"
import { createCxcyptClient } from "./client"
import {
  createCxcyptController,
  type CxcyptController,
  type CxcyptControllerOptions,
  type CxcyptTab,
  type CxcyptUiState,
  type CxcyptUiStoreInstance,
} from "./controller"
import { cxcyptDictionary, type CxcyptDictionary } from "./dictionary"
import { CxcyptHeaderActions, type CxcyptHeaderActionsInject } from "./header-actions"
import manifest from "./manifest.json"
import {
  summarizeInnovationYear,
  type InnovationYearReviewService,
  type YearReviewSummary,
} from "./year-review"
import { CxcyptPage, type CxcyptPageInject, type CxcyptPageProps } from "./page"
import "./slots"

export const CXCYPT_PLUGIN_ID = "ysu.cxcypt"

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    innovationYearReview: InnovationYearReviewService
  }
}

export type { InnovationYearReviewService, YearReviewSummary }

const ONE_HOUR_TTL_MS = 1000 * 60 * 60
const SIX_HOUR_TTL_MS = 1000 * 60 * 60 * 6
const DEFAULT_TTL_MS = 1000 * 60 * 60 * 24

export type {
  CxcyptController,
  CxcyptControllerOptions,
  CxcyptDictionary,
  CxcyptHeaderActionsInject,
  CxcyptPageInject,
  CxcyptPageProps,
  CxcyptTab,
  CxcyptUiState,
  CxcyptUiStoreInstance,
}

export const cxcyptPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, provider, session, query } = ctx
    i18n.register(cxcyptDictionary)

    query.registerPolicy("cxcypt-summary", {
      ttl: SIX_HOUR_TTL_MS,
      persist: true,
    })
    query.registerPolicy("cxcypt-batches", {
      ttl: DEFAULT_TTL_MS,
      persist: true,
    })
    query.registerPolicy("cxcypt-declarations", {
      ttl: ONE_HOUR_TTL_MS,
      persist: true,
    })
    query.registerPolicy("cxcypt-records", {
      ttl: SIX_HOUR_TTL_MS,
      persist: true,
    })
    query.registerPolicy("cxcypt-competitions", {
      ttl: DEFAULT_TTL_MS,
      persist: true,
    })
    query.registerPolicy("cxcypt-library-activities", {
      ttl: DEFAULT_TTL_MS,
      persist: true,
    })

    const client = createCxcyptClient({
      session,
      getCas: () => requireSlice(provider.getActive(), "cas"),
    })
    const controller = createCxcyptController({
      provider,
      session,
      query,
      client,
    })

    ctx.set("innovationYearReview", {
      async summarize(year, _through) {
        const sessionState = session.getSnapshot()
        const providerState = provider.getSnapshot()
        const requestIdentity = JSON.stringify([
          sessionState.activeSchoolId,
          sessionState.username,
          sessionState.credential,
          sessionState.isAuthenticated,
          providerState.schoolId,
          providerState.generation,
        ])
        const records = await client.queryAllRecords(String(year))
        const nextSessionState = session.getSnapshot()
        const nextProviderState = provider.getSnapshot()
        const responseIdentity = JSON.stringify([
          nextSessionState.activeSchoolId,
          nextSessionState.username,
          nextSessionState.credential,
          nextSessionState.isAuthenticated,
          nextProviderState.schoolId,
          nextProviderState.generation,
        ])
        if (requestIdentity !== responseIdentity) {
          throw new Error("Session changed while preparing the innovation year review")
        }
        return summarizeInnovationYear(records, year)
      },
    })

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "cxcypt-header-actions",
          slot: "shell.header.actions",
          page: "index",
          dictionary: cxcyptDictionary,
          store: controller.uiStore,
          inject: (): CxcyptHeaderActionsInject => ({
            hooks: {
              location: router.current,
              provider: provider.state,
              batches: controller.batchesSource,
            },
            pluginId: CXCYPT_PLUGIN_ID,
          }),
        },
        CxcyptHeaderActions
      )
    )

    ui.registerPage(
      {
        id: "index",
        route: "cxcypt",
        title: "双创学分",
        titleKey: "cxcypt.title",
        dictionary: cxcyptDictionary,
        store: controller.uiStore,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): CxcyptPageInject => ({
          hooks: {
            summary: controller.summarySource,
            batches: controller.batchesSource,
            declarations: controller.declarationsSource,
            records: controller.recordsSource,
            competitions: controller.competitionsSource,
            activities: controller.activitiesSource,
          },
        }),
      },
      CxcyptPage
    )

    ui.registerNavigation({
      id: "cxcypt",
      title: "双创学分",
      titleKey: "cxcypt.nav",
      page: "index",
      icon: Lightbulb,
      group: "platform",
      order: 20,
    })

    ctx.effect(() => () => {
      controller.dispose()
      client.reset()
    })
  },
})

export default cxcyptPlugin
