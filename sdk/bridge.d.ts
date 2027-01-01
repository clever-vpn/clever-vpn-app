/**
 * bridge@6 的 window.bridge 类型声明。
 *
 * 实现：原生壳（真机）或 shells/mock/bridge.js（Studio 模拟运行）。
 * 没有壳时由 sdk/web/shell-guard.js fail-closed，不模拟连接。
 * 契约：clever-vpn-app/docs/BRIDGE.md（22 个方法）。
 */

export type ConnStatus = 'disconnected' | 'connecting' | 'connected' | 'disconnecting';

export interface Line {
  id: number;
  label: string;
  icon?: string;
  iconKind?: 'emoji' | 'mono' | 'image' | string;
  [key: string]: unknown;
}

export interface LineTestResult {
  line: number;
  status: 'ok' | 'unavailable' | 'timeout' | 'cancelled';
  latencyMs?: number | null;
  jitterMs?: number | null;
  downloadMbps?: number | null;
  testedAt: number;
}

export interface BridgeState {
  status: ConnStatus;
  since?: number | null;
  line?: Line | null;
  [key: string]: unknown;
}

export interface BridgeSettings {
  protocol?: string;
  split?: unknown;
  systemProxy?: boolean;
  [key: string]: unknown;
}

export interface CrmRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface CrmResponse {
  status: number;
  body: string;
}

export interface KitLogLine {
  time: number; // 壳收到该行的本地时间（毫秒）
  level: 'error' | 'warn' | 'info' | 'debug';
  message: string;
}

export interface AppInfo {
  version: string;
  build: string;
}

export interface StoreProduct {
  id: string;
  title: string;
  displayPrice: string;
  currency: string;
}

export interface StorePurchase {
  platform: 'apple' | 'google';
  productId: string;
  receipt: string;
  transactionId: string;
}

export type StorePurchaseResult =
  | { status: 'purchased'; platform: 'apple' | 'google'; productId: string; receipt: string; transactionId: string }
  | { status: 'cancelled' };

export interface Bridge {
  capabilities(): Promise<{ bridge: '6'; platform: string; store?: 'apple' | 'google' | null; [key: string]: unknown }>;
  appInfo(): Promise<AppInfo>;
  /** 当前激活快照；key 只用于与 /subscription 的 code 比较，不得展示/记录/落盘。 */
  activation(): Promise<{ activated: boolean; key: string | null }>;
  activate(key: string): Promise<void>;
  deactivate(): Promise<void>;
  lines(options?: { refresh?: boolean }): Promise<{ lines: Line[]; [key: string]: unknown }>;
  setLine(id: number): Promise<void>;
  testLine(lineId: number): Promise<LineTestResult>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  state(): Promise<BridgeState>;
  settings(): Promise<BridgeSettings>;
  setProtocol(protocol: string): Promise<void>;
  setSplit(split: unknown): Promise<void>;
  open?(url: string): Promise<void>;
  /** 仅真壳/mock 有；无壳 fallback 没有，Api 会回退 fetch。 */
  crmRequest?(request: CrmRequest): Promise<CrmResponse>;
  /** 最近的 kit 日志快照；旧壳没有此方法，页面应降级为只显示本地诊断。 */
  logs?(options?: { limit?: number }): Promise<{ logs: KitLogLine[] }>;
  storeProducts(input: { productIds: string[] }): Promise<{ products: StoreProduct[] }>;
  storePurchase(input: { productId: string; accountToken: string }): Promise<StorePurchaseResult>;
  storeFinish(input: { transactionId: string }): Promise<void>;
  storePending(): Promise<{ purchases: StorePurchase[] }>;
  on(event: 'state', callback: (state: BridgeState) => void): void;
  on(event: 'log', callback: (line: KitLogLine) => void): void;
}

