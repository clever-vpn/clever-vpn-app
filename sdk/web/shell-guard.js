/* 壳缺失守卫（bridge@6）。
 *
 * 正式 App 的运行前提是原生壳在页面脚本之前注入 window.bridge。
 * app-studio 的开发态由 shells/mock/bridge.js 提供壳；浏览器直开不是产品运行态。
 *
 * 因此这里**不模拟连接、不伪造线路、不恢复已连接状态**。没有壳时只做两件事：
 *   1. 给页面一个同形但全部 fail-closed 的 window.bridge，避免脚本崩溃；
 *   2. 盖一层不可关闭的错误提示，明确告诉用户重新安装/联系客服。
 *
 * 契约：docs/BRIDGE.md。正式壳存在时，本文件第一行就 return。
 */
(function () {
  'use strict';

  if (window.bridge) return;

  window.__SHELL_MISSING__ = true;
  var MESSAGE = '当前版本缺少系统组件，无法连接。请重新安装 App 或联系客服。';

  function fail() {
    return Promise.reject({ code: 'INTERNAL', message: MESSAGE, status: 0 });
  }

  var split = {
    region: { enable: true, code: 'CN' },
    ip: { enable: false, ip_cidr: [] },
    domain: { enable: false, domain: [], domain_suffix: [], domain_regex: [] }
  };

  window.bridge = {
    capabilities: function () {
      return Promise.resolve({ bridge: '6', platform: 'unknown', store: null, shell: false });
    },
    appInfo: function () { return Promise.resolve({ version: '', build: '' }); },
    activation: function () { return Promise.resolve({ activated: false, key: null }); },
    activate: fail,
    deactivate: fail,
    lines: function () { return Promise.resolve({ lines: [] }); },
    setLine: fail,
    testLine: fail,
    connect: fail,
    disconnect: function () { return Promise.resolve(); },
    state: function () {
      return Promise.resolve({
        status: 'error',
        error: { code: 'INTERNAL', message: MESSAGE },
        since: null,
        line: null,
        bytesIn: 0,
        bytesOut: 0
      });
    },
    settings: function () {
      return Promise.resolve({ protocol: 'auto', split: split, systemProxy: false });
    },
    setProtocol: fail,
    setSplit: fail,
    open: function (url) {
      try {
        if (/^https:\/\//i.test(String(url || ''))) window.open(url, '_blank', 'noopener');
      } catch (e) { /* 忽略 */ }
      return Promise.resolve();
    },
    storeProducts: function () { return Promise.resolve({ products: [] }); },
    storePurchase: fail,
    storeFinish: function () { return Promise.resolve(); },
    storePending: function () { return Promise.resolve({ purchases: [] }); },
    on: function () { /* 没有壳，不会有状态/log 事件 */ }
  };

  function show() {
    if (document.getElementById('shell-guard')) return;
    var el = document.createElement('div');
    el.id = 'shell-guard';
    el.setAttribute('role', 'alert');
    el.setAttribute('aria-live', 'assertive');
    el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;' +
      'justify-content:center;padding:24px;background:#fff;color:#111;' +
      'font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center';
    el.innerHTML = '<div style="max-width:28em"><b style="font-size:18px">无法启动 App</b>' +
      '<p style="margin:8px 0 0;color:#555">' + MESSAGE + '</p></div>';
    document.body.appendChild(el);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
  else show();
})();
