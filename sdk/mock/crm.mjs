/**
 * CRM App API 的 fake 实现（`/api/app/v1/*`）。
 *
 * 唯一来源：App 的 Playwright 冒烟（`test/harness.mjs`）与 Studio 预览共用；
 * 契约是 `clever-vpn-docs` 的 `clients.md`。纯 JS、无 import、无 Node/Playwright——
 * 既能在 Node 测试里直接调用，也能被 Studio 预览以 ESM 动态 import。
 *
 * 返回 `{ status, body }`；不负责 CORS/HTTP 包装（由调用方做）。
 */

export function createScenario(over = {}) {
  return {
    session: 'active',
    email: 'user@example.test',
    paid: true,
    redeemCode: 'WELCOME7',
    orders: [
      {
        order_code: 'ord_old',
        title: '月付',
        amount_text: '¥12.00',
        status: 'paid',
        status_text: '已生效',
        tag: '已完成',
        tag_tone: 'success',
        next_poll_after_ms: null,
        created_at: '2026-11-01T03:00:00.000Z',
        paid_at: '2026-11-01T03:01:00.000Z',
      },
    ],
    ...over,
  };
}

function subscriptionOf(sc) {
  const base = {
    status: 'active',
    reason: null,
    status_text: '订阅生效中',
    tag: '已订阅',
    tag_tone: 'success',
    kind: 'period',
    plan_id: 'p_month',
    expires_at: '2027-10-21T00:00:00.000Z',
    licence_limit: 3,
    unlimited: false,
    remaining_gb: 88.5,
    next_reset_at: '2026-12-21T00:00:00.000Z',
    code: 'ACT-KEY-MUST-NOT-RENDER',
  };
  if (sc.session === 'none') {
    return { ...base, status: 'none', status_text: '还没有订阅', tag: null, tag_tone: null, kind: null, plan_id: null, expires_at: null, licence_limit: null, remaining_gb: null, next_reset_at: null, code: null };
  }
  if (sc.session === 'provisioning') return { ...base, status: 'provisioning', status_text: '正在开通，请稍候', tag: '开通中', tag_tone: 'info' };
  if (sc.session === 'expired') {
    return { ...base, status: 'inactive', reason: 'expired', status_text: '订阅已到期，续费后可继续使用', tag: '已过期', tag_tone: 'warn' };
  }
  if (sc.session === 'exhausted') {
    return { ...base, status: 'inactive', reason: 'exhausted', status_text: '本周期流量已用完', tag: '流量用完', tag_tone: 'warn' };
  }
  if (sc.session === 'frozen') {
    return { ...base, status: 'inactive', reason: 'frozen', status_text: '账号暂时不可用，请联系客服', tag: '已暂停', tag_tone: 'muted' };
  }
  return base;
}

function plansOf(sc) {
  const logged = sc.session !== 'anon';
  return [
    {
      plan_id: 'p_month',
      name: '月付',
      kind: 'period',
      kind_label: '按时长',
      specs: ['每月 100 GB', '1 台设备'],
      price_minor: 1500,
      display_price_minor: 1200,
      compare_at_price_minor: 1500,
      currency: 'CNY',
      licence_limit: 1,
      term_days: 30,
      monthly_quota_gb: 100,
      traffic_gb: null,
      validity_days: null,
      payment_methods: [{ id: 'alipay', label: '支付宝' }, { id: 'wechat', label: '微信支付' }],
      store_product_id: { apple: 'acme.month' },
      promo_badge: '首单 8 折',
      action: logged ? 'buy' : 'login_required',
      buyable: true,
      reason: null,
      next_expires_at: null,
      cta: logged ? '立即购买' : '登录后订阅',
      price_note: logged ? '实付价格' : '登录后查看实付价',
    },
    {
      plan_id: 'p_year',
      name: '年付',
      kind: 'period',
      kind_label: '按时长',
      specs: ['每月 300 GB', '3 台设备'],
      price_minor: 9900,
      display_price_minor: 9900,
      compare_at_price_minor: null,
      currency: 'CNY',
      licence_limit: 3,
      term_days: 365,
      monthly_quota_gb: 300,
      traffic_gb: null,
      validity_days: null,
      payment_methods: [{ id: 'alipay', label: '支付宝' }],
      store_product_id: null,
      promo_badge: null,
      action: sc.session === 'active' ? 'renewal' : 'buy',
      buyable: true,
      reason: null,
      next_expires_at: '2028-10-21T00:00:00.000Z',
      cta: sc.session === 'active' ? '续订' : '立即购买',
      price_note: sc.session === 'active' ? '续订价' : '实付价格',
    },
    {
      plan_id: 'p_blocked',
      name: '两年 · 不限量',
      kind: 'period',
      kind_label: '按时长',
      specs: ['不限流量', '3 台设备'],
      price_minor: 16800,
      display_price_minor: 16800,
      compare_at_price_minor: null,
      currency: 'CNY',
      licence_limit: 3,
      term_days: 730,
      monthly_quota_gb: null,
      traffic_gb: null,
      validity_days: null,
      payment_methods: [],
      store_product_id: null,
      promo_badge: null,
      action: 'blocked',
      buyable: false,
      reason: '不支持从当前套餐降档',
      next_expires_at: null,
      cta: '不可购买',
      price_note: '不可购买',
    },
  ];
}

const ok = (body, status = 200) => ({ status, body });
const fail = (status, code, message) => ({ status, body: { error: { code, message } } });

