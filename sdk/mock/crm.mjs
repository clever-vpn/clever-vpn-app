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
        order_code: 'ord_pending_20261209',
        title: '月付',
        amount_text: '¥12.00',
        status: 'pending',
        status_text: '等待支付',
        tag: '待支付',
        tag_tone: 'warn',
        next_poll_after_ms: 3000,
        created_at: '2026-12-09T02:30:00.000Z',
        paid_at: null,
      },
      {
        order_code: 'ord_paid_20261101',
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
      {
        order_code: 'ord_paid_20260901',
        title: '年付',
        amount_text: '¥99.00',
        status: 'paid',
        status_text: '已生效',
        tag: '已完成',
        tag_tone: 'success',
        next_poll_after_ms: null,
        created_at: '2026-09-01T04:00:00.000Z',
        paid_at: '2026-09-01T04:02:00.000Z',
      },
      {
        order_code: 'ord_closed_20260801',
        title: '月付',
        amount_text: '¥12.00',
        status: 'closed',
        status_text: '订单已关闭',
        tag: '已关闭',
        tag_tone: 'muted',
        next_poll_after_ms: null,
        created_at: '2026-08-01T05:00:00.000Z',
        paid_at: null,
      },
      {
        order_code: 'ord_refunded_20260701',
        title: '季付',
        amount_text: '¥30.00',
        status: 'refunded',
        status_text: '已退款',
        tag: '已退款',
        tag_tone: 'muted',
        next_poll_after_ms: null,
        created_at: '2026-07-01T06:00:00.000Z',
        paid_at: '2026-07-01T06:03:00.000Z',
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
    accelerated_exhausted: false,
    next_reset_at: '2026-12-21T00:00:00.000Z',
    code: 'ACT-KEY-MUST-NOT-RENDER',
  };
  if (sc.session === 'none') {
    return { ...base, status: 'none', status_text: '还没有订阅', tag: null, tag_tone: null, kind: null, plan_id: null, expires_at: null, licence_limit: null, remaining_gb: null, next_reset_at: null, code: null };
  }
  if (sc.session === 'provisioning') return { ...base, status: 'provisioning', status_text: '正在开通，请稍候', tag: '开通中', tag_tone: 'info', code: null };
  if (sc.session === 'expired') {
    return { ...base, status: 'inactive', reason: 'expired', status_text: '订阅已到期，续费后可继续使用', tag: '已过期', tag_tone: 'warn' };
  }
  if (sc.session === 'exhausted') {
    return { ...base, status: 'active', status_text: '加速流量已用完，普通线路仍可用', remaining_gb: 0, accelerated_exhausted: true };
  }
  if (sc.session === 'frozen') {
    return { ...base, status: 'inactive', reason: 'frozen', status_text: '账号暂时不可用，请联系客服', tag: '已暂停', tag_tone: 'muted' };
  }
  return base;
}

