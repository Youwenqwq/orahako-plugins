import { createRequire } from "node:module"
import type * as ReactDOMServer from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { QuerySnapshot } from "@orahako/academic-sdk"
import { laborDictionary } from "./dictionary"
import {
  LaborPage,
  laborUiStore,
  type LaborPageProps,
  type LaborTab,
} from "./page"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

// react-dom is a host peer rather than a direct dependency of this repository.
// Resolve the same peer instance used by the UI package without changing root manifests.
const require = createRequire(import.meta.url)
const requireUiPeer = createRequire(require.resolve("@orahako/ui-primitives/package.json"))
const { renderToStaticMarkup } = requireUiPeer("react-dom/server") as typeof ReactDOMServer

function snapshot<T>(data: T): QuerySnapshot<T> {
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

function renderPage(tab: LaborTab, locale: "zh" | "en" = "zh"): string {
  const dictionary = laborDictionary[locale].labor
  const props = {
    t: (key: string) => dictionary[key.slice("labor.".length) as keyof typeof dictionary],
    useStore: <T,>(selector: (state: { tab: LaborTab }) => T) => selector({ tab }),
    actions: { setTab: vi.fn() },
    useSummary: () =>
      snapshot({
        studentId: "20250001",
        name: "李华",
        department: "信息学院",
        major: "软件工程",
        className: "软件1班",
        grade: "2025",
        schooling: "四年",
        totalHours: 32,
        totalCredits: 2,
        raw: {},
      }),
    useRecords: () =>
      snapshot([
        {
          term: "2026-2027-1",
          name: "校园秋叶清扫志愿劳动",
          enrollType: "集体报名",
          category: "服务性劳动",
          department: "后勤",
          timeStart: "2026-10-12T14:00:00",
          timeEnd: "2026-10-12T18:00:00",
          teacher: "王老师",
          hours: 4,
          student: "20250001 李华",
          status: "已认定",
          raw: {},
        },
      ]),
    useActivities: () =>
      snapshot([
        {
          name: "图书馆整理实践",
          category: "公益劳动",
          timeStart: "2026-11-20T09:00:00",
          timeEnd: "2026-11-20T11:00:00",
          location: "西区图书馆三楼",
          hours: 2,
          description: "整理图书",
          department: "图书馆",
          enrollStart: "2026-11-15T08:00:00",
          enrollEnd: "2026-11-19T20:00:00",
          isEnrolled: true,
          operation: "已报名",
          raw: {},
        },
      ]),
  } as unknown as LaborPageProps
  return renderToStaticMarkup(<LaborPage {...props} />)
}

describe("ysu-ldxt labor page", () => {
  it("renders summary and record details with preserved time and badge data", () => {
    const html = renderPage("records")
    expect(html).toContain("累计时长")
    expect(html).toContain("32")
    expect(html).toContain("总学分")
    expect(html).toContain("校园秋叶清扫志愿劳动")
    expect(html).toContain("集体报名")
    expect(html).toContain("2026-10-12 14:00 ~ 2026-10-12 18:00")
    expect(html).toContain("王老师")
    expect(html).toContain("已认定")
  })

  it("renders the activities tab and bilingual enrollment labels", () => {
    const html = renderPage("activities", "en")
    expect(html).toContain("Total hours")
    expect(html).toContain("图书馆整理实践")
    expect(html).toContain("西区图书馆三楼")
    expect(html).toContain("Enrolled")
    expect(html).toContain("Activity time")
    expect(html).toContain("Enrollment window")
  })

  it("keeps only the two supported tab states", () => {
    const store = laborUiStore.create()
    store.actions.setTab("activities")
    expect(store.source.getSnapshot().tab).toBe("activities")
    store.actions.setTab("invalid")
    expect(store.source.getSnapshot().tab).toBe("activities")
    store.dispose()
  })
})
