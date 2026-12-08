/**
 * 内阁账本持久化层：空账本工厂、高数量演示种子、原子 JSON store（tmp+rename+串行写链）。
 * 纯 Node ESM，零外部依赖；所有模拟 Run 一律 simulated:true，绝不触网、绝不连接真实会话。
 */

import fs from 'node:fs';
import path from 'node:path';
import { localDateIso, dayDiffIso, normalizeModelPolicy, normalizeWorkerPolicy } from './contract.js';
import { syncStack, stackMeta, applyAction } from './reducer.js';
import { buildSecretaryContext } from './context.js';

// =========================================================================
// 空账本工厂
// =========================================================================

/**
 * 创建干净空账本对象（全部集合为空、计数器从 100 起、称谓默认朝堂）。
 * @returns {object} 空账本状态：version=1、nextId=100、today=本地今日、settings={persona:'emperor',demoMode:false}，
 *   projects/workspaces/requirements/tasks/runs/decisions/commands/evidence/verifications/events/recentChanges/
 *   stackOrder/laterOrder 均为空数组，p0Banner=null，idempotencyKeys={}。
 */
export function createEmptyState() {
  // 1. 按契约字段一次性组装，保证 load 规范化与 demo.clear 有单一真源。
  return {
    version: 1,
    nextId: 100,
    today: localDateIso(),
    settings: {
      persona: 'emperor',
      workspacePath: '',
      autoNotify: true,
      pixelWorld: true,
      demoMode: false,
      modelPolicy: normalizeModelPolicy(null),
      workerPolicy: normalizeWorkerPolicy(null),
    },
    projects: [],
    workspaces: [],
    requirements: [],
    tasks: [],
    runs: [],
    decisions: [],
    commands: [],
    evidence: [],
    verifications: [],
    events: [],
    recentChanges: [],
    stackOrder: [],
    laterOrder: [],
    p0Banner: null,
    idempotencyKeys: {},
  };
}

// =========================================================================
// 高数量演示种子（7 项目 / 14 处理栈 / 16 Run / 12 Subagent，全部本地模拟）
// =========================================================================

/**
 * 构造高数量演示账本：7 项目、8 工作区、6 需求、24 任务、16 Run、12 Subagent、14 条处理栈。
 * 所有 Run 均带 simulated:true 且 settings.demoMode=true；日期相对本地今日偏移，保证逾期/静置样例始终可演示。
 * @returns {object} 可变演示账本状态对象（字段结构与真实账本完全一致，供状态机与四视图投影直接消费）。
 */
