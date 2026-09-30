/**
 * 登录闸门 + 连接状态徽标（M1 的客户端 UI，DOM 层，移动优先）。
 *
 * 为什么挂在启动屏上：`index.html` 里的 `#boot-splash` 本来就是一块全屏、带标题/状态行/
 * 进度条的遮罩，`hideSplash()` 会在 core.boot() 完成后移除它。把登录表单塞进同一块遮罩，
 * 就得到一个"登录 → 下载世界 → 交给 Phaser"的连续过程，玩家不会在中间看见空白屏，
 * 而且**不需要改 index.html / AssetManager**（那两个都不归这份改动动）。
 * 找不到 `#boot-splash`（例如脚本环境或以后改了页面）时退化为独立遮罩，行为一致。
 *
 * 移动端优先的具体含义：390×844 上一屏放得下"标题 + 状态 + 两个字段 + 主按钮"，
 * 卡片贴底（拇指热区），按钮走 HUD 既有的 `.btn`（min-height 48px），字段 ≥44px，
 * 不新增按钮/字段的视觉语言。
 *
 * 诚实原则：这里不出现任何假数字。世界体量是量出来的字节数，延迟是 ping 出来的 RTT，
 * 重试倒计时是退避算法算出来的，服务器地址是从页面 origin 推导的那一条。
 */
import { h, icon, setMeter, setText, toggleCls } from './render';
import type { AuthCode } from '../shared/protocol';
import type { NetState } from '../game/net/connection';
import type { NetView } from '../game/net/remoteCore';

export interface AuthRequest {
  kind: 'login' | 'register';
  user: string;
  pass: string;
}

export interface GateHandlers {
  onSubmit(request: AuthRequest): void;
  onRetry(): void;
  onSignOut(): void;
}

export type GateStage =
  | 'auth'
  | 'resuming'
  | 'connecting'
  | 'world'
  | 'building'
  | 'ready'
  | 'world-timeout';

export interface LoginGate {
  show(): void;
  hide(): void;
  destroy(): void;
  /** 令牌失效 / 被踢回登录页时重新展开表单 */
  showAuth(): void;
  setStage(stage: GateStage): void;
  setNet(state: NetState): void;
  setAuthError(code: AuthCode, serverMessage: string): void;
  setWorldLoaded(bytes: number, width: number, height: number): void;
}

export interface NetBadge {
  update(view: NetView): void;
  destroy(): void;
}

/** 本地字段门槛：不到这里就发请求只会多刷一次服务端错误（服务端仍会再判一遍） */
const MIN_USER = 3;
const MIN_PASS = 6;
/** 在线但 RTT 高到这个程度才显示延迟徽标：低于它属于正常手感范围，别吵 */
const LAGGY_LATENCY_MS = 250;

/**
 * AuthCode → 给玩家看的一句话。
 *
 * 'nope' 故意写成"用户名或密码不正确"这一句**双向**的话：
 * 服务端在"这个用户不存在"和"密码错了"两种情况下都回同一个 code，
 * 界面也就绝不能分出两种文案 —— 否则登录页就成了别人枚举用户名的工具。
 */
const AUTH_COPY: Record<AuthCode, string> = {
  bad_input: '用户名或密码的格式不符合要求',
  taken: '这个用户名已经有人用了，换一个试试',
  nope: '用户名或密码不正确',
  closed: '服务器暂时不接受从这里进入',
  server: '服务器处理出错了，稍后再试'
};

/** connection 的原因短码 → 人话（徽标与闸门共用一张表，避免两处说法不一） */
const REASON_COPY = {
  boot: '正在连接服务器',
  manual_retry: '正在重新连接',
  backoff: '正在重连',
  link_down: '连接中断',
  stalled: '服务器没有响应',
  write_failed: '发送失败',
  connect_failed: '连不上服务器',
  retries_exhausted: '一直连不上，已停止自动重试',
  server_shutdown: '服务器正在关闭',
  token_rejected: '登录状态已过期，请重新登录',
  bye: '服务器结束了这次连接',
  world_time: '服务器没有把世界送来',
  unknown: '连接异常'
} as const satisfies Record<string, string>;

type ReasonKey = keyof typeof REASON_COPY;

function reasonText(state: NetState): string {
  const colon = state.reason.indexOf(':');
  const head = (colon < 0 ? state.reason : state.reason.slice(0, colon)) as ReasonKey;
  const tail = colon < 0 ? '' : state.reason.slice(colon + 1);
  const base = REASON_COPY[head] ?? REASON_COPY.unknown;
  if (head === 'bye' && tail) return `${base}（${tail}）`;
  return base;
}

