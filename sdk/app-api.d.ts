/**
 * App 的原始 CRM 客户端（window.Api）类型声明的唯一来源。
 *
 * 这里只声明“真值/命令”接口。展示缓存不在此文件；页面展示统一走 AppData。
 * 实现：sdk/web/api.js（构建注入 dist/web）。契约：clever-vpn-docs clients。
 */

export interface AppError {
  code: string;
  message: string;
  status: number;
}

export interface Meta {
  crm_version: string;
  crm_id: string;
  currency: string;
  turnstile_site_key?: string;
  trial_text?: string;
}

export interface User {
  id: string;
  email?: string;
  display_name?: string;
  created_at?: string;
}

export interface Me {
  user: User;
  referral?: { code: string; invited: number; rewarded: number } | null;
}

export type SubscriptionStatus =
  | 'none'
  | 'provisioning'
  | 'active'
  | 'expired'
  | 'frozen'
  | 'refunded'
  | string;

export interface SubscriptionRaw {
  status: SubscriptionStatus;
  status_text: string;
  tag?: string;
  tag_tone?: string;
  kind?: string;
  plan_id?: string;
  expires_at?: string | null;
  licence_limit?: number;
  unlimited?: boolean;
  remaining_gb?: number | null;
  next_reset_at?: string | null;
  /** 激活码：只允许出现在 raw 响应；页面展示/缓存必须去掉。 */
  code?: string;
}

export type SubscriptionDisplay = Omit<SubscriptionRaw, 'code'>;

export interface Plan {
  plan_id: string;
  name: string;
  kind: 'period' | 'traffic' | 'subscription' | string;
  kind_label?: string;
  specs?: string[];
  price_minor: number;
  display_price_minor?: number;
  compare_at_price_minor?: number | null;
  currency: string;
  licence_limit?: number;
  term_days?: number | null;
  monthly_quota_gb?: number | null;
  traffic_gb?: number | null;
  validity_days?: number | null;
  payment_methods?: { id: string; label: string }[];
  buyable?: boolean;
  reason?: string | null;
  cta?: string | null;
  action?: string | null;
  [key: string]: unknown;
}

export interface Quote {
  action: string;
  payable_minor: number;
  discount_minor?: number;
  residual_minor?: number;
  paid_minor?: number;
}

export interface Order {
  code?: string;
  status: string;
  status_text?: string;
  plan_id?: string;
  amount_minor?: number;
  currency?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface OrdersPage {
  items: Order[];
  next_cursor: string | null;
}

export interface Gift {
  id: number | string;
  title?: string;
  claimable?: boolean;
  claim_action?: string;
  [key: string]: unknown;
}

export interface GiftsPage {
  items: Gift[];
  available_count: number;
  empty_text?: string;
}

export interface AppApi {
  available(): boolean;
  hasToken(): boolean;
  setToken(token: string | null): void;
  clearToken(): void;
  base(): string;

  meta(): Promise<Meta>;

  sendCode(email: string, turnstileToken?: string): Promise<{ ok?: boolean; cooldown?: number }>;
  verify(payload: {
    email: string;
    code: string;
    referral_code?: string;
    turnstile_token?: string;
  }): Promise<{ session_token: string; user?: User }>;
  logout(): Promise<unknown>;

  me(): Promise<Me>;
  subscription(): Promise<SubscriptionRaw>;

  plans(): Promise<Plan[]>;
  quote(planId: string, promoCode?: string): Promise<Quote>;
  orders(limit?: number, cursor?: string): Promise<OrdersPage>;
  createOrder(payload: Record<string, unknown>): Promise<Order>;
  iapOrder(payload: { platform: 'apple' | 'google'; product_id: string; receipt: string }): Promise<{ order_code: string; status: string }>;
  order(code: string): Promise<Order>;

  gifts(promotionId?: number | string): Promise<GiftsPage>;
  claim(action: string): Promise<unknown>;
  redeem(code: string): Promise<unknown>;
}

