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

    // 0. 可选捕获 uiWorkspace 服务（Cordis 中未显式 inject 的服务直接读 ctx.uiWorkspace 会抛错）。
    try {
      ctx.inject(['uiWorkspace'], (services) => {
        NeigeClient._uiWorkspace = services?.uiWorkspace ?? services ?? null;
      });
    } catch { /* 无工作区服务时降级 */ }

    // 1. 注入唯一前缀样式表。
    ctx.effect(() => {
      const style = document.createElement('style');
      style.dataset.plugin = '@local/dsh-neige';
      style.textContent = NeigeClient.CSS;
      document.head.appendChild(style);
      return () => style.remove();
    }, '@local/dsh-neige:styles');

    // 2. 启动共享 store，并根据 persona 动态同步左侧栏与设置页标题（御书房 / 总经办）。
    void NeigeClient.store.start();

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
      }, (props) => h(NeigeClient.SealIcon, { persona: NeigeClient.store.getState()?.snapshot?.settings?.persona || 'emperor', size: props.size || 18 })));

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