function stageLabel(state: NetState): string {
  switch (state.phase) {
    case 'connecting':
      return '正在连接';
    case 'online':
      return '在线';
    case 'reconnecting':
      return `正在重连 第${state.attempt}次`;
    case 'offline':
      return '已离线';
    case 'signedOut':
      return '未登录';
  }
}

/** 退避倒计时：把"下一次重试还有几秒"算给玩家看，而不是让他盯一个假 spinner */
function retryCountdown(state: NetState): string {
  if (state.phase !== 'reconnecting' || state.retryInMs <= 0) return '';
  const seconds = Math.max(1, Math.round(state.retryInMs / 1000));
  return `${seconds} 秒后重试`;
}

function kbytesLabel(bytes: number): string {
  if (bytes <= 0) return '';
  return `${(bytes / 1024).toFixed(0)} KB`;
}

const WORLD_STEPS: { key: GateStage; label: string }[] = [
  { key: 'connecting', label: '连接服务器' },
  { key: 'world', label: '验证身份' },
  { key: 'building', label: '下载世界' },
  { key: 'ready', label: '生成画面' }
];

/** 阶段进度：条上走的是"到了第几步"，字节量到了才报实测数字（不是编的百分比） */
const STAGE_RATIO: Record<GateStage, number> = {
  auth: 0.08,
  resuming: 0.16,
  connecting: 0.28,
  world: 0.46,
  building: 0.72,
  ready: 1,
  'world-timeout': 0.46
};

// ---------------------------------------------------------------------------
// 登录闸门
// ---------------------------------------------------------------------------

/**
 * @param view 只读的连接视图（地址 / session / 状态）
 * @param handlers 交给 RemoteCore 的三个动作：提交登录、重试连接、退出登录
 */
