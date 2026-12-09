/**
 * 懒加载图片并发换图场景的端到端校验（领域 + 本地服务层）。
 * 用内存 localStorage 垫片在 Node 中驱动，不依赖浏览器。
 */
const store = new Map<string, string>()
;(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
}

import {
  advanceRequestPhase,
  findResourcesByPhase,
  listPendingReviews,
  openRecheckForNewImage,
  pendingReviewSummary,
  resetModule,
  runAction,
} from '@/api/local-service'
import { saveRows, listRows } from '@/data/local-store'
import * as waterfall from '@/domain/waterfall'

let passed = 0
let failed = 0
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name} ${detail}`)
  }
}

function resetAll() {
  resetModule('waterfall')
  resetModule('lazy')
  resetModule('image')
  saveRows('recheck', [])
}

// 1. 冷打开 → 滚入视口前：图片处于“未请求”，没有可领用的浏览器资源
console.log('场景1：冷打开到滚入视口前无图片请求')
resetAll()
const notRequested = findResourcesByPhase({ phase: '未请求' })
check('未请求阶段能查到占位时序 WATE-0005', notRequested.some((r) => r.requestNo === 'WATE-0005'))
const coldReviews = listPendingReviews({ phase: '未请求' })
check('未请求阶段不产生待复核条目（浏览器无真实图片请求）', coldReviews.length === 0)
check('待复核汇总为0', pendingReviewSummary({ phase: '未请求' }).total === 0)

// 2. 滚到样例处：首笔下载期间换图，浏览器出现两笔真实请求
console.log('场景2：滚入视口后首笔下载期间换图，两笔真实请求并存')
const loading = findResourcesByPhase({ phase: '加载中' })
check('加载中阶段命中两笔图片请求', loading.length === 2)
check('第一笔为原图 frame-07-a', loading.some((r) => r.requestNo === 'WATE-0006' && r.resourcePath.includes('frame-07-a')))
check('第二笔为换图后的 frame-07-b', loading.some((r) => r.requestNo === 'WATE-0007' && r.resourcePath.includes('frame-07-b')))
const reviews = listPendingReviews({ phase: '加载中' })
check('待复核清单只收图片资源且数量为2', reviews.length === 2 && reviews.every((r) => waterfall.isImageResource(r.resourcePath)))
check('清单条目携带懒载组件信息', reviews.every((r) => r.lazyRef === 'LAZY-0003' && r.componentPath.includes('ProductGallery')))

// 3. 领取一张正在加载的图做复测，随后换图，复测人打开原申请
console.log('场景3：领取原图复测后并发换图，后到图片不能顶替原复测办成功')
// 先清掉复测单，模拟从清单领用
saveRows('recheck', [])
const beforeClaim = listPendingReviews({ phase: '加载中' })
check('无复测单时两条均可领用', beforeClaim.every((r) => !r.claimed) && pendingReviewSummary({ phase: '加载中' }).claimable === 2)
const frameA = beforeClaim.find((r) => r.requestNo === 'WATE-0006')!
const claimResult = openRecheckForNewImage({
  lazyRef: frameA.lazyRef,
  requestNo: frameA.requestNo,
  imagePath: frameA.imagePath,
  note: '从待复核清单领用原图',
})
check('领用原图生成待领取复测单', claimResult.ok && listRows('recheck').length === 1)
const afterClaim = listPendingReviews({ phase: '加载中' })
check('领用后原图在清单中标记为已领用', afterClaim.find((r) => r.requestNo === 'WATE-0006')!.claimed)
check('换图新图仍可领用', !afterClaim.find((r) => r.requestNo === 'WATE-0007')!.claimed)

const recheckId = listRows('recheck')[0].id as number
const claim = runAction('recheck', recheckId, '领取复测')
check('领取复测后进入复测中', claim.ok && listRows('recheck')[0].status === '复测中')

// 并发：新图 WATE-0007 先完成，原图 WATE-0006 仍在加载
const newDone = advanceRequestPhase('WATE-0007', '已完成', 900)
check('新图请求可独立完成', newDone.ok)
const blockedFinish = runAction('recheck', recheckId, '完成复测')
check('原图未完成时完成复测被拒（并发新图不能顶替）', !blockedFinish.ok && blockedFinish.message.includes('不能'))
check('原复测单仍是复测中，未被办成成功', listRows('recheck')[0].status === '复测中')

// 3a. 原图仍能完成 → 复测人知道工作可以继续
const originalDone = advanceRequestPhase('WATE-0006', '已完成', 4200)
check('原请求阶段可流转到已完成', originalDone.ok)
check('原申请回写原请求结局为已完成', listRows('recheck')[0]['原请求结局'] === '已完成')
const finish = runAction('recheck', recheckId, '完成复测')
check('原图完成后复测可正常结案', finish.ok && listRows('recheck')[0].status === '复测完成')
const finishAgain = runAction('recheck', recheckId, '完成复测')
check('已结案单据不能重复完成', !finishAgain.ok)

// 4. 浏览器丢弃原请求：原申请辨明原因，再对实际新图另开复测
console.log('场景4：浏览器丢弃原请求，原申请记原因并对新图另开复测')
resetAll()
saveRows('recheck', [])
const items = listPendingReviews({ phase: '加载中' })
const a = items.find((r) => r.requestNo === 'WATE-0006')!
openRecheckForNewImage({ lazyRef: a.lazyRef, requestNo: a.requestNo, imagePath: a.imagePath })
const rid = listRows('recheck')[0].id as number
runAction('recheck', rid, '领取复测')
// 换图后浏览器丢弃原请求
const drop = advanceRequestPhase('WATE-0006', '已放弃')
check('原请求可被标记为浏览器丢弃', drop.ok)
check('原申请同步原请求结局为“浏览器已丢弃”', listRows('recheck')[0]['原请求结局'] === '浏览器已丢弃')
const finishDropped = runAction('recheck', rid, '完成复测')
check('已放弃的原请求不能走完成复测', !finishDropped.ok && finishDropped.message.includes('标记放弃'))
const mark = runAction('recheck', rid, '标记放弃')
check('标记放弃成功，原申请进入原请求放弃状态', mark.ok && listRows('recheck')[0].status === '原请求放弃')
check('放弃动作标记为异常记录', listRows('recheck')[0].abnormal === true)
// 对实际显示的新图另开一次可复测记录
const b = listPendingReviews({ phase: '加载中' }).find((r) => r.requestNo === 'WATE-0007')!
const openNew = openRecheckForNewImage({ lazyRef: b.lazyRef, requestNo: b.requestNo, imagePath: b.imagePath })
check('为换图新图另开独立复测单', openNew.ok && listRows('recheck').length === 2)
const newRow = listRows('recheck').find((r) => String(r['原请求编号']) === 'WATE-0007')!
check('新复测单绑定新图且为待领取，与原单互不顶替', newRow.status === '待领取' && String(newRow['图片路径']).includes('frame-07-b'))
const duplicate = openRecheckForNewImage({ lazyRef: b.lazyRef, requestNo: b.requestNo, imagePath: b.imagePath })
check('同一新请求不能重复另开复测单', !duplicate.ok)

// 5. 阶段流转规则
console.log('场景5：加载阶段生命周期约束')
resetAll()
check('未请求→加载中允许', advanceRequestPhase('WATE-0005', '加载中').ok)
check('加载中→已放弃允许', advanceRequestPhase('WATE-0005', '已放弃').ok)
check('已放弃是终态，不能再完成', !advanceRequestPhase('WATE-0005', '已完成').ok)
check('已完成是终态，不能回退', !advanceRequestPhase('WATE-0004', '加载中').ok)

console.log(`\n结果：通过 ${passed} 项，失败 ${failed} 项`)
if (failed > 0) process.exit(1)
