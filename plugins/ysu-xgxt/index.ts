import { requireSlice } from "@orahako/academic-sdk"
import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import { Gauge } from "lucide-react"
import { refreshActiveQueries } from "../../shared/query"
import { XgxtClient } from "./client"
import { xgxtDictionary, type XgxtDictionary } from "./dictionary"
import { XgxtHeaderActions, type XgxtHeaderActionsInject } from "./header-actions"
import manifest from "./manifest.json"
import { XgxtPage, type XgxtPageInject, type XgxtPageProps } from "./page"
import { createXgxtSources, type XgxtSources, type XgxtTermSelection } from "./sources"
import "./slots"
import { xgxtViewStore } from "./view-store"

export const XGXT_PLUGIN_ID = "ysu.xgxt"

const SIX_HOUR_TTL_MS = 1000 * 60 * 60 * 6
const DEFAULT_TTL_MS = 1000 * 60 * 60 * 24

export type {
  XgxtDictionary,
  XgxtHeaderActionsInject,
  XgxtPageInject,
  XgxtPageProps,
  XgxtSources,
  XgxtTermSelection,
}

export const xgxtPlugin = definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["ui", "slots", "router", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, slots, router, i18n, provider, session, query } = ctx
    i18n.register(xgxtDictionary)

    query.registerPolicy("comprehensive-terms", { ttl: DEFAULT_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-result", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-indicators", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-radar", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-year-scores", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-report-years", { ttl: DEFAULT_TTL_MS, persist: true })
    query.registerPolicy("comprehensive-report", { ttl: SIX_HOUR_TTL_MS, persist: true })

    const client = new XgxtClient(
      {
        createCookieJar: () => session.createCookieJar(),
        fetchWithJar: (jar, request) => session.fetchWithJar(jar, request),
      },
      () => requireSlice(provider.getActive(), "cas")
    )
    const sources = createXgxtSources({ query, provider, session, client })
    const viewStore = xgxtViewStore.create()

    slots.inject("shell.header.actions", () =>
      slots.register(
        {
          id: "xgxt-header-actions",
          slot: "shell.header.actions",
          page: "index",
          dictionary: xgxtDictionary,
          store: viewStore,
          inject: (): XgxtHeaderActionsInject => ({
            hooks: {
              location: router.current,
              provider: provider.state,
              terms: sources.termsSource,
              selectedTerm: sources.selectedTermSource,
            },
            pluginId: XGXT_PLUGIN_ID,
          }),
        },
        XgxtHeaderActions
      )
    )

    ui.registerPage(
      {
        id: "index",
        route: "comprehensive",
        title: "综合测评",
        titleKey: "pageTitle",
        dictionary: xgxtDictionary,
        store: viewStore,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): XgxtPageInject => ({
          hooks: {
            terms: sources.termsSource,
            selectedTerm: sources.selectedTermSource,
            result: sources.resultSource,
            indicators: sources.indicatorsSource,
            radar: sources.radarSource,
            yearScores: sources.yearScoresSource,
            reportYears: sources.reportYearsSource,
            selectedReportYear: sources.selectedReportYearSource,
            report: sources.reportSource,
          },
          selectTerm: sources.selectTerm,
          selectReportYear: sources.selectReportYear,
        }),
      },
      XgxtPage
    )

    ui.registerNavigation({
      id: "comprehensive",
      title: "综合测评",
      titleKey: "navTitle",
      page: "index",
      icon: Gauge,
      group: "platform",
      order: 30,
    })

    ctx.effect(() => () => {
      sources.dispose()
      client.resetXgxt()
      viewStore.dispose()
    })
  },
})

export default xgxtPlugin