export function createDemoSeedState() {
  // 1. 计算相对今日的日期偏移工具（演示数据不写死日历日，避免过期后失去逾期/静置语义）。
  const today = localDateIso();
  const dayOffset = n => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return localDateIso(d);
  };
  const hoursAgoIso = h => new Date(Date.now() - h * 3_600_000).toISOString();

  // 2. 定义 7 个演示业务项目与 7 个演示工作区（含多仓项目与无 Git 商务项目）。
  const projects = [
    { id: 'proj-crawler', name: '内容采集引擎', short: '采集', workspaceIds: ['ws-crawler', 'ws-crawler-api'], status: 'active', ageDays: 0, policy: '数据处理优先轻量模型；正式库必须先过样本验证' },
    { id: 'proj-seo', name: '出海官网独立站', short: '独立站', workspaceIds: ['ws-seo'], status: 'active', ageDays: 0, policy: '页面改动必须附构建日志与截图，生产回滚需人工确认' },
    { id: 'proj-contract', name: '数据标注外包', short: '合同', workspaceIds: [], status: 'active', ageDays: 2, policy: '非 Git 商务项目；合同条款与报价需保留原始凭据' },
    { id: 'proj-inquiry', name: 'AI 询盘系统', short: '询盘', workspaceIds: ['ws-inquiry', 'ws-gateway'], status: 'active', ageDays: 1, policy: '前后端与网关分仓；边界测试在独立 worktree 执行' },
    { id: 'proj-shop', name: '云启商城', short: '商城', workspaceIds: ['ws-shop'], status: 'active', ageDays: 0, policy: '生产配置变更必须双确认；优先稳定性' },
    { id: 'proj-ops', name: '运营采购', short: '采购', workspaceIds: [], status: 'active', ageDays: 5, policy: '纯商务推进，无代码仓；供应商改约不创建执行会话' },
    { id: 'proj-edu', name: '知识社区', short: '社区', workspaceIds: ['ws-edu'], status: 'active', ageDays: 6, policy: '内容发布附线上链接与截图，严禁无证据关单' },
  ];
  const workspaces = [
    { id: 'ws-crawler', name: '采集脚本仓', basePath: '/workspace/demo-crawler', defaultWorktree: 'feat-lead-merge', worktrees: ['', 'feat-lead-merge', 'fix-overseas', 'old-merged-dedupe'], mergedWorktrees: ['old-merged-dedupe'] },
    { id: 'ws-crawler-api', name: '线索接口仓', basePath: '/workspace/demo-crawler-api', defaultWorktree: 'feat-source-array', worktrees: ['', 'feat-source-array'], mergedWorktrees: [] },
    { id: 'ws-seo', name: '独立站仓库', basePath: '/workspace/demo-seo-site', defaultWorktree: 'feat-seo-rank', worktrees: ['', 'feat-seo-rank', 'perf-lcp', 'old-guide-v1'], mergedWorktrees: ['old-guide-v1'] },
    { id: 'ws-inquiry', name: '询盘前端仓', basePath: '/workspace/demo-ai-inquiry', defaultWorktree: 'fix-honeypot', worktrees: ['', 'fix-honeypot'], mergedWorktrees: [] },
    { id: 'ws-gateway', name: '网关规则仓', basePath: '/workspace/demo-edge-gateway', defaultWorktree: 'sync-honeypot', worktrees: ['', 'sync-honeypot'], mergedWorktrees: [] },
    { id: 'ws-shop', name: '商城主仓', basePath: '/workspace/demo-shop', defaultWorktree: 'feat-landing', worktrees: ['', 'feat-landing', 'old-banner-11'], mergedWorktrees: ['old-banner-11'] },
    { id: 'ws-edu', name: '社区主仓', basePath: '/workspace/demo-community', defaultWorktree: '', worktrees: ['', 'feat-content'], mergedWorktrees: [] },
  ];

  // 3. 定义 6 个正式需求（shaping 待拆 / 进行中 / 待整单验收 / 已验收）。
  const requirements = [
    {
      id: 'req-merge', projectId: 'proj-crawler', title: '重复线索合并与归因修正', outcome: '一号多源不丢来源且归因报表偏差 < 0.5%', status: 'in_progress', dueDate: today, archived: false, version: 1,
      slices: [
        { id: 's-merge-1', title: '清洗脚本支持多来源数组', criterion: '200 条样本零来源丢失', critical: true, status: 'running' },
        { id: 's-merge-2', title: '归因报表 SQL 适配', criterion: '历史报表偏差 < 0.5%', critical: true, status: 'pending' },
      ],
    },
    {
      id: 'req-guide', projectId: 'proj-seo', title: '新版启用指引交付', outcome: '新客可按 6 步截图独立完成配置', status: 'in_progress', dueDate: dayOffset(2), archived: false, version: 1,
      slices: [{ id: 's-guide-1', title: '6 张关键步骤截图与实测', criterion: '截图清晰无遮挡且浏览器流程走通', critical: true, status: 'running' }],
    },
    {
      id: 'req-speed', projectId: 'proj-seo', title: '整站性能与 LCP 达标', outcome: '核心产品页移动端 LCP <= 2.5s', status: 'in_progress', dueDate: dayOffset(3), archived: false, version: 1,
      slices: [
        { id: 's-speed-1', title: '前端首屏资源瘦身', criterion: '构建 0 error 且资源体积降 25%', critical: true, status: 'running' },
        { id: 's-speed-2', title: 'CDN 缓存策略升级', criterion: '静态资源命中率 >= 90%', critical: true, status: 'pending' },
        { id: 's-speed-3', title: '移动端 LCP 压测验收', criterion: 'LCP <= 2.5s 附实测报告', critical: true, status: 'pending' },
      ],
    },
    {
      id: 'req-honeypot', projectId: 'proj-inquiry', title: '询盘蜜罐全链路防误拦', outcome: '移动端、网关与回归规则一致，正常提交 0 误拦', status: 'shaping', dueDate: dayOffset(4), archived: false, version: 1,
      slices: [
        { id: 's-hp-1', title: '移动端表单蜜罐字段修复', criterion: '移动端正常提交 0 误拦', critical: true, status: 'pending' },
        { id: 's-hp-2', title: '边缘网关拦截规则同步', criterion: '机器人填充蜜罐 100% 拦截', critical: true, status: 'pending' },
        { id: 's-hp-3', title: '桌面与移动端全量回归', criterion: '双端回归日志与截图齐全', critical: true, status: 'pending' },
      ],
    },
    {
      id: 'req-checkout', projectId: 'proj-shop', title: '优惠券叠加结算校验', outcome: '高并发下单不出现负金额与重复核销', status: 'candidate_acceptance', dueDate: dayOffset(1), archived: false, version: 1,
      slices: [
        { id: 's-ck-1', title: '券互斥校验逻辑', criterion: '单测覆盖 12 种组合全绿', critical: true, status: 'passed' },
        { id: 's-ck-2', title: '并发核销幂等锁', criterion: '50 并发压测 0 重复核销', critical: true, status: 'passed' },
      ],
    },
    {
      id: 'req-seo-old', projectId: 'proj-seo', title: '旧版站点地图自动生成', outcome: '每日定时生成 sitemap.xml 并推送', status: 'accepted', dueDate: dayOffset(-7), archived: false, version: 1,
      slices: [{ id: 's-old-1', title: 'sitemap 构建脚本', criterion: '线上可访问且 0 死链', critical: true, status: 'passed' }],
    },
  ];

  // 4. 定义 24 条覆盖全部业务与执行状态的任务（12 栈内 + 4 运行 + 1 外部等待 + 4 待派 + 3 已结）。
  const tasks = [
    { id: 't-merge', projectId: 'proj-crawler', requirementId: 'req-merge', sliceId: 's-merge-1', workspaceId: 'ws-crawler', worktreeBranch: 'feat-lead-merge', title: '重复线索合并规则', desc: '同一手机号对应多个首次来源，合并策略待定夺', status: 'waiting_decision', dueDate: today, followUpAt: null, waitMinutes: 132, ageDays: 0, blocksCount: 2, acceptance: ['样本 200 条零来源丢失', '归因报表偏差 < 0.5%'], archived: false, version: 1 },
    { id: 't-seo-crash', projectId: 'proj-seo', requirementId: 'req-speed', sliceId: 's-speed-1', workspaceId: 'ws-seo', worktreeBranch: 'perf-lcp', title: '核心页构建脚本报错中断', desc: 'Worker 执行 Vite 构建时内存溢出异常退出，等待处理', status: 'error', dueDate: dayOffset(1), followUpAt: null, waitMinutes: 35, ageDays: 0, blocksCount: 1, acceptance: ['构建 0 error', '输出首屏体积对比'], archived: false, version: 1 },
    { id: 't-overseas', projectId: 'proj-crawler', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '海外货源 · 新西兰脱脂乳报价', desc: '主供应商 48 小时未回，备选渠道已就绪', status: 'waiting_decision', dueDate: dayOffset(-2), followUpAt: null, waitMinutes: 2880, ageDays: 4, blocksCount: 0, acceptance: ['取得有效报价并写入对比表'], archived: false, version: 1 },
    { id: 't-guide', projectId: 'proj-seo', requirementId: 'req-guide', sliceId: 's-guide-1', workspaceId: 'ws-seo', worktreeBranch: 'feat-guide', title: '启用指引 6 步截图验收', desc: 'Worker 已提交第 2 次执行截图与实测记录', status: 'review', dueDate: dayOffset(2), followUpAt: null, waitMinutes: 940, ageDays: 2, blocksCount: 0, acceptance: ['6 张关键步骤截图清晰无遮挡', '浏览器实测步骤可走通'], archived: false, version: 2 },
    { id: 't-edu-gap', projectId: 'proj-edu', requirementId: null, sliceId: null, workspaceId: 'ws-edu', worktreeBranch: 'feat-content', title: '社区首页专题页更新', desc: 'Worker 声称已完工但未附线上链接与截图，已拦截', status: 'candidate_acceptance', dueDate: dayOffset(1), followUpAt: null, waitMinutes: 180, ageDays: 3, blocksCount: 0, acceptance: ['提交测试站链接', '提交桌面与移动端截图'], archived: false, version: 1 },
    { id: 't-price', projectId: 'proj-contract', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '服务器年度报价口径确认', desc: '年付省 17% 与月付灵活两套方案已齐', status: 'waiting_decision', dueDate: dayOffset(3), followUpAt: null, waitMinutes: 4200, ageDays: 5, blocksCount: 0, acceptance: ['确认口径并回填合同模板'], archived: false, version: 1 },
    { id: 't-shop-delivery-fail', projectId: 'proj-shop', requirementId: null, sliceId: null, workspaceId: 'ws-shop', worktreeBranch: 'feat-landing', title: '首页活动倒计时时区修复', desc: '刚才下发的指令因会话瞬断未送达，需重试发送', status: 'error', dueDate: today, followUpAt: null, waitMinutes: 18, ageDays: 0, blocksCount: 0, acceptance: ['Asia/Shanghai 时区显示准确'], archived: false, version: 1 },
    { id: 't-supplier-due', projectId: 'proj-ops', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '华东包装供应商报价回访', desc: '约定今天 11:00 前回复已到期，需改约或切备选', status: 'waiting_decision', dueDate: null, followUpAt: hoursAgoIso(1), waitMinutes: 65, ageDays: 5, blocksCount: 0, acceptance: ['拿到盖章报价单'], archived: false, version: 1 },
    { id: 't-crawler-rate', projectId: 'proj-crawler', requirementId: null, sliceId: null, workspaceId: 'ws-crawler', worktreeBranch: 'fix-rate-limit', title: '采集代理池 429 频控策略', desc: '降频保稳定还是切换备用代理池待定夺', status: 'waiting_decision', dueDate: dayOffset(2), followUpAt: null, waitMinutes: 240, ageDays: 1, blocksCount: 1, acceptance: ['连续运行 2 小时 429 率 < 1%'], archived: false, version: 1 },
    { id: 't-inquiry-log', projectId: 'proj-inquiry', requirementId: null, sliceId: null, workspaceId: 'ws-gateway', worktreeBranch: 'fix-log-mask', title: '询盘日志手机号脱敏验收', desc: '已提交脱敏单测与日志抽样，待人工确认', status: 'review', dueDate: dayOffset(3), followUpAt: null, waitMinutes: 310, ageDays: 1, blocksCount: 0, acceptance: ['日志中无明文手机号', '单测全绿'], archived: false, version: 1 },
    { id: 't-contract-sla', projectId: 'proj-contract', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '外包延迟交付违约金比例', desc: '对方提议 0.3%/天，我方模板为 0.5%/天', status: 'waiting_decision', dueDate: dayOffset(4), followUpAt: null, waitMinutes: 600, ageDays: 2, blocksCount: 0, acceptance: ['确定违约条款并更新合同定稿'], archived: false, version: 1 },
    { id: 't-edu-seo', projectId: 'proj-edu', requirementId: null, sliceId: null, workspaceId: 'ws-edu', worktreeBranch: 'fix-og-meta', title: '社区帖子分享卡片 OG 标签验收', desc: '已提交微信/浏览器预览截图，待验收', status: 'review', dueDate: null, followUpAt: null, waitMinutes: 520, ageDays: 4, blocksCount: 0, acceptance: ['分享标题与缩略图显示正常'], archived: false, version: 1 },
    { id: 't-run-seo-schema', projectId: 'proj-seo', requirementId: 'req-speed', sliceId: 's-speed-1', workspaceId: 'ws-seo', worktreeBranch: 'feat-seo-rank', title: '产品页结构化数据重构', desc: '正在并行排查 JSON-LD 与校验器输出', status: 'running', dueDate: dayOffset(2), followUpAt: null, waitMinutes: 0, ageDays: 0, blocksCount: 1, acceptance: ['Rich Results 校验 0 error'], archived: false, version: 1 },
    { id: 't-run-crawler-clean', projectId: 'proj-crawler', requirementId: 'req-merge', sliceId: 's-merge-2', workspaceId: 'ws-crawler-api', worktreeBranch: 'feat-source-array', title: '海外线索字段清洗与入库', desc: '正在跑第 3 批样本清洗与校验', status: 'running', dueDate: dayOffset(1), followUpAt: null, waitMinutes: 0, ageDays: 0, blocksCount: 0, acceptance: ['输出清洗对照表'], archived: false, version: 1 },
    { id: 't-run-shop-hero', projectId: 'proj-shop', requirementId: null, sliceId: null, workspaceId: 'ws-shop', worktreeBranch: 'feat-landing', title: '云启商城大促首屏改版', desc: '独立 worktree 联调图片懒加载与价签组件', status: 'running', dueDate: dayOffset(1), followUpAt: null, waitMinutes: 0, ageDays: 0, blocksCount: 0, acceptance: ['桌面与移动端视觉无溢出'], archived: false, version: 1 },
    { id: 't-run-inquiry-eval', projectId: 'proj-inquiry', requirementId: null, sliceId: null, workspaceId: 'ws-inquiry', worktreeBranch: 'fix-honeypot', title: 'AI 询盘意图分类评测集回放', desc: '正在用 300 条历史询盘回归准确率', status: 'running', dueDate: dayOffset(3), followUpAt: null, waitMinutes: 0, ageDays: 0, blocksCount: 0, acceptance: ['高意向识别召回率 >= 92%'], archived: false, version: 1 },
    { id: 't-wait-server', projectId: 'proj-ops', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '腾讯云专线续费商务确认', desc: '等待客户经理今天 16:00 回传盖章方案', status: 'waiting_external', dueDate: null, followUpAt: hoursAgoIso(-4), waitMinutes: 0, ageDays: 3, blocksCount: 0, acceptance: ['收到盖章续费协议'], archived: false, version: 1 },
    { id: 't-todo-cdn', projectId: 'proj-seo', requirementId: 'req-speed', sliceId: 's-speed-2', workspaceId: 'ws-seo', worktreeBranch: 'feat-cdn-cache', title: '配置静态资源长缓存规则', desc: '待前端瘦身稳定后派发', status: 'todo', dueDate: dayOffset(3), followUpAt: null, waitMinutes: 0, ageDays: 1, blocksCount: 0, acceptance: ['命中率 >= 90%'], archived: false, version: 1 },
    { id: 't-todo-contract-old', projectId: 'proj-contract', requirementId: null, sliceId: null, workspaceId: null, worktreeBranch: '', title: '整理旧版标注验收附件模板', desc: '静置 7 天未派发（可被二档清理扫描）', status: 'todo', dueDate: null, followUpAt: null, waitMinutes: 0, ageDays: 7, blocksCount: 0, acceptance: ['输出最新版 Word 模板'], archived: false, version: 1 },
    { id: 't-todo-edu-old', projectId: 'proj-edu', requirementId: null, sliceId: null, workspaceId: 'ws-edu', worktreeBranch: 'feat-footer', title: '更新社区页脚版权年份与备案号', desc: '静置 6 天未派发（可被二档清理扫描）', status: 'todo', dueDate: null, followUpAt: null, waitMinutes: 0, ageDays: 6, blocksCount: 0, acceptance: ['提交页脚截图'], archived: false, version: 1 },
    { id: 't-todo-seo-old', projectId: 'proj-seo', requirementId: null, sliceId: null, workspaceId: 'ws-seo', worktreeBranch: 'feat-faq-copy', title: '补充英文版 FAQ 静态文案', desc: '静置 5 天未派发（可被二档清理扫描）', status: 'todo', dueDate: null, followUpAt: null, waitMinutes: 0, ageDays: 5, blocksCount: 0, acceptance: ['通过拼写与构建检查'], archived: false, version: 1 },
    { id: 't-done-seo-1', projectId: 'proj-seo', requirementId: 'req-seo-old', sliceId: 's-old-1', workspaceId: 'ws-seo', worktreeBranch: 'old-guide-v1', title: 'sitemap 自动生成定时任务', desc: '已验收上线并合并主干', status: 'done', dueDate: dayOffset(-7), followUpAt: null, waitMinutes: 0, ageDays: 7, blocksCount: 0, acceptance: ['线上可访问且 0 死链'], archived: false, version: 1 },
    { id: 't-done-shop-1', projectId: 'proj-shop', requirementId: 'req-checkout', sliceId: 's-ck-1', workspaceId: 'ws-shop', worktreeBranch: 'old-banner-11', title: '优惠券互斥校验单测', desc: '12 种组合全绿并已人工验收', status: 'done', dueDate: dayOffset(-1), followUpAt: null, waitMinutes: 0, ageDays: 1, blocksCount: 0, acceptance: ['单测覆盖 12 种组合全绿'], archived: false, version: 1 },
    { id: 't-cancel-crawler', projectId: 'proj-crawler', requirementId: null, sliceId: null, workspaceId: 'ws-crawler', worktreeBranch: 'old-merged-dedupe', title: '旧版单字段手机号覆盖脚本（已废弃）', desc: '因破坏归因而取消', status: 'cancelled', dueDate: null, followUpAt: null, waitMinutes: 0, ageDays: 5, blocksCount: 0, acceptance: [], archived: false, version: 1 },
  ];

  // 5. 定义 6 条待决事项（含 3 条 ledgerOnly 纯账本改约，绝不创建 Worker）。
  const decisions = [
    {
      id: 'd-merge', taskId: 't-merge', runId: 'r-merge-1', type: 'decision', severity: 'P1',
      blocker: '同一手机号对应多个首次来源，按手机号直接覆盖会让历史渠道归因偏移 8.5%',
      evidence: ['样本 200 条中 17 条存在一号多源', '归因报表 SQL 当前强依赖 first_source 字段'],
      options: [
        { key: 'A', label: '保留首次来源（新来源丢弃）', cost: '新渠道线索记到旧渠道', risk: '低' },
        { key: 'B', label: '来源改存数组并同步改归因报表', cost: '多改 1 张报表 SQL', risk: '中' },
      ],
      suggestKey: 'B', suggestReason: '保留全部来源不丢数据，先在样本库跑通后再动正式库', status: 'pending',
    },
    {
      id: 'd-overseas', taskId: 't-overseas', runId: 'r-overseas-1', type: 'decision', severity: 'P1',
      blocker: '主供应商 48 小时未回复，交期已逾期 2 天',
      evidence: ['询价邮件无回执', '澳洲备选供应商承诺 3 天内出正式报价'],
      options: [
        { key: 'A', label: '继续等主供应商 24 小时', cost: '继续延期', risk: '高' },
        { key: 'B', label: '立即启用澳洲备选询价', cost: '单价高约 6%', risk: '低' },
      ],
      suggestKey: 'B', suggestReason: '先止损拿备选报价，主供应商恢复后再议价', status: 'pending',
    },
    {
      id: 'd-price', taskId: 't-price', type: 'decision', severity: 'P2',
      blocker: '外包服务器费用模板需选定年付或月付口径',
      evidence: ['年付 ¥4,800（省 17%）', '月付 ¥480/月，随时可退'],
      options: [
        { key: 'A', label: '采用年付口径（仅记账本）', cost: '一次性付款', risk: '低' },
        { key: 'B', label: '采用月付口径（仅记账本）', cost: '总价高 17%', risk: '低' },
      ],
      suggestKey: 'A', suggestReason: '项目周期 12 个月，年付更划算', status: 'pending', ledgerOnly: true,
    },
    {
      id: 'd-supplier-due', taskId: 't-supplier-due', type: 'external_due', severity: 'P1',
      blocker: '华东包装供应商约定今天 11:00 前回复，现已到期仍无报价单',
      evidence: ['账本尚无外部报价录入记录', '备选华南供应商已有历史合作价'],
      options: [
        { key: 'A', label: '再次催办并改约明早 09:00（不派会话）', cost: '多等 1 天', risk: '中' },
        { key: 'B', label: '切换备选华南供应商（仅记账本）', cost: '运费略高 3%', risk: '低' },
      ],
      suggestKey: 'A', suggestReason: '若不急用可先改约明早，不创建任何 Worker 会话', status: 'pending', ledgerOnly: true,
    },
    {
      id: 'd-crawler-rate', taskId: 't-crawler-rate', runId: 'r-crawler-rate-1', type: 'decision', severity: 'P2',
      blocker: '目标站点限流触发 429，采集速度下降 40%',
      evidence: ['过去 1 小时 429 占比 14.2%', '备用住宅代理池成本增加 ¥120/周'],
      options: [
        { key: 'A', label: '并发降半保免费通道', cost: '采集周期拉长 1 倍', risk: '低' },
        { key: 'B', label: '切换备用代理池保持全速', cost: '增加 ¥120/周代理费', risk: '低' },
      ],
      suggestKey: 'B', suggestReason: '保证日更时效，成本可控', status: 'pending',
    },
    {
      id: 'd-contract-sla', taskId: 't-contract-sla', type: 'decision', severity: 'P2',
      blocker: '外包方要求把延迟交付违约金从 0.5%/天 降到 0.3%/天',
      evidence: ['历史两期项目按期率 95%', '对方同步让利首期标注单价 4%'],
      options: [
        { key: 'A', label: '接受 0.3%/天并锁定 4% 单价折扣', cost: '违约约束略松', risk: '低' },
        { key: 'B', label: '坚持 0.5%/天原条款', cost: '可能拉长签约周期', risk: '中' },
      ],
      suggestKey: 'A', suggestReason: '按期率较高，换取确定单价折扣更划算', status: 'pending', ledgerOnly: true,
    },
  ];

  // 6. 定义 16 次执行记录与 12 个嵌套 Subagent（全部 simulated:true，遥测为本地模拟数值）。
  const runs = [
    {
      id: 'r-seo-schema', taskId: 't-run-seo-schema', attempt: 1, sessionId: 'neige-8010', status: 'running', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-seo-site/.agents/worktrees/feat-seo-rank', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model (low)',
      duration: '12m 18s', steps: 24, tokens: '1.8M', cost: '¥4.20', contextPct: 34.2, ctxSegs: [10, 6, 12, 6.2],
      lastActive: '10 秒前', stepNote: '正在合并 3 个产品模板的 JSON-LD 校验结果',
      prompt: '重构出海官网产品页结构化数据，补齐 Product/FAQ Schema 并用校验脚本跑通 0 error。',
      reply: '已完成 14/18 个模板改造，已派出 2 个子智能体分别核对英文站字段与移动端渲染。',
      trace: ['10:18 接单并检出 feat-seo-rank', '10:21 派出 A1 schema-checker 核对 18 个模板', '10:24 派出 A2 mobile-preview 测 390px 首屏', '10:27 A2 返回 CLS=0.01 通过'],
      subagents: [
        { id: 'sa-8010-1', code: 'A1', color: '#47b881', name: 'schema-checker', sessionId: 'sub-8010-a1', model: 'demo-provider/reasoning-model', status: 'running', duration: '4m 12s', steps: 11, tokens: '620k', cost: '¥1.85', contextPct: 22.4, ctxSegs: [8, 4, 7, 3.4], prompt: '对照 Google Rich Results 规范检查 18 个产品 JSON-LD 缺失字段。', reply: '已核对 14 个模板，发现 2 处 priceCurrency 缺省，正在输出补丁清单…' },
        { id: 'sa-8010-2', code: 'A2', color: '#a277ff', name: 'mobile-preview', sessionId: 'sub-8010-a2', model: 'demo-provider/vision-model', status: 'completed', duration: '2m 45s', steps: 7, tokens: '340k', cost: '¥1.12', contextPct: 14.8, ctxSegs: [5, 3, 4, 2.8], prompt: '在 390px 视口截图验证重构后首屏不产生布局抖动。', reply: 'CLS = 0.01，无横向溢出，已保存 3 张校验截图。' },
        { id: 'sa-8010-3', code: 'A3', color: '#58a6ff', name: 'en-field-check', sessionId: 'sub-8010-a3', model: 'demo-provider/fast-model', status: 'completed', duration: '1m 58s', steps: 6, tokens: '260k', cost: '¥0.41', contextPct: 10.6, ctxSegs: [3, 2, 3.6, 2], prompt: '核对英文站 Product Schema 的 priceCurrency 与 availability 字段。', reply: '英文站 18 个模板字段齐全，无需补丁。' },
      ],
    },
    {
      id: 'r-crawler-clean', taskId: 't-run-crawler-clean', attempt: 1, sessionId: 'neige-c1ea', status: 'running', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-crawler-api/.agents/worktrees/feat-source-array', requested: 'demo-provider/longctx-model', observed: 'demo-provider/longctx-model (max)',
      duration: '8m 04s', steps: 18, tokens: '2.4M', cost: '¥9.60', contextPct: 41.5, ctxSegs: [12, 8, 14, 7.5],
      lastActive: '刚刚', stepNote: '第 3 批 500 条海外线索清洗中',
      prompt: '按多来源数组结构清洗第 3 批海外线索并生成清洗对照表，严禁直接写正式库。',
      reply: '第 1、2 批已完成（零丢失），当前正在处理第 3 批并对异常手机号输出审计日志。',
      trace: ['10:22 检出 feat-source-array', '10:25 派出 A1 phone-normalizer 归一化国际区号', '10:27 A1 完成 1,240 条归一化，继续清洗第 3 批'],
      subagents: [
        { id: 'sa-c1ea-1', code: 'A1', color: '#47b881', name: 'phone-normalizer', sessionId: 'sub-c1ea-a1', model: 'demo-provider/fast-model', status: 'completed', duration: '1m 50s', steps: 6, tokens: '280k', cost: '¥0.45', contextPct: 11.2, ctxSegs: [4, 2, 3.2, 2], prompt: '统一新西兰/澳洲国际区号格式并标记异常号码。', reply: '已归一化 1,240 条号码，标记 11 条疑似座机号。' },
        { id: 'sa-c1ea-2', code: 'A2', color: '#e6b450', name: 'audit-writer', sessionId: 'sub-c1ea-a2', model: 'demo-provider/vision-model', status: 'running', duration: '2m 20s', steps: 7, tokens: '330k', cost: '¥1.30', contextPct: 13.5, ctxSegs: [4, 3, 4, 2.5], prompt: '为第 3 批异常手机号生成审计日志与清洗对照表草稿。', reply: '已输出 420/500 条对照记录，继续补齐剩余 80 条…' },
      ],
    },
    {
      id: 'r-shop-hero', taskId: 't-run-shop-hero', attempt: 1, sessionId: 'neige-1and', status: 'running', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-shop/.agents/worktrees/feat-landing', requested: 'demo-provider/vision-model', observed: 'demo-provider/vision-model',
      duration: '15m 40s', steps: 29, tokens: '3.1M', cost: '¥14.80', contextPct: 52.0, ctxSegs: [14, 10, 18, 10],
      lastActive: '25 秒前', stepNote: '联调大促首屏价签与懒加载',
      prompt: '改造云启商城大促首屏布局，确保图片懒加载生效并保留原有促销倒计时接口。',
      reply: '桌面端已完成，正在用子智能体核对移动端弱网加载和按钮对比度。',
      trace: ['10:15 检出 feat-landing 并改造桌面首屏', '10:24 派出 A1 ui-auditor 与 A2 perf-trace 并行核验', '10:26 A2 回报图片体积下降 66%'],
      subagents: [
        { id: 'sa-1and-1', code: 'A1', color: '#e6b450', name: 'ui-auditor', sessionId: 'sub-1and-a1', model: 'demo-provider/vision-model', status: 'running', duration: '3m 08s', steps: 9, tokens: '510k', cost: '¥2.10', contextPct: 19.6, ctxSegs: [6, 4, 6, 3.6], prompt: '检查亮暗色与 375px 宽度下的首屏价签折行与对比度。', reply: '正在生成移动端截图并核对 WCAG AA 对比度…' },
        { id: 'sa-1and-2', code: 'A2', color: '#58a6ff', name: 'perf-trace', sessionId: 'sub-1and-a2', model: 'demo-provider/flagship-model', status: 'completed', duration: '2m 19s', steps: 8, tokens: '460k', cost: '¥3.40', contextPct: 16.5, ctxSegs: [5, 4, 5, 2.5], prompt: '对比改造前后首屏请求数与关键图片体积。', reply: '首屏图片体积从 1.9MB 降至 640KB（-66%）。' },
      ],
    },
    {
      id: 'r-inquiry-eval', taskId: 't-run-inquiry-eval', attempt: 1, sessionId: 'neige-e4a1', status: 'running', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-ai-inquiry/.agents/worktrees/fix-honeypot', requested: 'demo-provider/flagship-model', observed: 'demo-provider/flagship-model',
      duration: '6m 52s', steps: 14, tokens: '1.2M', cost: '¥8.90', contextPct: 26.8, ctxSegs: [8, 5, 9, 4.8],
      lastActive: '15 秒前', stepNote: '回放 210 / 300 条历史询盘样本',
      prompt: '在 300 条已标注历史询盘上评测新提示词的高意向召回率与误杀率。',
      reply: '前 210 条召回率 94.1%，误杀率 2.4%，剩余 90 条预计 2 分钟跑完。',
      trace: ['10:23 加载 300 条标注评测集', '10:28 已完成 210 条回放，召回率 94.1%'],
      subagents: [],
    },
    {
      id: 'r-seo-crash-1', taskId: 't-seo-crash', attempt: 1, sessionId: 'neige-err1', status: 'error', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-seo-site/.agents/worktrees/perf-lcp', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '3m 11s', steps: 9, tokens: '890k', cost: '¥1.35', contextPct: 68.4, ctxSegs: [18, 12, 24, 14.4],
      lastActive: '35 分钟前', stepNote: 'Vite 构建 OOM 异常退出（exit code 134）',
      prompt: '拆分出海官网核心产品页包体并输出构建体积对比报告。',
      reply: 'ERROR: FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory during rollup chunk splitting.',
      errorDetail: 'Worker 进程在 pnpm build 阶段内存溢出中断，已自动压入处理栈等待你决定是否加大内存上限或拆分构建任务。',
      trace: ['09:52 启动 perf-lcp 分支构建', '09:53 派出 A1 bundle-analyzer 分析大依赖', '09:55 pnpm build OOM 退出 (134)，自动入处理栈'],
      subagents: [
        { id: 'sa-err1-1', code: 'A1', color: '#e28585', name: 'bundle-analyzer', sessionId: 'sub-err1-a1', model: 'demo-provider/reasoning-model', status: 'error', duration: '1m 05s', steps: 4, tokens: '210k', cost: '¥0.62', contextPct: 12.0, ctxSegs: [4, 2, 4, 2], prompt: '分析 rollup 大体积依赖来源。', reply: '父 Worker 异常中止，子分析任务被级联取消。' },
      ],
    },
    {
      id: 'r-shop-fail-1', taskId: 't-shop-delivery-fail', attempt: 1, sessionId: 'neige-f901', status: 'error', simulated: true, workerPresence: 'unknown', archived: false,
      cwd: '/workspace/demo-shop/.agents/worktrees/feat-landing', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '2m 03s', steps: 5, tokens: '310k', cost: '¥0.48', contextPct: 15.2, ctxSegs: [5, 3, 4.2, 3],
      lastActive: '18 分钟前', stepNote: '指令投递失败（会话瞬断未认领）',
      prompt: '将首页活动倒计时统一按 Asia/Shanghai 解析，避免海外浏览器出现负倒计时。',
      reply: '等待你的补充指令确认（上一条命令未送达 inbox）。',
      errorDetail: 'WorkerCommand cmd-seed-fail 处于 failed 状态，可原地重试发送而不必重建新会话。',
      trace: ['10:40 Worker 暂停等待确认', '10:42 cmd-seed-fail 投递超时未认领，留在栈顶待重试'],
      subagents: [],
    },
    {
      id: 'r-merge-1', taskId: 't-merge', attempt: 1, sessionId: 'neige-ef42', status: 'paused', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-crawler/.agents/worktrees/feat-lead-merge', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model (low)',
      duration: '4m 20s', steps: 12, tokens: '960k', cost: '¥1.60', contextPct: 28.5, ctxSegs: [9, 5, 9.5, 5],
      lastActive: '2 小时前', stepNote: '已调用 neige_request_decision，暂停等待定夺',
      prompt: '检查重复线索合并脚本对首次来源归因的影响，若涉及口径变更先上报定夺。',
      reply: '抽样 200 条发现 17 条一号多源，直接覆盖会导致历史报表偏移 8.5%，已回滚样本库并暂停等待你的选择。',
      trace: ['08:25 抽样 200 条发现 17 条一号多源', '08:27 派出 A1 sql-diff 评估下游视图', '08:29 调用 neige_request_decision 暂停等待定夺'],
      subagents: [
        { id: 'sa-ef42-1', code: 'A1', color: '#47b881', name: 'sql-diff', sessionId: 'sub-ef42-a1', model: 'demo-provider/longctx-model', status: 'completed', duration: '1m 42s', steps: 6, tokens: '410k', cost: '¥1.55', contextPct: 16.0, ctxSegs: [5, 3, 5, 3], prompt: '评估来源改存数组对下游 4 张归因视图的影响。', reply: '仅 1 张渠道首触达视图需同步改 SQL，其余 3 张兼容。' },
      ],
    },
    {
      id: 'r-overseas-1', taskId: 't-overseas', attempt: 1, sessionId: 'neige-44a1', status: 'paused', simulated: true, workerPresence: 'present', archived: false,
      cwd: null, requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '1m 15s', steps: 4, tokens: '190k', cost: '¥0.28', contextPct: 9.4, ctxSegs: [3, 2, 3, 1.4],
      lastActive: '2 天前', stepNote: '已整理主备供应商对比，等待拍板',
      prompt: '整理海外主供应商与备选报价对比。',
      reply: '已核对邮件记录，主供应商 48h 未回，澳洲备选 3 天内可报价，暂停等你选定。',
      trace: ['汇总邮件记录并暂停等待拍板'],
      subagents: [],
    },
    {
      id: 'r-crawler-rate-1', taskId: 't-crawler-rate', attempt: 1, sessionId: 'neige-r429', status: 'paused', simulated: true, workerPresence: 'present', archived: false,
      cwd: '/workspace/demo-crawler/.agents/worktrees/fix-rate-limit', requested: 'demo-provider/reasoning-model', observed: 'demo-provider/reasoning-model',
      duration: '3m 45s', steps: 10, tokens: '740k', cost: '¥2.30', contextPct: 21.0, ctxSegs: [7, 4, 6, 4],
      lastActive: '4 小时前', stepNote: '429 频控两种方案已上报，等待定夺',
      prompt: '排查采集任务 429 报错原因并给出降频与代理池成本对比。',
      reply: '已统计近 1 小时 429 占比 14.2%，暂停等待你决定是否启用备用代理池。',
      trace: ['06:40 统计 429 频控比例并暂停上报'],
      subagents: [
        { id: 'sa-r429-1', code: 'A1', color: '#58a6ff', name: 'proxy-cost-calc', sessionId: 'sub-r429-a1', model: 'demo-provider/vision-model', status: 'completed', duration: '1m 12s', steps: 4, tokens: '180k', cost: '¥0.70', contextPct: 8.4, ctxSegs: [3, 1, 2.4, 2], prompt: '核算备用住宅代理池周成本与降频方案的时效损失。', reply: '备用池 ¥120/周；降半并发预计日更延迟 6 小时。' },
      ],
    },
    {
      id: 'r-guide-1', taskId: 't-guide', attempt: 1, sessionId: 'neige-9910', status: 'failed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-seo-site/.agents/worktrees/feat-guide', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '5m 10s', steps: 15, tokens: '1.1M', cost: '¥1.75', contextPct: 31.0, ctxSegs: [9, 6, 10, 6],
      lastActive: '昨天 18:20', stepNote: '第 1 次执行：人工打回（第 4 步弹窗遮挡按钮）',
      prompt: '制作新版启用指引 6 张关键步骤截图并跑通浏览器实测。',
      reply: '已提交初版 6 张截图（人工核验发现第 4 张被提示条遮挡，已打回）。',
      trace: ['昨天 18:15 提交初版 6 张截图', '昨天 18:20 人工验收打回'],
      subagents: [],
    },
    {
      id: 'r-guide-2', taskId: 't-guide', attempt: 2, predecessorRunId: 'r-guide-1', sessionId: 'neige-9920', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-seo-site/.agents/worktrees/feat-guide', requested: 'demo-provider/vision-model', observed: 'demo-provider/vision-model',
      duration: '4m 02s', steps: 11, tokens: '860k', cost: '¥3.90', contextPct: 24.3, ctxSegs: [8, 4, 8.3, 4],
      lastActive: '15 小时前', stepNote: '第 2 次执行完成，已补齐 6 张无遮挡截图与实测记录',
      prompt: '根据打回原因重拍第 4 步截图，确保 6 张截图清晰无遮挡并复测全流程。',
      reply: '已关闭悬浮提示条后重拍全部 6 张截图，Playwright 实测 6 步全通，等待人工验收。',
      trace: ['昨天 19:10 开启第 2 次执行', '昨天 19:12 派出 A1 shot-verifier 复检 6 张图', '昨天 19:14 实测全通，提交待验收'],
      subagents: [
        { id: 'sa-9920-1', code: 'A1', color: '#47b881', name: 'shot-verifier', sessionId: 'sub-9920-a1', model: 'demo-provider/vision-model', status: 'completed', duration: '1m 18s', steps: 5, tokens: '290k', cost: '¥1.05', contextPct: 12.1, ctxSegs: [4, 2, 4.1, 2], prompt: '逐张检查 6 张截图是否存在文字截断或弹窗遮挡。', reply: '6 张全部通过视觉检查，无遮挡。' },
      ],
    },
    {
      id: 'r-edu-gap-1', taskId: 't-edu-gap', attempt: 1, sessionId: 'neige-c0n7', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-community/.agents/worktrees/feat-content', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '3m 30s', steps: 8, tokens: '520k', cost: '¥0.82', contextPct: 17.5, ctxSegs: [6, 3, 5.5, 3],
      lastActive: '3 小时前', stepNote: '声称完工但未提交可核验证据（已拦截在待补证）',
      prompt: '更新知识社区首页专题banner并提交测试站链接与双端截图。',
      reply: '已全部更新完毕！（未附任何链接或截图证据）',
      trace: ['08:05 提交完工文字但无证据，Host 拦截进待补证'],
      subagents: [],
    },
    {
      id: 'r-inquiry-log-1', taskId: 't-inquiry-log', attempt: 1, sessionId: 'neige-mask', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-edge-gateway/.agents/worktrees/fix-log-mask', requested: 'demo-provider/flagship-model', observed: 'demo-provider/flagship-model',
      duration: '4m 55s', steps: 13, tokens: '1.0M', cost: '¥7.40', contextPct: 25.0, ctxSegs: [7, 5, 8, 5],
      lastActive: '5 小时前', stepNote: '脱敏中间件与单测已完成，待人工验收',
      prompt: '对询盘网关访问日志与错误日志中的手机号做中间四位脱敏，补齐单测。',
      reply: '已补充正则与结构化字段脱敏，14/14 单测通过，抽样日志无明文手机号。',
      trace: ['06:15 脱敏单测 14/14 通过并提交待验收'],
      subagents: [
        { id: 'sa-mask-1', code: 'A1', color: '#47b881', name: 'log-sampler', sessionId: 'sub-mask-a1', model: 'demo-provider/fast-model', status: 'completed', duration: '1m 30s', steps: 5, tokens: '220k', cost: '¥0.35', contextPct: 9.8, ctxSegs: [3, 2, 2.8, 2], prompt: '抽样 500 条网关日志验证无明文手机号残留。', reply: '500/500 条全部脱敏，0 条明文残留。' },
      ],
    },
    {
      id: 'r-edu-seo-1', taskId: 't-edu-seo', attempt: 1, sessionId: 'neige-og01', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-community/.agents/worktrees/fix-og-meta', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '2m 48s', steps: 7, tokens: '410k', cost: '¥0.64', contextPct: 14.0, ctxSegs: [5, 2, 4, 3],
      lastActive: '8 小时前', stepNote: 'OG 标签修复并提交预览截图，待验收',
      prompt: '修复社区帖子详情页 og:title 与 og:image 动态输出。',
      reply: '已修复 SSR meta 注入并附分享卡片预览截图。',
      trace: ['03:10 修复 SSR OG 标签并附预览截图'],
      subagents: [],
    },
    {
      id: 'r-done-seo-1', taskId: 't-done-seo-1', attempt: 1, sessionId: 'neige-smap', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-seo-site/.agents/worktrees/old-guide-v1', requested: 'demo-provider/fast-model', observed: 'demo-provider/fast-model',
      duration: '3m 10s', steps: 9, tokens: '480k', cost: '¥0.75', contextPct: 16.0, ctxSegs: [5, 3, 5, 3],
      lastActive: '7 天前', stepNote: '已验收合并主干（可一档归档清理）',
      prompt: '新增 sitemap.xml 定时生成脚本。', reply: '已验收通过并合入 main。', trace: ['验收合并 main'], subagents: [],
    },
    {
      id: 'r-done-shop-1', taskId: 't-done-shop-1', attempt: 1, sessionId: 'neige-coup', status: 'completed', simulated: true, workerPresence: 'absent', archived: false,
      cwd: '/workspace/demo-shop/.agents/worktrees/old-banner-11', requested: 'demo-provider/flagship-model', observed: 'demo-provider/flagship-model',
      duration: '6m 15s', steps: 16, tokens: '1.4M', cost: '¥10.20', contextPct: 33.0, ctxSegs: [10, 6, 11, 6],
      lastActive: '昨天', stepNote: '12 种组合单测全绿并已验收（可一档归档清理）',
      prompt: '实现优惠券互斥校验并补齐 12 种组合单测。', reply: '12/12 单测全绿，已通过人工验收。', trace: ['昨天 12/12 单测全绿并验收'], subagents: [],
    },
  ];

  // 7. 定义证据（严格绑定 taskId + runId：r-guide-1 旧证据与 r-guide-2 新证据隔离，验收只认本轮）。
  const evidence = [
    { id: 'e-g1-1', taskId: 't-guide', runId: 'r-guide-1', criterion: '6 张关键步骤截图清晰无遮挡', title: '第 1 版截图（第 4 张有遮挡，已作废）', kind: 'screenshot', source: 'worker' },
    { id: 'e-g2-1', taskId: 't-guide', runId: 'r-guide-2', criterion: '6 张关键步骤截图清晰无遮挡', title: '第 2 版 6 张无遮挡截图（已视觉复检）', kind: 'screenshot', source: 'worker' },
    { id: 'e-g2-2', taskId: 't-guide', runId: 'r-guide-2', criterion: '浏览器实测步骤可走通', title: 'Playwright 6 步实测通过日志', kind: 'log', source: 'worker' },
    { id: 'e-inq-1', taskId: 't-inquiry-log', runId: 'r-inquiry-log-1', criterion: '日志中无明文手机号', title: '抽样 500 条网关日志脱敏校验结果', kind: 'log', source: 'worker' },
    { id: 'e-inq-2', taskId: 't-inquiry-log', runId: 'r-inquiry-log-1', criterion: '单测全绿', title: 'vitest 14/14 passed', kind: 'test', source: 'worker' },
    { id: 'e-og-1', taskId: 't-edu-seo', runId: 'r-edu-seo-1', criterion: '分享标题与缩略图显示正常', title: '微信与浏览器分享卡片截图', kind: 'screenshot', source: 'worker' },
  ];

  // 8. 定义命令（1 条预设失败命令，验证栈顶原地重试不建新 Run）。
  const commands = [
    { id: 'cmd-seed-fail', taskId: 't-shop-delivery-fail', runId: 'r-shop-fail-1', kind: 'decision', payload: { choice: 'A', instruction: '统一改用 Asia/Shanghai' }, deliveryStatus: 'failed', attempt: 1, createdAt: hoursAgoIso(0.3) },
  ];

  // 9. 处理栈初始顺序（14 条高数量样例）与近期变动、时间线事件。
  const stackOrder = [
    { kind: 'task', id: 't-merge' },
    { kind: 'task', id: 't-seo-crash' },
    { kind: 'task', id: 't-shop-delivery-fail' },
    { kind: 'task', id: 't-overseas' },
    { kind: 'task', id: 't-guide' },
    { kind: 'requirement', id: 'req-honeypot' },
    { kind: 'requirement', id: 'req-checkout' },
    { kind: 'task', id: 't-edu-gap' },
    { kind: 'task', id: 't-supplier-due' },
    { kind: 'task', id: 't-price' },
    { kind: 'task', id: 't-crawler-rate' },
    { kind: 'task', id: 't-inquiry-log' },
    { kind: 'task', id: 't-contract-sla' },
    { kind: 'task', id: 't-edu-seo' },
  ];
  const recentChanges = ['启动加载：14 项待处理已入栈，4 个 Worker 运行中，2 条异常已自动入栈'];
  const events = [
    { id: 'evt-seed-1', time: '10:42', text: '云启商城「首页活动倒计时时区修复」指令未送达，已自动入栈', read: false },
    { id: 'evt-seed-2', time: '10:25', text: '独立站「核心页构建脚本」OOM 中断，已自动入栈', read: false },
    { id: 'evt-seed-3', time: '10:00', text: '演示数据已加载：Worker、投递与模型实况均为本地模拟', read: true },
  ];

  // 10. 组装完整演示账本（demoMode=true，全部 Run 已在上方逐条标注 simulated:true）。
  return {
    version: 1,
    nextId: 200,
    today,
    settings: { persona: 'emperor', demoMode: true },
    projects,
    workspaces,
    requirements,
    tasks,
    runs,
    decisions,
    commands,
    evidence,
    verifications: [],
    events,
    recentChanges,
    stackOrder,
    laterOrder: [],
    p0Banner: null,
    idempotencyKeys: {},
  };
}

