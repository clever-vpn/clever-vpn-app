/**
 * bridge@3 的 window.bridge 类型声明。
 *
 * 实现：原生壳（真机）或 shells/mock/bridge.js（Studio/CI）。
 * sdk/web/bridge.js 只是无壳 fallback，构建注入 dist/web；可缺少 crmRequest。
 * 契约：clever-vpn-app/docs/BRIDGE.md（14 个方法）。
 */

export type ConnStatus = 'disconnected' | 'connecting' | 'connected' | 'disconnecting';

export interface Line {
  id: number;
  label: string;
  icon?: string;
  iconKind?: 'emoji' | 'mono' | 'image' | string;
  [key: string]: unknown;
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

export interface Bridge {
  capabilities(): Promise<{ bridge: '3'; platform: string; store?: string | null; [key: string]: unknown }>;
  activate(key: string): Promise<void>;
  deactivate(): Promise<void>;
  lines(options?: { refresh?: boolean }): Promise<{ lines: Line[]; [key: string]: unknown }>;
  setLine(id: number): Promise<void>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  state(): Promise<BridgeState>;
  settings(): Promise<BridgeSettings>;
  setProtocol(protocol: string): Promise<void>;
  setSplit(split: unknown): Promise<void>;
  open?(url: string): Promise<void>;
  /** 仅真壳/mock 有；无壳 fallback 没有，Api 会回退 fetch。 */
  crmRequest?(request: CrmRequest): Promise<CrmResponse>;
  on(event: 'state', callback: (state: BridgeState) => void): void;
}