function plansOf(sc) {
  const anon = sc.session === 'anon';
  const hasSub = !anon && sc.session !== 'none';
  const currentPlanId = 'p_month';

  // 已有订阅：当前套餐只能续订，更高套餐只能升级，更低套餐/不可用只能 blocked。
  function actionOf(planId) {
    if (anon) return 'login_required';
    if (!hasSub) return 'buy';
    if (planId === currentPlanId) return 'renewal';
    if (planId === 'p_year') return 'upgrade';
    return 'blocked';
  }

  function ctaOf(action) {
    if (action === 'renewal') return '续订';
    if (action === 'upgrade') return '升级到年付';
    if (action === 'blocked') return '不可购买';
    if (action === 'login_required') return '登录后订阅';
    return '立即购买';
  }

  function noteOf(action) {
    if (action === 'renewal') return '续订价';
    if (action === 'upgrade') return '升级价';
    if (action === 'blocked') return '不可购买';
    if (action === 'login_required') return '登录后查看实付价';
    return '实付价格';
  }

  const plans = [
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
      store_product_id: { apple: 'acme.month', google: 'acme_month' },
      promo_badge: hasSub ? '续订 8 折' : '首单 8 折',
      action: actionOf('p_month'),
      buyable: true,
      reason: null,
      next_expires_at: null,
      cta: ctaOf(actionOf('p_month')),
      price_note: noteOf(actionOf('p_month')),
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
      store_product_id: { apple: 'acme.year', google: 'acme_year' },
      promo_badge: null,
      action: actionOf('p_year'),
      buyable: true,
      reason: null,
      next_expires_at: '2028-10-21T00:00:00.000Z',
      cta: ctaOf(actionOf('p_year')),
      price_note: noteOf(actionOf('p_year')),
    },
    {
      plan_id: 'p_blocked',
      name: '月付 · 基础',
      kind: 'period',
      kind_label: '按时长',
      specs: ['每月 50 GB', '1 台设备'],
      price_minor: 900,
      display_price_minor: 900,
      compare_at_price_minor: null,
      currency: 'CNY',
      licence_limit: 1,
      term_days: 30,
      monthly_quota_gb: 50,
      traffic_gb: null,
      validity_days: null,
      payment_methods: [{ id: 'alipay', label: '支付宝' }],
      store_product_id: null,
      promo_badge: null,
      action: actionOf('p_blocked'),
      buyable: actionOf('p_blocked') !== 'blocked',
      reason: actionOf('p_blocked') === 'blocked' ? '已有订阅只能续订或升级；降档请等当前订阅到期' : null,
      next_expires_at: null,
      cta: ctaOf(actionOf('p_blocked')),
      price_note: noteOf(actionOf('p_blocked')),
    },
  ];
  return plans;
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
        user: { id: 1, uuid: '11111111-1111-4111-8111-111111111111', email: body.email || sc.email, name: null },
      });
    }

    case 'POST /auth/logout':
      return ok({ ok: true });

    case 'GET /me':
      if (anon) return fail(401, 'unauthorized', '请先登录后查看');
      return ok({ user: { id: 1, uuid: '11111111-1111-4111-8111-111111111111', email: sc.email, name: null }, referral: null });

    case 'GET /subscription':
      if (anon) return fail(401, 'unauthorized', '请先登录后查看');
      return ok(subscriptionOf(sc));

    case 'GET /me/timeline':
      return ok({ items: [], next_cursor: null });

    case 'GET /plans':
      return ok(plansOf(sc));

    case 'POST /quote': {
      if (sc.payFail) return fail(422, 'payment_unavailable', '当前支付方式暂不可用，换一种再试');
      const plan = plansOf(sc).find((p) => p.plan_id === body.plan_id);
      if (!plan) return fail(404, 'not_found', '套餐不存在');
      if (plan.action === 'blocked') return ok({ action: 'blocked', reason: plan.reason });
      return ok({
        action: plan.action,
        payable_minor: plan.display_price_minor != null ? plan.display_price_minor : plan.price_minor,
        discount_minor: 300,
        discount_label: plan.action === 'renewal' ? '续订优惠 −¥3.00' : '新人券 −¥3.00',
        residual_minor: 0,
        paid_minor: null,
        promo_code: null,
      });
    }

    case 'POST /orders/iap': {
      if (sc.payFail) return fail(422, 'payment_unavailable', '当前商店支付暂不可用，稍后再试');
      if (!body.platform || !body.product_id || !body.receipt) {
        return fail(400, 'invalid_request', '缺少商店凭据');
      }
      sc.paid = sc.payPending ? false : true;
      sc.lastOrder = { order_code: 'iap_new', plan_id: body.product_id, method: body.platform };
      return ok({ order_code: 'iap_new', status: sc.paid ? 'paid' : 'pending' });
    }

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
    const paid = code === 'ord_new' || code === 'iap_new' ? sc.paid : true;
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