export function createLoginGate(view: NetView, handlers: GateHandlers): LoginGate {
  const splash = document.getElementById('boot-splash');
  const standalone = splash === null;

  const root = h('div', {
    class: standalone ? 'login-gate login-gate--standalone' : 'login-gate',
    id: 'login-gate',
    role: 'dialog',
    'aria-label': '登录生态村'
  });

  // ---- 服务器地址：显式写出来，玩家/我们排障时第一眼就该看到它在跟谁说话
  const serverLine = h('div', { class: 'login-server' });
  serverLine.appendChild(icon('info', 14));
  const serverText = h('span', { class: 'login-server__value' });
  serverLine.appendChild(serverText);

  // ---- 身份行：登录后显示"以 X 进入世界 Y"
  const sessionLine = h('div', { class: 'login-session', hidden: true });
  const sessionText = h('span', {});
  sessionLine.appendChild(sessionText);
  const signOutBtn = h('button', { class: 'btn ghost sm', type: 'button', text: '换个账号' });
  signOutBtn.addEventListener('click', () => handlers.onSignOut());
  sessionLine.appendChild(signOutBtn);

  const heading = h('div', { class: 'login-title', text: '进入你的生态村' });
  const statusLine = h('div', { class: 'login-status', role: 'status', 'aria-live': 'polite' });
  const meter = h('div', { class: 'meter login-meter' }, h('i', {}));

  // ---- 登录 / 注册切换（复用 HUD 的 .chip，不另造控件）
  const tabs = h('div', { class: 'chips login-tabs' });
  const tabLogin = h('button', { class: 'chip on', type: 'button', text: '登录' });
  const tabRegister = h('button', { class: 'chip', type: 'button', text: '注册新账号' });
  tabs.appendChild(tabLogin);
  tabs.appendChild(tabRegister);

  // ---- 表单
  const form = h('form', { class: 'login-form', novalidate: 'true' });
  const userLabel = h('label', { class: 'login-field' }, h('span', { class: 'login-field__k', text: '用户名' }));
  const userInput = h('input', {
    class: 'login-input',
    type: 'text',
    name: 'user',
    autocomplete: 'username',
    autocapitalize: 'none',
    spellcheck: 'false',
    maxlength: '24',
    placeholder: '3 个字符以上',
    'enterkeyhint': 'next'
  }) as HTMLInputElement;
  userLabel.appendChild(userInput);

  const passLabel = h('label', { class: 'login-field' }, h('span', { class: 'login-field__k', text: '密码' }));
  const passInput = h('input', {
    class: 'login-input',
    type: 'password',
    name: 'pass',
    autocomplete: 'current-password',
    maxlength: '64',
    placeholder: '6 位以上',
    'enterkeyhint': 'go'
  }) as HTMLInputElement;
  passLabel.appendChild(passInput);

  const errorLine = h('p', { class: 'login-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn login-submit', type: 'submit', text: '进入世界' }) as HTMLButtonElement;

  form.appendChild(userLabel);
  form.appendChild(passLabel);
  form.appendChild(errorLine);
  form.appendChild(submit);

  // ---- 世界装载步骤（每一步都绑一条真实消息，没到就是没到）
  const steps = h('ul', { class: 'login-steps' });
  const stepNodes = WORLD_STEPS.map((step) => {
    const dot = h('i', { class: 'login-step__mark' });
    const label = h('span', { class: 'login-step__label', text: step.label });
    const detail = h('span', { class: 'login-step__detail' });
    const el = h('li', { class: 'login-step' }, dot, label, detail);
    steps.appendChild(el);
    return { step, el, detail };
  });
  const stepsBlock = h('div', { class: 'login-loading' }, h('div', { class: 'login-loading__head', text: '正在准备世界' }), steps);

  const retryRow = h('div', { class: 'login-retry' });
  const retryBtn = h('button', { class: 'btn ghost', type: 'button', text: '立即重试' }) as HTMLButtonElement;
  retryBtn.addEventListener('click', () => handlers.onRetry());
  retryRow.appendChild(retryBtn);

  root.appendChild(heading);
  root.appendChild(serverLine);
  root.appendChild(sessionLine);
  root.appendChild(statusLine);
  root.appendChild(meter);
  root.appendChild(tabs);
  root.appendChild(form);
  root.appendChild(stepsBlock);
  root.appendChild(retryRow);
  (splash ?? document.getElementById('app') ?? document.body).appendChild(root);

  let mode: 'login' | 'register' = 'login';
  let stage: GateStage = view.hasToken ? 'resuming' : 'auth';
  let destroyed = false;
  /** 世界下载已经报过实测数字，之后状态行不再被连接文案覆盖 */
  let worldMeasured = false;

  const applyMode = (): void => {
    toggleCls(tabLogin, 'on', mode === 'login');
    toggleCls(tabRegister, 'on', mode === 'register');
    setText(submit, mode === 'login' ? '进入世界' : '注册并进入');
    setText(passInput, '');
    setInputAutofill(mode);
    setError(null);
    // 切换标签保留已输入的用户名：手机上重打一次账号是纯粹的折磨
  };

  const setInputAutofill = (next: 'login' | 'register'): void => {
    // 注册时给新密码建议，浏览器就不会把旧密码塞进"登录"框里（手机上的自动填充很aggressive）
    passInput.setAttribute('autocomplete', next === 'register' ? 'new-password' : 'current-password');
  };

  const setError = (message: string | null): void => {
    if (message === null) {
      errorLine.hidden = true;
      setText(errorLine, '');
      toggleCls(userInput, 'login-input--bad', false);
      toggleCls(passInput, 'login-input--bad', false);
      return;
    }
    errorLine.hidden = false;
    setText(errorLine, message);
  };

  /** 本地校验：拦下"什么都没填"这种必然被服务端拒的提交 */
  const validate = (): string | null => {
    const user = userInput.value.trim();
    const pass = passInput.value;
    if (user.length < MIN_USER) return `用户名至少要 ${MIN_USER} 个字符`;
    if (pass.length < MIN_PASS) return `密码至少要 ${MIN_PASS} 位`;
    return null;
  };

  const submitForm = (): void => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    submit.disabled = true;
    setText(submit, mode === 'login' ? '正在进入…' : '正在注册…');
    handlers.onSubmit({ kind: mode, user: userInput.value.trim(), pass: passInput.value });
  };

  const onFormSubmit = (event: Event): void => {
    event.preventDefault();
    submitForm();
  };
  form.addEventListener('submit', onFormSubmit);
  const onUserKey = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      passInput.focus();
    }
  };
  userInput.addEventListener('keydown', onUserKey);
  tabLogin.addEventListener('click', () => {
    mode = 'login';
    applyMode();
  });
  tabRegister.addEventListener('click', () => {
    mode = 'register';
    applyMode();
  });
  // 输入即解锁：登录请求发出去后如果被打回，玩家改一个字就能再按
  const onInput = (): void => {
    submit.disabled = false;
    setText(submit, mode === 'login' ? '进入世界' : '注册并进入');
  };
  userInput.addEventListener('input', onInput);
  passInput.addEventListener('input', onInput);

  const setStepState = (key: GateStage, state: 'wait' | 'active' | 'done' | 'fail', detail?: string): void => {
    const entry = stepNodes.find((node) => node.step.key === key);
    if (!entry) return;
    toggleCls(entry.el, 'is-wait', state === 'wait');
    toggleCls(entry.el, 'is-active', state === 'active');
    toggleCls(entry.el, 'is-done', state === 'done');
    toggleCls(entry.el, 'is-fail', state === 'fail');
    if (detail !== undefined) setText(entry.detail, detail);
  };

  /** 阶段决定"哪些步骤还没开始 / 正在进行 / 已经完成"，每一步都由真实消息推进 */
  const renderSteps = (): void => {
    const order = WORLD_STEPS.map((s) => s.key);
    if (stage === 'ready') {
      for (const key of order) setStepState(key, 'done');
      return;
    }
    if (stage === 'world-timeout') {
      setStepState('connecting', 'done');
      setStepState('world', 'done');
      setStepState('building', 'fail', '没等到');
      setStepState('ready', 'wait');
      return;
    }
    const anchor: GateStage = stage === 'auth' || stage === 'resuming' ? 'connecting' : stage;
    const current = order.indexOf(anchor);
    order.forEach((key, index) => {
      if (index < current) setStepState(key, 'done');
      else if (index === current) setStepState(key, 'active');
      else setStepState(key, 'wait');
    });
  };

  const renderStatus = (state: NetState): void => {
    setText(serverText, state.url);
    if (worldMeasured && (stage === 'building' || stage === 'ready')) return;
    const parts: string[] = [stageLabel(state)];
    if (state.phase === 'online') parts.push(`延迟 ${state.latencyMs || 0} ms`);
    const countdown = retryCountdown(state);
    if (countdown) parts.push(countdown);
    if (state.phase === 'offline' || state.phase === 'signedOut') parts.push(reasonText(state));
    if (stage === 'resuming' && state.phase !== 'online') parts.unshift('正在恢复上次的会话');
    setText(statusLine, parts.filter(Boolean).join(' · '));
    toggleCls(retryRow, 'show', state.phase === 'offline' || state.phase === 'reconnecting');
  };

  // 用 hidden 属性而不是新造 .hide：hud.css 已有 [hidden]{display:none!important}
  const showForm = (): void => {
    form.hidden = false;
    tabs.hidden = false;
  };

  const hideForm = (): void => {
    form.hidden = true;
    tabs.hidden = true;
  };

  setMeter(meter, STAGE_RATIO[stage]);
  renderSteps();
  renderStatus(view.net);

  return {
    show(): void {
      if (destroyed) return;
      root.hidden = false;
    },
    hide(): void {
      if (destroyed) return;
      root.hidden = true;
    },
    showAuth(): void {
      if (destroyed) return;
      worldMeasured = false;
      stage = 'auth';
      showForm();
      stepsBlock.hidden = true;
      sessionLine.hidden = true;
      submit.disabled = false;
      setText(submit, mode === 'login' ? '进入世界' : '注册并进入');
      setMeter(meter, STAGE_RATIO.auth);
      renderSteps();
      root.hidden = false;
    },
    setStage(next: GateStage): void {
      if (destroyed) return;
      stage = next;
      setMeter(meter, STAGE_RATIO[next]);
      renderSteps();
      if (next === 'auth' || next === 'resuming') {
        showForm();
        stepsBlock.hidden = next === 'auth';
      }
      if (next === 'world' || next === 'building' || next === 'ready' || next === 'world-timeout') {
        hideForm();
        stepsBlock.hidden = false;
        toggleCls(retryRow, 'show', next === 'world-timeout');
        if (next === 'world-timeout') {
          setText(statusLine, `${REASON_COPY['world_time']} · ${view.serverUrl}`);
          setStepState('building', 'fail', '没等到');
        }
      }
      if (next === 'ready') {
        // 交给 hideSplash()：闸门随启动屏一起消失，这里只做收尾状态
        setText(statusLine, '世界已就绪');
        hideForm();
      }
      renderStatus(view.net);
    },
    setNet(state: NetState): void {
      if (destroyed) return;
      renderStatus(state);
      if (state.phase === 'signedOut') {
        // 令牌被拒：把表单交回去，并说明为什么又要输密码
        submit.disabled = false;
        setText(submit, mode === 'login' ? '进入世界' : '注册并进入');
        setError(REASON_COPY['token_rejected']);
        worldMeasured = false;
        stage = 'auth';
        showForm();
        stepsBlock.hidden = true;
        setMeter(meter, STAGE_RATIO.auth);
        renderSteps();
      }
      if (state.phase === 'online' && view.session) {
        sessionLine.hidden = false;
        setText(sessionText, `${view.session.user} · 世界 ${view.session.worldId}`);
      }
    },
    setAuthError(code: AuthCode, serverMessage: string): void {
      if (destroyed) return;
      submit.disabled = false;
      setText(submit, mode === 'login' ? '进入世界' : '注册并进入');
      // 服务端的 message 只用于日志：面向玩家的句子来自上面那张表，
      // 免得服务端哪天把"用户不存在"写进 message，等于替别人枚举用户名。
      console.warn('[auth] 登录被拒：', code, serverMessage);
      setError(AUTH_COPY[code]);
      stage = 'auth';
      showForm();
      stepsBlock.hidden = true;
      renderSteps();
    },
    setWorldLoaded(bytes: number, width: number, height: number): void {
      if (destroyed) return;
      worldMeasured = true;
      setStepState('building', 'done', bytes > 0 ? kbytesLabel(bytes) : undefined);
      setStepState('connecting', 'done');
      setStepState('world', 'done');
      setStepState('ready', 'active');
      setMeter(meter, STAGE_RATIO.building);
      setText(
        statusLine,
        `世界已下载 · ${kbytesLabel(bytes)} · ${width}×${height} 格`
      );
      toggleCls(retryRow, 'show', false);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      form.removeEventListener('submit', onFormSubmit);
      userInput.removeEventListener('keydown', onUserKey);
      root.remove();
    }
  };
}

