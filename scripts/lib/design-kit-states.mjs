/** design-kit 状态模型校验与运行时推导。 */

export const DESIGN_SCHEMA = 'clever-vpn-app/design-mock@3';
export const DESIGN_BRIDGE = 6;
export const MOCK_ACTIVATION_CODE = 'ACT-KEY-MUST-NOT-RENDER';

const SESSIONS = new Set(['signed-out', 'signed-in', 'invalid']);
const SUBSCRIPTIONS = new Set(['unknown', 'none', 'provisioning', 'active', 'inactive']);
const REASONS = new Set(['expired', 'exhausted', 'frozen']);
const ACTIVATIONS = new Set(['unactivated', 'activated']);
const CONNECTIONS = new Set(['disconnected', 'connecting', 'connected', 'error']);
const ERROR_CODES = new Set(['EXPIRED', 'FROZEN', 'DEVICE_LIMIT', 'NETWORK', 'INTERNAL']);

export function overlaysOf(profile) {
  const o = profile.axes.overlays || {};
  return { crm: o.crm || 'ok', lines: o.lines || 'available' };
}

export function entitlementOf(axes) {
  if (axes.session === 'signed-out' || axes.session === 'invalid') return 'none';
  if (axes.subscription === 'active') return 'active';
  if (axes.subscription === 'unknown') return 'unknown';
  return 'none';
}

export function validateProfile(name, profile) {
  if (!profile || typeof profile !== 'object' || !profile.axes) throw new Error(`profile ${name} 缺少 axes`);
  const a = profile.axes;
  if (!SESSIONS.has(a.session)) throw new Error(`profile ${name}: session 非法`);
  if (!SUBSCRIPTIONS.has(a.subscription)) throw new Error(`profile ${name}: subscription 非法`);
  if (a.subscription === 'inactive') {
    if (!REASONS.has(a.subscriptionReason)) throw new Error(`profile ${name}: inactive 缺少 reason`);
  } else if (a.subscriptionReason != null) {
    throw new Error(`profile ${name}: 非 inactive 不得带 subscriptionReason`);
  }
  if (a.acceleratedExhausted != null && typeof a.acceleratedExhausted !== 'boolean') throw new Error(`profile ${name}: acceleratedExhausted 必须 boolean`);
  if (a.acceleratedExhausted === true && a.subscription !== 'active') throw new Error(`profile ${name}: acceleratedExhausted 只适用于 active 订阅`);
  if (!ACTIVATIONS.has(a.activation)) throw new Error(`profile ${name}: activation 非法`);
  if (!CONNECTIONS.has(a.connection)) throw new Error(`profile ${name}: connection 非法`);
  if (a.connection === 'error' && !ERROR_CODES.has(a.errorCode)) throw new Error(`profile ${name}: error 必须带 errorCode`);
  if (a.connection !== 'error' && a.errorCode != null) throw new Error(`profile ${name}: 非 error 不得带 errorCode`);
  const o = overlaysOf(profile);
  if (!['ok', 'unreachable'].includes(o.crm)) throw new Error(`profile ${name}: overlays.crm 非法`);
  if (!['available', 'empty'].includes(o.lines)) throw new Error(`profile ${name}: overlays.lines 非法`);
  if ((a.session === 'signed-out' || a.session === 'invalid') && a.activation !== 'unactivated') {
    throw new Error(`profile ${name}: 会话丢失时激活必须撤销`);
  }
  const auto = a.connection !== 'disconnected';
  if (profile.preview?.autoConnect != null && profile.preview.autoConnect !== auto) {
    throw new Error(`profile ${name}: preview.autoConnect 与 connection 不一致`);
  }
  return { autoConnect: auto, overlays: o, entitlement: entitlementOf(a) };
}

function crmSessionOf(a, o) {
  if (a.session === 'signed-out' || a.session === 'invalid') return 'anon';
  if (a.subscription === 'unknown') return 'active';
  if (a.subscription === 'inactive') return a.subscriptionReason;
  if (a.subscription === 'active' && a.acceleratedExhausted) return 'exhausted';
  return a.subscription;
}

function shellConfigOf(a, o) {
  const active = a.activation === 'activated';
  const inactiveSub = a.subscription === 'none' || a.subscription === 'provisioning' || a.subscription === 'inactive';
  let connect = 'ok';
  if (a.connection === 'error' || (inactiveSub && active)) connect = 'fail';
  if (a.connection === 'connecting') connect = 'slow';
  let errorCode = a.errorCode || 'NETWORK';
  if (!a.errorCode) {
    if (a.subscriptionReason === 'expired' || a.subscriptionReason === 'exhausted') errorCode = 'EXPIRED';
    if (a.subscriptionReason === 'frozen') errorCode = 'FROZEN';
  }
  return {
    activated: active,
    activationKey: active ? MOCK_ACTIVATION_CODE : null,
    connect,
    errorCode,
    initialError: a.connection === 'error',
    lines: o.lines === 'empty' ? 'empty' : 'normal',
  };
}

export function deriveProfile(name, profile) {
  const v = validateProfile(name, profile);
  const a = profile.axes;
  return {
    name,
    description: profile.description || '',
    axes: a,
    entitlement: v.entitlement,
    overlays: v.overlays,
    transient: !!profile.transient,
    preview: profile.preview || {},
    auth: a.session !== 'signed-out',
    crm: crmSessionOf(a, v.overlays),
    crmNetworkDown: v.overlays.crm === 'unreachable',
    shellConfig: shellConfigOf(a, v.overlays),
    autoConnect: v.autoConnect,
    cache: !!profile.preview?.cache,
  };
}

export function validateDesignDoc(doc) {
  if (!doc || doc.schema !== DESIGN_SCHEMA) throw new Error('states.json schema 应为 design-mock@3');
  if (doc.bridge !== DESIGN_BRIDGE) throw new Error('states.json bridge 应为 6');
  if (!doc.profiles || typeof doc.profiles !== 'object') throw new Error('states.json 缺少 profiles');
  if (doc.profilesAreExamples !== true) throw new Error('states.json 必须声明 profilesAreExamples=true');
  if (!Array.isArray(doc.requiredUiStates) || doc.requiredUiStates.length === 0) throw new Error('states.json 缺少 requiredUiStates');
  if (!doc.paymentChannels || typeof doc.paymentChannels !== 'object' || doc.paymentChannels.source !== 'bridge.capabilities().store') {
    throw new Error('states.json 缺少 paymentChannels（source=bridge.capabilities().store）');
  }
  if (!Array.isArray(doc.paymentChannels.modes) || !doc.paymentChannels.modes.includes('web') || !doc.paymentChannels.modes.includes('apple') || !doc.paymentChannels.modes.includes('google')) {
    throw new Error('paymentChannels.modes 必须包含 web/apple/google');
  }
  for (const item of doc.requiredUiStates) {
    if (!item || typeof item.id !== 'string' || typeof item.label !== 'string' || typeof item.note !== 'string') {
      throw new Error('requiredUiStates 每项需要 id/label/note');
    }
  }
  for (const [name, profile] of Object.entries(doc.profiles)) {
    validateProfile(name, profile);
    if (typeof profile.design !== 'string' || !profile.design.trim()) throw new Error(`profile ${name} 缺少 design 说明`);
  }
  return doc;
}

export function runtimeProfiles(doc) {
  validateDesignDoc(doc);
  return Object.fromEntries(Object.entries(doc.profiles).map(([name, p]) => [name, deriveProfile(name, p)]));
}
