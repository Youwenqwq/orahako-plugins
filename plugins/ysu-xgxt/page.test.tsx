import { createRequire } from "node:module"
import type * as ReactDOMServer from "react-dom/server"
import { useSyncExternalStore } from "react"
import { describe, expect, it, vi } from "vitest"
import type {
  ProviderRuntimeSnapshot,
  QuerySnapshot,
  SchoolProvider,
} from "@orahako/academic-sdk"
import {
  createObservableSource,
  type ObservableSource,
  type RouteLocation,
  type Translator,
} from "@orahako/sdk"
import { xgxtDictionary } from "./dictionary"
import { XgxtHeaderActions, type XgxtHeaderActionsProps } from "./header-actions"
import { XgxtPage, type XgxtPageInject, type XgxtPageProps } from "./page"
import type { XgxtTermSelection } from "./sources"
import { xgxtViewStore } from "./view-store"

const require = createRequire(import.meta.url)
const requireUiPeer = createRequire(require.resolve("@orahako/ui-primitives/package.json"))
const { renderToStaticMarkup } = requireUiPeer("react-dom/server") as typeof ReactDOMServer

function successSnapshot<T>(data: T): QuerySnapshot<T> {
  return {
    status: "success",
    data,
    error: null,
    isLoading: false,
    isRefreshing: false,
    isStale: false,
    updatedAt: 1,
    refresh: async () => data,
  }
}

function useSource<T>(source: ObservableSource<T>): () => T {
  return () => useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
}

const terms = [
  { year: "2025-2026", term: "1", yearDisplay: "2025-2026学年", termDisplay: "第一学期" },
  { year: "2024-2025", term: "2", yearDisplay: "2024-2025学年", termDisplay: "第二学期" },
]

function createPageProps(tab = "result", withTerms = true) {
  const store = xgxtViewStore.create()
  store.actions.setTab(tab)
  const selectedTerm: XgxtTermSelection = { year: terms[0].year, term: terms[0].term }
  const inject: XgxtPageInject = {
    hooks: {
      terms: createObservableSource(successSnapshot(withTerms ? terms : [])),
      selectedTerm: createObservableSource(withTerms ? selectedTerm : null),
      result: createObservableSource(
        successSnapshot({
          totalScore: "93.2",
          classRank: 2,
          classSize: 32,
          gradeRank: 7,
          gradeSize: 160,
          year: terms[0].year,
          term: "1",
          indicators: [{ name: "德育素质", score: "18.5", rank: 3, maxScore: "20" }],
        })
      ),
      indicators: createObservableSource(
        successSnapshot([
          {
            name: "德育素质",
            score: "18.5",
            maxScore: "20",
            proportion: "20%",
            categoryDisplay: "基础指标",
            description: "思想道德与集体荣誉加分",
          },
        ])
      ),
      radar: createObservableSource(
        successSnapshot([{ name: "德育", personal: "18.5", average: "16", maxScore: "20" }])
      ),
      yearScores: createObservableSource(successSnapshot([{ ...terms[0], score: "93.2" }])),
      reportYears: createObservableSource(
        successSnapshot({
          years: terms.map((item) => ({ year: item.year, yearDisplay: item.yearDisplay })),
          defaultYear: terms[0].year,
        })
      ),
      selectedReportYear: createObservableSource(terms[0].year),
      report: createObservableSource(
        successSnapshot({
          entries: [{ courseName: "算法设计与分析", score: "95", credit: "4" }],
          totalSize: 1,
          pageNumber: 1,
          pageSize: 100,
        })
      ),
    },
    selectTerm: vi.fn(),
    selectReportYear: vi.fn(),
  }
  const translate = ((key: string) => {
    let value: unknown = xgxtDictionary.zh
    for (const part of key.split(".")) {
      value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[part] : key
    }
    return typeof value === "string" ? value : key
  }) as Translator<typeof xgxtDictionary>
  const props = {
    locale: "zh",
    t: translate,
    actions: store.actions,
    useStore: (selector: (state: { tab: string; filterDrawerOpen: boolean }) => unknown) =>
      useSyncExternalStore(
        store.source.subscribe,
        () => selector(store.source.getSnapshot()),
        () => selector(store.source.getSnapshot())
      ),
    useTerms: useSource(inject.hooks.terms),
    useSelectedTerm: useSource(inject.hooks.selectedTerm),
    useResult: useSource(inject.hooks.result),
    useIndicators: useSource(inject.hooks.indicators),
    useRadar: useSource(inject.hooks.radar),
    useYearScores: useSource(inject.hooks.yearScores),
    useReportYears: useSource(inject.hooks.reportYears),
    useSelectedReportYear: useSource(inject.hooks.selectedReportYear),
    useReport: useSource(inject.hooks.report),
    selectTerm: inject.selectTerm,
    selectReportYear: inject.selectReportYear,
  } as unknown as XgxtPageProps
  return { props, store, inject }
}

