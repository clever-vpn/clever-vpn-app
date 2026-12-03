/**
 * AppData@1：页面展示数据的标准接口。
 *
 * 页面只依赖本文件；api.js/data.js/shell-guard.js 是平台实现。
 * 缓存没有 TTL 淘汰；stale 是提示；subscription 的 expires_at 只在读取时触发校验。
 */

import type {
  AppError,
  GiftsPage,
  Me,
  Meta,
  OrdersPage,
  Plan,
  SubscriptionDisplay,
  SubscriptionRaw,
} from './app-api';

export type ResourceName = 'meta' | 'me' | 'subscription' | 'plans' | 'orders' | 'gifts';
export type ResourceScope = 'instance' | 'anonymous' | 'session';
export type StaleReason = 'age' | 'dirty' | 'business_expired';

export interface ResourceMeta {
  /** 上次成功写入/同步的 epoch ms；只表示数据是什么时候来的。 */
  updatedAt: number;
  ageMs: number;
  /** 仅用于 UI 提示；age 不会自动请求。 */
  stale: boolean;
  staleReason: StaleReason | null;
  dirty: boolean;
  scope: ResourceScope;
  fromCache: boolean;
  changed: boolean;
}

export interface Snapshot<T> {
  data: T;
  meta: ResourceMeta;
}

export interface ResourceResult<T> extends Snapshot<T> {
  /** 有快照但网络失败：data 仍是旧值，error 表示 offline。 */
  error?: AppError;
}

export interface DataResource<T> {
  /** 同步读当前快照；没有就 null。用于首屏先画。 */
  peek(): Snapshot<T> | null;

  /**
   * 缓存优先：
   * - 有快照、未 dirty、非 refresh → 不联网；
   * - 缺失 / dirty / refresh → 请求；
   * - 失败但有快照 → 返回旧 data + error；
   * - 失败且无快照 → reject AppError。
   */
  get(options?: { refresh?: boolean }): Promise<ResourceResult<T>>;

  /**
   * 只写本地快照：不发请求、不做业务校验；写入前去掉 code/token。
   * 供原始 Api 调用后回填；不是保存用户输入，也不是写 CRM。
   */
  save(data: T): Snapshot<T> | null;

  /** 标 dirty，保留旧数据；下次 get 才请求。 */
  invalidate(): void;
}

export interface SubscriptionResource extends DataResource<SubscriptionDisplay> {
  /** 接受原始 /subscription（含 code）；快照里不保留 code。 */
  save(data: SubscriptionRaw): Snapshot<SubscriptionDisplay> | null;
}

export interface AppData {
  meta: DataResource<Meta>;
  me: DataResource<Me>;
  subscription: SubscriptionResource;
  plans: DataResource<Plan[]>;
  orders: DataResource<OrdersPage>;
  gifts: DataResource<GiftsPage>;

  /** 登录/登出/token 变化：清空所有 CRM 展示缓存。 */
  sessionChanged(): void;
  /** 支付成功：subscription/plans/orders/gifts 标 dirty。 */
  paymentSucceeded(): void;
  /** 领取/兑换成功：gifts/subscription 标 dirty。 */
  claimSucceeded(): void;
  /** 创建订单：orders 标 dirty。 */
  orderCreated(): void;
}

