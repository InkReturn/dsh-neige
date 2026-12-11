/**
 * 御书房 / 总经办 Cordis Client 入口：
 * 1. sidebar.panellist + main（朱印图标 + 御书房/总经办动态名 + 嵌入式原生对话）
 * 2. settings.section + settings.section.icon（DSH 原生设置页同步入口 + 真图标）
 * 3. shell.overlay（编辑弹窗、三档归档弹窗、工作台直达设置弹窗与 Toast）
 */

NeigeClient.plugin = {
  inject: ['sessions', 'slots'],
  apply(ctx) {
    NeigeClient._ctx = ctx;
    NeigeClient._uiWorkspace = null;

    // 0. 可选捕获 uiWorkspace 与 sidebarRight 服务（Cordis 中未显式 inject 的服务直接读会抛错）。
    //    在主面板处于 neige-panel 时，DSH 的 rightbar 会故意卸载 session surface（activePanelId !== null），
    //    导致内嵌原生会话里点击文件卡片/文件链接/外部链接调用 sidebarRight.openResource/openTab 时抛
    //    "sidebarRight: no session surface is mounted"。此处做安全兜底包装：
    //    - 普通对话页（activePanelId === null，sidebarRight.mounted 有值）100% 透传原方法零改动；
    //    - 仅当原调用报 "no session surface is mounted" 时，接管并打开内阁原生内联预览器（HTML 沙箱/图片/PDF/代码/文本）或新标签页。
    try {
      ctx.inject(['uiWorkspace'], (services) => {
        NeigeClient._uiWorkspace = services?.uiWorkspace ?? services ?? null;
      });
    } catch { /* 无工作区服务时降级 */ }

    try {
      ctx.inject(['sidebarRight'], (services) => {
        const sr = services?.sidebarRight;
        if (!sr || typeof sr.openResource !== 'function') return;
        const origOpenResource = sr.openResource.bind(sr);
        const origOpenTab = typeof sr.openTab === 'function' ? sr.openTab.bind(sr) : null;
        const isSurfaceUnmounted = (err) => String(err?.message || err || '').includes('no session surface is mounted');

        sr.openResource = function patchedOpenResource(address, options) {
          try {
            return origOpenResource(address, options);
          } catch (err) {
            if (!isSurfaceUnmounted(err)) throw err;
            const addr = String(address || '');
            if (addr.startsWith('dsh-resource://file/')) {
              NeigeClient.store.openPreview({ address: addr, line: options?.params?.line });
              return undefined;
            }
            NeigeClient.store.toast(`当前面板暂不支持该资源预览：${addr.slice(0, 60)}`);
            return undefined;
          }
        };

        if (origOpenTab) {
          sr.openTab = function patchedOpenTab(kind, options) {
            try {
              return origOpenTab(kind, options);
            } catch (err) {
              if (!isSurfaceUnmounted(err)) throw err;
              if (kind === 'browser' && options?.params?.url) {
                window.open(options.params.url, '_blank', 'noopener,noreferrer');
                return undefined;
              }
              NeigeClient.store.toast('请切回原生对话页使用右侧工具栏');
              return undefined;
            }
          };
        }

        services.effect(() => () => {
          try {
            sr.openResource = origOpenResource;
            if (origOpenTab) sr.openTab = origOpenTab;
          } catch { /* 忽略恢复异常 */ }
        }, '@local/dsh-neige:sidebar-right-fallback');
      });
    } catch { /* 宿主未注册 sidebarRight 时静默跳过 */ }

    // 1. 注入唯一前缀样式表。
    ctx.effect(() => {
      const style = document.createElement('style');
      style.dataset.plugin = '@local/dsh-neige';
      style.textContent = NeigeClient.CSS;
      document.head.appendChild(style);
      return () => style.remove();
    }, '@local/dsh-neige:styles');

    // 2. 绑定宿主 sessions 服务（目录订阅 + 秘书会话保活）；SSE 推流由工作台面板挂载时按需开启，
    //    面板关闭或页面隐藏即暂停，绝不在未打开内阁时后台空转长连接。
    ctx.effect(() => {
      NeigeClient.store.attachSessions(ctx.sessions || ctx.get?.('sessions') || null);
      return () => NeigeClient.store.stop();
    }, '@local/dsh-neige:store');

    let lastOffice = NeigeClient.store.officeName();
    let disposeSidebar = null;
    let disposeSettings = null;
    let disposeSettingsIcon = null;

    const registerDynamicLabels = () => {
      const title = NeigeClient.store.officeName();
      if (disposeSidebar) { try { disposeSidebar(); } catch { /* 忽略 */ } }
      disposeSidebar = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: 'neige-panel',
        order: 25,
        label: () => NeigeClient.store.officeName(),
      }, (props) => h(NeigeClient.SidebarSealBadge, { size: props.size || 18 })));

      if (disposeSettings) { try { disposeSettings(); } catch { /* 忽略 */ } }
      disposeSettings = ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'neige-settings',
        order: 42,
        label: () => NeigeClient.store.officeName(),
      }, () => h(NeigeClient.SettingsSection, null)));

      if (disposeSettingsIcon) { try { disposeSettingsIcon(); } catch { /* 忽略 */ } }
      try {
        disposeSettingsIcon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'neige-settings',
        }, (props) => h(NeigeClient.SealIcon, { persona: NeigeClient.store.getState()?.snapshot?.settings?.persona || 'emperor', size: props.size || 16 })));
      } catch { /* 旧宿主无 settings.section.icon 时静默降级 */ }
      lastOffice = title;
    };

    registerDynamicLabels();
    ctx.effect(() => {
      const unsub = NeigeClient.store.subscribe(() => {
        const next = NeigeClient.store.officeName();
        if (next !== lastOffice) registerDynamicLabels();
      });
      return () => {
        unsub();
        try { disposeSidebar?.(); } catch { /* 忽略 */ }
        try { disposeSettings?.(); } catch { /* 忽略 */ }
        try { disposeSettingsIcon?.(); } catch { /* 忽略 */ }
      };
    }, '@local/dsh-neige:dynamic-labels');

    // 3. 主工作台面板（声明两个独立的 session 作用域子槽：主秘书会话 + 选中 Worker 原地原生会话）。
    ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: 'neige-panel',
      children: {
        'neige.conversation': { kind: 'single', scope: 'session' },
        'neige.worker.conversation': { kind: 'single', scope: 'session' },
      },
    }, (props) => h(NeigeClient.NeigeMainPage, { ...props, ctx }))), '@local/dsh-neige:main');

    ctx.effect(() => ctx.slots.inject('neige.conversation', () => ctx.slots.register({
      name: 'neige.conversation',
    }, NeigeClient.SecretaryConversation)), '@local/dsh-neige:conversation');

    ctx.effect(() => ctx.slots.inject('neige.worker.conversation', () => ctx.slots.register({
      name: 'neige.worker.conversation',
    }, NeigeClient.SecretaryConversation)), '@local/dsh-neige:worker-conversation');

    // 4. 全局 overlay 挂载编辑、归档、直达设置弹窗与 Toast。
    //    输入框上方不再挂自造「朱批」办理卡，全部提问与拍板交回 DSH 原生对话与 ask_user_question。
    ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'neige-modals',
      order: 80,
    }, () => h(React.Fragment, null,
      h(NeigeClient.EditorModal, null),
      h(NeigeClient.CleanupModal, null),
      h(NeigeClient.SettingsModal, null),
      h(NeigeClient.Toast, null)))), '@local/dsh-neige:overlay');
  },
};