describe("ysu-xgxt page and header actions", () => {
  it("renders scores and full indicator details", () => {
    const { props, store } = createPageProps("result")
    const html = renderToStaticMarkup(<XgxtPage {...props} />)
    expect(html).toContain("综测总分")
    expect(html).toContain("93.2")
    expect(html).toContain("班级排名")
    expect(html).toContain("指标明细")
    expect(html).toContain("德育素质")
    expect(html).toContain("排名: 3")
    expect(html).toContain("满分: 20")
    expect(html).toContain("占比: 20%")
    expect(html).toContain("思想道德与集体荣誉加分")
    store.dispose()
  })

  it("renders radar comparison bars and their average markers", () => {
    const { props, store } = createPageProps("radar")
    const html = renderToStaticMarkup(<XgxtPage {...props} />)
    expect(html).toContain("指标对比")
    expect(html).toContain("个人")
    expect(html).toContain("平均: 16")
    expect(html).toContain("width:92.5%")
    expect(html).toContain("left:80%")
    store.dispose()
  })

  it("renders year scores and academic report entries with year filters", () => {
    const years = createPageProps("years")
    const yearsHtml = renderToStaticMarkup(<XgxtPage {...years.props} />)
    expect(yearsHtml).toContain("2025-2026学年 第一学期")
    expect(yearsHtml).toContain("93.2")
    years.store.dispose()

    const report = createPageProps("report")
    const reportHtml = renderToStaticMarkup(<XgxtPage {...report.props} />)
    expect(reportHtml).toContain("2024-2025学年")
    expect(reportHtml).toContain("算法设计与分析")
    expect(reportHtml).toContain("学分: 4")
    expect(reportHtml).toContain("95")
    report.store.dispose()
  })

  it("shows the no-batch empty state without dropping the report tabs", () => {
    const { props, store } = createPageProps("result", false)
    const html = renderToStaticMarkup(<XgxtPage {...props} />)
    expect(html).toContain("暂无可查询的测评批次")
    expect(html).toContain("学业报告")
    store.dispose()
  })

  it("shows the mobile term filter only on supported result/radar routes", () => {
    const { props: pageProps, store } = createPageProps("result")
    const location = createObservableSource<RouteLocation>({
      pathname: "/",
      search: "",
      href: "/",
      route: "comprehensive",
      pluginId: "ysu.xgxt",
      pageId: "index",
      params: {},
    })
    const provider = createObservableSource<ProviderRuntimeSnapshot>({
      status: "ready",
      schoolId: "ysu",
      provider: {
        supportedPlugins: ["ysu.xgxt"],
        slices: { cas: {} },
      } as unknown as SchoolProvider,
      error: null,
      generation: 1,
    })
    const headerProps = {
      ...pageProps,
      useLocation: useSource(location),
      useProvider: (selector: (snapshot: ProviderRuntimeSnapshot) => unknown) =>
        useSyncExternalStore(
          provider.subscribe,
          () => selector(provider.getSnapshot()),
          () => selector(provider.getSnapshot())
        ),
      pluginId: "ysu.xgxt",
    } as unknown as XgxtHeaderActionsProps

    const html = renderToStaticMarkup(<XgxtHeaderActions {...headerProps} />)
    expect(html).toContain("2025-2026学年 第一学期")

    store.actions.setTab("years")
    const hidden = renderToStaticMarkup(<XgxtHeaderActions {...headerProps} />)
    expect(hidden).toBe("")
    store.dispose()
  })
})
