import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScenario, respond } from '../sdk/mock/crm.mjs';

/**
 * CRM App API 的唯一 fake 实现：App 冒烟与 Studio 预览共用。
 * 这里钉住"登录错码/场景/形状"，避免两边对同一个契约各自解释。
 */

const call = (method, path, opts = {}) =>
  respond({ method, path, body: opts.body, scenario: opts.scenario || createScenario(), ...opts });

test('登录：错码 400 invalid_code，正确码回 session', () => {
  const wrong = call('POST', '/auth/verify', { body: { email: 'a@b.c', code: '000000' } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, 'invalid_code');

  const sc = createScenario();
  const right = call('POST', '/auth/verify', { body: { email: 'a@b.c', code: '123456' }, scenario: sc });
  assert.equal(right.status, 200);
  assert.equal(right.body.session_token, 'sess_test');
  assert.equal(sc.session, 'active');
});

test('未登录：/me 与 /subscription 401；/meta、/plans 不拦', () => {
  const sc = createScenario({ session: 'anon' });
  assert.equal(call('GET', '/me', { scenario: sc }).status, 401);
  assert.equal(call('GET', '/subscription', { scenario: sc }).status, 401);
  assert.equal(call('GET', '/meta', { scenario: sc }).status, 200);
  const plans = call('GET', '/plans', { scenario: sc });
  assert.equal(plans.status, 200);
  assert.equal(plans.body[0].action, 'login_required');
});

test('订阅场景：expired / frozen / none 形状', () => {
  assert.equal(call('GET', '/subscription', { scenario: createScenario({ session: 'expired' }) }).body.status, 'inactive');
  assert.equal(call('GET', '/subscription', { scenario: createScenario({ session: 'expired' }) }).body.reason, 'expired');
  assert.equal(call('GET', '/subscription', { scenario: createScenario({ session: 'frozen' }) }).body.reason, 'frozen');
  assert.equal(call('GET', '/subscription', { scenario: createScenario({ session: 'none' }) }).body.status, 'none');
});

test('支付失败 / 断网 / 未知路径', () => {
  assert.equal(call('POST', '/quote', { scenario: createScenario({ payFail: true }) }).status, 422);
  assert.equal(call('GET', '/subscription', { scenario: createScenario({ networkDown: true }) }).status, 503);
  assert.equal(call('GET', '/nope').status, 404);
});

test('订单 / 礼包 / 兑换 / 领取', () => {
  const sc = createScenario();
  const order = call('POST', '/orders', { body: { plan_id: 'p_month', payment_method: 'alipay' }, scenario: sc });
  assert.equal(order.status, 201);
  assert.equal(sc.paid, true);
  assert.equal(call('GET', '/orders/ord_new', { scenario: sc }).body.status, 'paid');

  assert.equal(call('GET', '/me/gifts').body.available_count, 2);
  assert.equal(call('POST', '/me/gifts/1/claim').body.state, 'granted');
  assert.equal(call('POST', '/redeem', { body: { code: 'WELCOME7' } }).body.state, 'granted');
  assert.equal(call('POST', '/redeem', { body: { code: 'NOPE' } }).body.state, 'invalid_code');
});