// ---------------------------------------------------------------------------
// 连接状态徽标（进游戏之后一直挂在 HUD 上的那一枚）
// ---------------------------------------------------------------------------

/**
 * 玩家在游戏里唯一能看见"我到底怎么了"的地方：
 * 在线且延迟正常时不出现（手机屏幕就那么点地方），一旦掉线/重连/高延迟就明确说清是哪一种，
 * 并提供"立即重试"（不让他等退避倒计时）。
 */
export function createNetBadge(
  view: NetView,
  handlers?: Pick<GateHandlers, 'onRetry' | 'onSignOut'>
): NetBadge {
  const host = document.getElementById('hud-root') ?? document.getElementById('app') ?? document.body;
  const el = h('div', { class: 'net-badge', role: 'status', 'aria-live': 'polite' });
  const dot = h('i', { class: 'net-badge__dot' });
  const text = h('span', { class: 'net-badge__text' });
  el.appendChild(dot);
  el.appendChild(text);
  const action = h('button', { class: 'net-badge__action', type: 'button', text: '重试' });
  action.addEventListener('click', () => {
    if (view.net.phase === 'signedOut') handlers?.onSignOut();
    else handlers?.onRetry();
  });
  el.appendChild(action);
  host.appendChild(el);

  let destroyed = false;

  const paint = (next: NetView): void => {
    if (destroyed) return;
    const state = next.net;
    const online = state.phase === 'online';
    const laggy = online && state.latencyMs >= LAGGY_LATENCY_MS;
    const visible = !online || laggy || state.phase === 'reconnecting';
    toggleCls(el, 'show', visible);
    toggleCls(el, `is-${state.phase}`, true);
    toggleCls(el, 'is-laggy', laggy);
    setText(
      text,
      online
        ? `网络较慢 · ${state.latencyMs} ms`
        : state.phase === 'reconnecting'
          ? `${reasonText(state)} · 第 ${state.attempt} 次 · ${retryCountdown(state) || '正在重试'}`
          : state.phase === 'signedOut'
            ? REASON_COPY['token_rejected']
            : `${stageLabel(state)} · ${reasonText(state)}`
    );
    setText(action, state.phase === 'signedOut' ? '重新登录' : '重试');
    action.hidden = state.phase === 'reconnecting' && state.retryInMs > 0;
  };

  paint(view);

  return {
    update: paint,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      el.remove();
    }
  };
}
