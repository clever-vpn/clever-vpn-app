/** 由 clever-vpn-app/renderer/index.mjs 对应的手写声明；同步到 studio 一起校验。 */
export const RENDERER_VERSION: string;

export interface BrandPayload {
  name: string;
  short_name: string;
  tagline: string;
  color: string;
  logo: string;
  crm: { base: string; id: string };
  links: Record<string, string>;
}

export interface RenderOptions {
  logoUrl?: string;
  crmBase?: string;
  crm?: { base?: string; id?: string };
  header?: string;
}

export function logoUrlOf(value: unknown): string;
export function brandPayload(input: Record<string, unknown> | string, options?: RenderOptions): BrandPayload;
export function brandJs(input: Record<string, unknown> | string, options?: RenderOptions): string;

export interface SettingsPayload {
  theme: {
    preset: 'system' | 'light' | 'dark';
    colors: { accent: string; background: string; surface: string; text: string };
  };
}

export function settingsPayload(input: Record<string, unknown> | string): SettingsPayload;
export function appJs(input: Record<string, unknown> | string, options?: RenderOptions): string;
