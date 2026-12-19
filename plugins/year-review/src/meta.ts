import { defineDictionary } from "@orahako/sdk"
import { MailOpen } from "lucide-react"

export const titles = defineDictionary({
  zh: { yearReview: "年度回顾" },
  en: { yearReview: "Year in review" },
})
export const services = ["ui", "i18n", "provider", "session", "query", "router"] as const
const title = { title: titles.zh.yearReview, titleKey: "yearReview", capability: "timetable" }
export const page = {
  ...title,
  id: "index",
  route: "year-review",
  parent: "me",
  immersive: true,
} as const
export const navigation = {
  ...title,
  id: page.route,
  page: page.id,
  group: "academic",
  order: 75,
  icon: MailOpen,
}