/**
 * 一个假 CRM 回答。
 *
 * @param {{
 *   method: string,
 *   path: string,            // /api/app/v1 之后；可带 query
 *   body?: Record<string, any>,
 *   scenario?: Record<string, any>,
 *   loginCode?: string,      // 预览/测试用的固定验证码
 *   sessionToken?: string,
 * }} input
 */
export function respond(input = {}) {
  const method = String(input.method || 'GET').toUpperCase();
  const path = String(input.path || '').split('?')[0];
  const body = input.body && typeof input.body === 'object' ? input.body : {};
  const sc = input.scenario || createScenario();
  const loginCode = String(input.loginCode || '123456');
  const sessionToken = String(input.sessionToken || 'sess_test');
  const anon = sc.session === 'anon';

  if (sc.networkDown) return fail(503, 'service_unavailable', '网络连不上，请检查网络后重试');

  const route = `${method} ${path}`;
  switch (route) {
    case 'GET /meta':
      return ok({
        crm_version: '2.0.0',
        crm_id: '8f3a1c2e-1b2c-4d5e-8f90-123456789abc',
        currency: 'CNY',
        turnstile_site_key: '',
        trial_text: '注册即送 7 天',
      });

    case 'POST /auth/send-code':
      return ok({ ok: true, cooldown: 60 });

    case 'POST /auth/verify': {
      if (String(body.code || '').trim() !== loginCode) {
        return fail(400, 'invalid_code', '验证码不正确；预览模式请填入 123456');
      }
      sc.session = 'active';
      return ok({
        session_token: sessionToken,
        user: { id: 1, uuid: 'u-1', email: body.email || sc.email, name: null },
      });
    }

    case 'POST /auth/logout':
      return ok({ ok: true });

    case 'GET /me':
      if (anon) return fail(401, 'unauthorized', '请先登录后查看');
      return ok({ user: { id: 1, uuid: 'u-1', email: sc.email, name: null }, referral: null });

    case 'GET /subscription':
      if (anon) return fail(401, 'unauthorized', '请先登录后查看');
      return ok(subscriptionOf(sc));

    case 'GET /me/timeline':
      return ok({ items: [], next_cursor: null });

    case 'GET /plans':
      return ok(plansOf(sc));

    case 'POST /quote':
      if (sc.payFail) return fail(422, 'payment_unavailable', '当前支付方式暂不可用，换一种再试');
      return ok({
        action: 'buy',
        payable_minor: 1200,
        discount_minor: 300,
        discount_label: '新人券 −¥3.00',
        residual_minor: 0,
        paid_minor: null,
        promo_code: null,
      });

    case 'POST /orders':
      sc.paid = sc.payPending ? false : true;
      sc.lastOrder = { order_code: 'ord_new', plan_id: body.plan_id, method: body.payment_method };
      return ok({
        order_code: 'ord_new',
        pay_url: 'https://pay.acme.example/o/ord_new',
        amount_minor: 1200,
        currency: 'CNY',
        expires_at: '2026-11-26T23:00:00.000Z',
      }, 201);

    case 'GET /orders':
      return ok({ items: sc.orders, next_cursor: null });

    case 'GET /me/gifts':
      return ok({
        items: [
          {
            type: 'promotion',
            promotion_id: 1,
            title: '国庆福利',
            badge: '限时',
            rewards_text: '+7 天',
            state: 'available',
            status_text: '可领取',
            remaining: null,
            ends_at: null,
            claimable: true,
            claim_action: '/me/gifts/1/claim',
          },
          {
            type: 'referral_reward',
            reward_id: 88,
            title: '邀请奖励',
            badge: null,
            rewards_text: '+10 GB',
            state: 'available',
            status_text: '可领取',
            remaining: null,
            ends_at: null,
            claimable: true,
            claim_action: '/me/rewards/88/claim',
          },
        ],
        available_count: 2,
        empty_text: '暂时没有可领取的礼包。',
      });

    case 'POST /redeem': {
      const code = String(body.code || '').trim().toUpperCase();
      if (code === String(sc.redeemCode || '').toUpperCase()) {
        return ok({
          ok: true,
          state: 'granted',
          title: '兑换成功',
          result_text: '已兑换 国庆福利',
          applied: { days: 7, gb: 20 },
          expires_at: '2027-10-28T00:00:00.000Z',
          remaining_gb: null,
        });
      }
      return ok({
        ok: false,
        state: 'invalid_code',
        title: '兑换码无效',
        result_text: '这个兑换码不存在，检查一下再试',
        applied: { days: 0, gb: 0 },
        expires_at: null,
        remaining_gb: null,
      });
    }

    default:
      break;
  }

  if (method === 'POST' && /^\/me\/(gifts|rewards)\/\d+\/claim$/.test(path)) {
    return ok({
      ok: true,
      state: 'granted',
      title: '国庆福利',
      result_text: '已领取 7 天会员',
      applied: { days: 7, gb: 0 },
      expires_at: '2027-10-28T00:00:00.000Z',
      remaining_gb: null,
    });
  }

  if (method === 'GET' && path.startsWith('/orders/')) {
    const code = decodeURIComponent(path.slice('/orders/'.length));
    const paid = code === 'ord_new' ? sc.paid : true;
    return ok({
      order_code: code,
      status: paid ? 'paid' : 'pending',
      amount_minor: 1200,
      discount_minor: 300,
      currency: 'CNY',
      pay_url: paid ? null : 'https://pay.acme.example/o/' + code,
      expires_at: '2026-11-26T23:00:00.000Z',
      paid_at: paid ? '2026-11-26T22:00:00.000Z' : null,
      created_at: '2026-11-26T21:00:00.000Z',
    });
  }

  return fail(404, 'not_found', '内容不存在');
}
