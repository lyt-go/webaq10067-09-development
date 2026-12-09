/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

/** 浏览器资源实际加载阶段：从冷打开未请求，到下载中、完成，或被浏览器丢弃。 */
export const LOAD_PHASES = ['未请求', '加载中', '已完成', '已放弃'] as const
export type LoadPhase = (typeof LOAD_PHASES)[number]

/** 按资源实际加载阶段查询的条件。 */
export type PhaseQuery = {
  /** 资源路径关键字，可选；为空时不按路径过滤。 */
  resourcePath?: string
  /** 加载阶段；“未请求”表示滚入视口前浏览器尚未发起图片请求。 */
  phase: LoadPhase
}

/** 按阶段命中的浏览器资源。 */
export type PhaseResource = {
  rowId: number
  requestNo: string
  resourcePath: string
  phase: LoadPhase
  costMs: number
  lazyRef: string
  imagePath: string
}

/** 懒加载项的待复核条目：只收浏览器实际请求并显示过的图片资源。 */
export type PendingReviewItem = {
  reviewNo: string
  lazyRef: string
  componentPath: string
  requestNo: string
  resourcePath: string
  imagePath: string
  phase: LoadPhase
  claimed: boolean
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