// =========================================================================
// 账本规范化与快照投影
// =========================================================================

/**
 * 规范化 loaded 账本：补齐缺失字段、剔除非法引用，保证旧版本文件可安全升级。
 * @param {object} raw 从磁盘 JSON 解析出的原始对象（可能缺字段或为旧结构）。
 * @returns {object} 字段齐备的账本状态（原地修改 raw 并返回）。
 */
function normalizeState(raw) {
  // 1. 以空账本为模板补齐所有缺失的顶层字段（不覆盖已有值）。
  const empty = createEmptyState();
  Object.keys(empty).forEach(k => {
    if (raw[k] === undefined || raw[k] === null) raw[k] = empty[k];
  });
  // 2. 校验关键标量类型，非法值回退默认。
  if (typeof raw.version !== 'number' || raw.version < 1) raw.version = 1;
  if (typeof raw.nextId !== 'number' || raw.nextId < 100) raw.nextId = 100;
  if (typeof raw.today !== 'string') raw.today = localDateIso();
  if (!raw.settings || typeof raw.settings !== 'object') raw.settings = { persona: 'emperor', workspacePath: '', autoNotify: true, demoMode: false };
  if (!['emperor', 'chairman'].includes(raw.settings.persona)) raw.settings.persona = 'emperor';
  if (typeof raw.settings.workspacePath !== 'string') raw.settings.workspacePath = '';
  if (raw.settings.autoNotify === undefined) raw.settings.autoNotify = true;
  else raw.settings.autoNotify = raw.settings.autoNotify !== false;
  if (raw.settings.pixelWorld === undefined) raw.settings.pixelWorld = true;
  else raw.settings.pixelWorld = raw.settings.pixelWorld !== false;
  raw.settings.demoMode = raw.settings.demoMode === true;
  raw.settings.modelPolicy = normalizeModelPolicy(raw.settings.modelPolicy);
  raw.settings.workerPolicy = normalizeWorkerPolicy(raw.settings.workerPolicy);
  if (!raw.idempotencyKeys || typeof raw.idempotencyKeys !== 'object') raw.idempotencyKeys = {};
  // 3. 数组字段兜底为非数组时重置，栈引用剔除未知 kind。
  ['projects', 'workspaces', 'requirements', 'tasks', 'runs', 'decisions', 'commands', 'evidence', 'verifications', 'events', 'recentChanges', 'stackOrder', 'laterOrder'].forEach(k => {
    if (!Array.isArray(raw[k])) raw[k] = [];
  });
  const cleanTags = (v) => (Array.isArray(v) ? [...new Set(v.map(t => String(t || '').trim().replace(/^#+/, '')).filter(Boolean))] : []);
  raw.projects = raw.projects.map(p => ({ ...p, tags: cleanTags(p?.tags) }));
  raw.requirements = raw.requirements.map(r => ({ ...r, tags: cleanTags(r?.tags) }));
  raw.tasks = raw.tasks.map(t => ({ ...t, tags: cleanTags(t?.tags) }));
  raw.stackOrder = raw.stackOrder.filter(ref => ref && ['task', 'requirement'].includes(ref.kind) && typeof ref.id === 'string');
  raw.laterOrder = raw.laterOrder.filter(ref => ref && ['task', 'requirement'].includes(ref.kind) && typeof ref.id === 'string');
  return raw;
}

/**
 * 计算全局指标计数（供顶栏徽章与快照 metrics 使用）。
 * @param {object} state 账本状态对象（须已 syncStack）。
 * @returns {{stackCount:number,errorCount:number,runningCount:number,pausedCount:number,laterCount:number,
 *   projectCount:number,overdueCount:number,followUpCount:number}} 八项精确计数。
 */
function computeMetrics(state) {
  // 1. 处理栈与稍后再看计数；异常按栈内 error 类元数据统计。
  const stackCount = state.stackOrder.length;
  const errorCount = state.stackOrder.filter(ref => stackMeta(state, ref).type === 'error').length;
  // 2. 编队运行/等待计数（排除已归档 Run）。
  const liveRuns = state.runs.filter(r => !r.archived);
  const runningCount = liveRuns.filter(r => r.status === 'running').length;
  const pausedCount = liveRuns.filter(r => r.status === 'paused').length;
  // 3. 时间风险：未结项对象的逾期数与外部回访数。
  const activeTasks = state.tasks.filter(t => !t.archived && !['done', 'cancelled', 'promoted'].includes(t.status));
  const activeReqs = state.requirements.filter(r => !r.archived && !['accepted', 'cancelled'].includes(r.status));
  const overdueCount = [...activeTasks, ...activeReqs].filter(e => {
    const diff = dayDiffIso(e.dueDate, state.today);
    return diff !== null && diff < 0;
  }).length;
  const followUpCount = activeTasks.filter(t => Boolean(t.followUpAt)).length;
  return {
    stackCount,
    errorCount,
    runningCount,
    pausedCount,
    laterCount: state.laterOrder.length,
    projectCount: state.projects.length,
    overdueCount,
    followUpCount,
  };
}

// =========================================================================
// 原子持久化 Store
// =========================================================================

/**
 * 创建账本 store：串行 Promise 写链 + 乐观锁 + 幂等重放 + tmp/rename 原子落盘 + 订阅通知。
 * @param {string} filePath 账本 JSON 文件绝对路径（父目录不存在时自动 mkdir -p）。
 * @param {object} [options] 可选配置：initialState 对象（load 时文件不存在则用它替代空账本，缺省 createEmptyState()）。
 * @returns {{filePath:string,load:Function,getState:Function,getSnapshot:Function,mutate:Function,subscribe:Function,dispose:Function}}
 *   store 对象；mutate 返回 {state,result}，subscribe 返回取消函数。
 */
export function createLedgerStore(filePath, options = {}) {
  // 1. 初始化内存态、写链尾指针与订阅者集合。
  let state = normalizeState(options.initialState ? structuredClone(options.initialState) : createEmptyState());
  let writeChain = Promise.resolve();
  const listeners = new Set();
  let disposed = false;

  /**
   * 通知全部订阅者（try/catch 保护，单个回调异常不阻断主流程）。
   * @param {object} snapshot 最新完整快照（getSnapshot 产物）。
   * @returns {void} 同步逐个调用回调。
   */
  function notify(snapshot) {
    listeners.forEach(fn => {
      try { fn(snapshot); } catch { /* 订阅者异常不影响账本主流程 */ }
    });
  }

  /**
   * 原子落盘：写 tmp 文件后 rename 覆盖目标（自动创建父目录）。
   * @param {object} target 要持久化的账本状态对象。
   * @returns {Promise<void>} 落盘完成；失败时抛出原始 fs 错误。
   */
  async function persist(target) {
    // 1. 确保父目录存在。
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    // 2. 写入进程+时间戳唯一 tmp 文件（紧凑 JSON 减小体积与序列化开销），避免并发写互相覆盖。
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    const json = JSON.stringify(target);
    await fs.promises.writeFile(tmp, json, 'utf8');
    // 3. 原子 rename 到目标路径（同分区 rename 是原子操作，崩溃不会留半截 JSON）。
    try {
      await fs.promises.rename(tmp, filePath);
    } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  const store = {
    filePath,

    /**
     * 读取账本文件：不存在则初始化空账本（或 options.initialState）并落盘；存在则解析、规范化并 syncStack。
     * @returns {Promise<object>} 加载完成的内存 state。
     * @throws {Error} 文件存在但 JSON 解析失败时抛出（不静默吞掉损坏数据）。
     */
    async load() {
      // 1. 尝试读取文件；ENOENT 视为首次启动。
      let raw = null;
      try {
        raw = await fs.promises.readFile(filePath, 'utf8');
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      // 2. 首次启动：用初始状态落盘；否则解析、规范化并清理历史遗留的只读 cleanup.preview 膨胀幂等项。
      if (raw === null) {
        state = normalizeState(options.initialState ? structuredClone(options.initialState) : createEmptyState());
        await persist(state);
      } else {
        state = normalizeState(JSON.parse(raw));
        let pruned = false;
        for (const k of Object.keys(state.idempotencyKeys || {})) {
          if (k.startsWith('cleanup.preview:')) {
            delete state.idempotencyKeys[k];
            pruned = true;
          }
        }
        if (pruned) {
          await persist(state).catch(() => {});
        }
      }
      // 3. 刷新今日并同步处理栈（剔除失效引用、压入新待办）。
      state.today = localDateIso();
      syncStack(state);
      return state;
    },

    /**
     * 返回当前内存 state（同一对象引用，调用方不得绕过 mutate 直接修改）。
     * @returns {object} 当前账本状态。
     */
    getState() {
      return state;
    },

    /**
     * 返回给 Client/API 的完整 JSON 快照（含栈元数据、指标、秘书上下文预览与 Host 侧附加信息）。
     * @param {object} [extras] Host 注入的运行时信息：hostWorkspaces 工作区清单数组；
     *   modelCatalog 模型目录数组；activeSessionId 当前主会话 ID。
     * @returns {object} {...state, stackMetaByKey, metrics, contextPreview, hostWorkspaces, modelCatalog, activeSessionId}。
     */
    getSnapshot(extras = {}) {
      // 1. 先同步栈，保证快照内 stackOrder 与元数据一致。
      syncStack(state);
      // 2. 为 stackOrder + laterOrder 全部条目计算 stackMeta 投影。
      const stackMetaByKey = {};
      [...state.stackOrder, ...state.laterOrder].forEach(ref => {
        const key = `${ref.kind}:${ref.id}`;
        if (!stackMetaByKey[key]) stackMetaByKey[key] = stackMeta(state, ref);
      });
      // 3. 组装完整快照（剔除仅供 Host 幂等去重使用的 idempotencyKeys，避免数 MB 内部缓存随快照/SSE 反复传输）。
      const { idempotencyKeys: _omitIdempotency, ...publicState } = state;
      return {
        ...publicState,
        stackMetaByKey,
        metrics: computeMetrics(state),
        contextPreview: buildSecretaryContext(state),
        hostWorkspaces: extras.hostWorkspaces ?? [],
        modelCatalog: extras.modelCatalog ?? [],
        activeSessionId: extras.activeSessionId ?? null,
      };
    },

    /**
     * 在串行写链内执行一次账本变更：乐观锁校验 → 幂等重放 → 深拷贝执行 → 异常回滚 → 原子落盘 → 通知。
     * @param {Function} mutatorFn 变更函数 (state)=>result，原地修改 state 并返回业务结果；
     *   抛错时内存回滚到执行前快照，不落盘、不通知。
     * @param {object} [meta] 控制参数：expectedVersion 数字（传入且 !== state.version 时抛 code='VERSION_CONFLICT'）；
     *   idempotencyKey 字符串（命中历史键时直接返回原结果不重复执行；仅保留最近 200 条防膨胀）。
     * @returns {Promise<{state:object,result:*}>} 变更后的 state 与 mutator 返回值。
     * @throws {Error} VERSION_CONFLICT / mutator 抛出的业务错误 / fs 落盘错误。
     */
    mutate(mutatorFn, meta = {}) {
      // 1. dispose 调用后同步拒绝新入队变更；已排队的在途变更允许自然排空，避免热重载时抛未捕获异常。
      //    拒绝 promise 先自挂 no-op catch：await 的调用方仍能拿到真实错误，但 fire-and-forget 的调用
      //    不会再把 unhandledRejection 冒泡到主包 failLoud 兕底、拉死整个 web 进程（2026-12-02/05 崩溃根因）。
      if (disposed) {
        const rejected = Promise.reject(new Error('store 已 dispose，拒绝新的变更'));
        rejected.catch(() => {});
        return rejected;
      }
      // 2. 把本次变更排到写链尾部，保证并发 mutate 严格串行。
      const task = writeChain.then(async () => {
        // 2. 幂等重放：命中历史键直接返回原结果（不重复执行、不递增版本）。
        if (meta.idempotencyKey && state.idempotencyKeys[meta.idempotencyKey]) {
          return { state, result: state.idempotencyKeys[meta.idempotencyKey].result, replayed: true };
        }
        // 3. 乐观锁：expectedVersion 与当前版本不一致说明有并发写，拒绝本次变更。
        if (meta.expectedVersion !== undefined && meta.expectedVersion !== state.version) {
          const err = new Error(`版本冲突：期望 ${meta.expectedVersion}，当前 ${state.version}`);
          err.code = 'VERSION_CONFLICT';
          throw err;
        }
        // 4. 深拷贝执行前快照，mutator 抛错时整体回滚，内存不脏写。
        const backup = structuredClone(state);
        let result;
        try {
          // 4.1 注入 demo 工厂（避免 reducer↔ledger 循环依赖），执行变更。
          state.__demoSeedFactory = createDemoSeedState;
          state.__emptyStateFactory = createEmptyState;
          result = mutatorFn(state);
          delete state.__demoSeedFactory;
          delete state.__emptyStateFactory;
          // 4.2 同步今日与处理栈，递增版本号。
          state.today = localDateIso();
          syncStack(state);
          state.version += 1;
          // 4.3 登记幂等键并裁剪到最近 200 条（按插入顺序淘汰最旧）。
          if (meta.idempotencyKey) {
            state.idempotencyKeys[meta.idempotencyKey] = { at: new Date().toISOString(), result: structuredClone(result ?? null) };
            const keys = Object.keys(state.idempotencyKeys);
            if (keys.length > 200) {
              keys.slice(0, keys.length - 200).forEach(k => { delete state.idempotencyKeys[k]; });
            }
          }
        } catch (err) {
          // 4.4 回滚：用备份整体替换内存内容（保持同一对象引用，外部持有者不失效）。
          Object.keys(state).forEach(k => { delete state[k]; });
          Object.assign(state, backup);
          throw err;
        }
        // 5. 原子落盘（tmp+rename）；失败同样回滚内存，保证磁盘与内存一致。
        try {
          await persist(state);
        } catch (err) {
          Object.keys(state).forEach(k => { delete state[k]; });
          Object.assign(state, backup);
          throw err;
        }
        // 6. 仅在存在订阅者时构建快照并通知（避免无监听时白算 contextPreview 与 stackMeta）。
        if (listeners.size > 0) notify(store.getSnapshot());
        return { state, result };
      });
      // 7. 写链尾指针吞掉本次 rejection，避免一次失败卡死后续所有 mutate。
      writeChain = task.catch(() => {});
      // 8. 返回前给 task 自挂 no-op catch：await 的调用方照常拿到错误，fire-and-forget 的调用不会触发
      //    全局 unhandledRejection 兕底（热重载 dispose 竞态的最后一道防线）。
      task.catch(() => {});
      return task;
    },

    /**
     * 注册变更订阅回调（每次成功 mutate 落盘后以最新快照调用）。
     * @param {Function} listener 回调 (snapshot)=>void；异常会被吞掉不影响主流程。
     * @returns {Function} 取消订阅函数（调用后不再收到通知）。
     */
    subscribe(listener) {
      // 1. 加入集合并返回闭包取消器。
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    /**
     * 收尾：等待写链上全部已排队变更完成，之后拒绝新的 mutate。
     * @returns {Promise<void>} 写链排空后 resolve。
     */
    async dispose() {
      // 1. 标记关闭并等待写链尾（含所有已排队任务）。
      disposed = true;
      await writeChain;
    },
  };
  return store;
}