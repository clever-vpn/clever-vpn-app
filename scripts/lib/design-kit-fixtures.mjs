/**
 * Design-kit v3 的共享样例目录。
 *
 * 数据来自 fixture-probe 的真实 mock runtime；这里只维护样例的语义标注和选择
 * 哪个 profile 取数据。设计 AI 不读 mock-data，也不看被省略的缓存时间字段。
 */

export const FIXTURE_SCHEMA = 'clever-vpn-app/design-fixtures@1';

export const CATALOG = {
  'meta.default': {
    from: { profile: 'active', resource: 'meta' },
    label: '实例元数据',
    description: 'crm_version / crm_id / currency / turnstile_site_key / trial_text；用于实例配置和注册提示，不表示订阅权益。',
    when: '需要读取货币、实例版本或注册提示时',
  },
  'me.default': {
    from: { profile: 'active', resource: 'me' },
    label: '登录用户',
    description: '用户 id / uuid / email / name 与 referral。email 可以是 null，不能据此判断为未登录。',
    when: '登录后的账户页、个人资料页',
  },
  'subscription.active': {
    from: { profile: 'active', resource: 'subscription' },
    label: '订阅生效中',
    description: 'status=active；展示服务端 status_text / tag；允许进入连接流程，仍要检查激活和壳/许可。',
    when: '主界面、账户页、套餐页',
  },
  'subscription.none': {
    from: { profile: 'no-subscription', resource: 'subscription' },
    label: '还没有订阅',
    description: 'status=none；无订阅 code；展示购买/兑换入口，不撤销已有壳激活。',
    when: '首次登录、无订阅账户',
  },
  'subscription.provisioning': {
    from: { profile: 'provisioning', resource: 'subscription' },
    label: '订阅开通中',
    description: 'status=provisioning；展示开通中，避免重复下单；尚无可用 code。',
    when: '刚购买/兑换后的等待阶段',
  },
  'subscription.expired': {
    from: { profile: 'expired', resource: 'subscription' },
    label: '订阅已到期',
    description: 'status=inactive, reason=expired；展示续费入口；Web 不 connect，但不撤销壳激活。',
    when: '到期用户的恢复/续费场景',
  },
  'subscription.exhausted': {
    from: { profile: 'exhausted', resource: 'subscription' },
    label: '加速流量用完',
    description: 'status=active, accelerated_exhausted=true；普通線仍可連，只擋加速線；展示加量/續費入口，不要整頁禁用。',
    when: '加速流量耗尽',
  },
  'subscription.frozen': {
    from: { profile: 'frozen', resource: 'subscription' },
    label: '账号暂停',
    description: 'status=inactive, reason=frozen；中性展示，优先服务端 status_text；不写“违规/封禁”。',
    when: '账号暂停',
  },
  'plans.active': {
    from: { profile: 'active', resource: 'plans' },
    label: '有订阅时的套餐目录',
    description: 'action=renewal / upgrade / blocked；直接展示服务端 cta/buyable/reason；blocked 不可购买。',
    when: '有订阅用户的续订/升级',
  },
  'plans.guest': {
    from: { profile: 'anonymous', resource: 'plans' },
    label: '未登录时的套餐目录',
    description: 'action=login_required；展示服务端 cta，点击前引导登录；buyable 仍由服务端给出。',
    when: '未登录用户在套餐页',
  },
  'plans.no-subscription': {
    from: { profile: 'no-subscription', resource: 'plans' },
    label: '无订阅时的套餐目录',
    description: 'action=buy；直接展示服务端 cta/buyable；价格和支付方式以列表字段为准。',
    when: '已登录但没有订阅',
  },
  'orders.default': {
    from: { profile: 'active', resource: 'orders' },
    label: '订单列表',
    description: '包含 pending 与 paid 订单；status_text/tag/next_poll_after_ms 是展示与轮询依据；空列表见 examples。',
    when: '订单页和支付状态说明',
  },
  'gifts.default': {
    from: { profile: 'active', resource: 'gifts' },
    label: '礼包列表',
    description: '包含可领取礼包；claim_action 由服务端提供；空列表见 examples。',
    when: '礼包/兑换入口',
  },
  'bridge.state.disconnected-unactivated': {
    from: { profile: 'anonymous', bridge: 'state' },
    label: '未激活、未连接',
    description: 'status=disconnected, activated=false；没有激活码时不要展示 active 订阅状态。',
    when: '未登录/未激活',
  },
  'bridge.state.disconnected-activated': {
    from: { profile: 'active', bridge: 'state' },
    label: '已激活、未连接',
    description: 'status=disconnected, activated=true；已激活不等于已连接。',
    when: '可连接但尚未连接',
  },
  'bridge.state.network-error': {
    from: { profile: 'network-down', bridge: 'state' },
    label: '壳网络错误',
    description: 'status=error, error.code=NETWORK；不表示订阅权益变为 none/unknown，依然按缓存判断权益。',
    when: '壳网络不可用',
  },
  'bridge.state.connecting': {
    from: { profile: 'connecting', bridge: 'state' },
    label: '连接中',
    description: 'status=connecting；展示进行中，避免重复调用 connect。',
    when: '连接建立中',
  },
  'bridge.state.connected': {
    from: { profile: 'connected', bridge: 'state' },
    label: '已连接',
    description: 'status=connected，带线路和流量；since/bytes 是运行时实时值，这里归零仅作样例。',
    when: '连接成功',
  },
  'bridge.state.device-limit': {
    from: { profile: 'connect-error', bridge: 'state' },
    label: '设备数上限',
    description: 'status=error, error.code=DEVICE_LIMIT；展示服务端 message 与可操作建议。',
    when: '同时设备数超限',
  },
  'bridge.state.expired': {
    from: { profile: 'connect-error-expired', bridge: 'state' },
    label: '壳许可到期错误',
    description: 'status=error, error.code=EXPIRED；服务端许可校验失败，引导续费，不本地撤销激活。',
    when: '连接被 server 许可拒绝（到期）',
  },
  'bridge.state.frozen': {
    from: { profile: 'connect-error-frozen', bridge: 'state' },
    label: '壳许可暂停错误',
    description: 'status=error, error.code=FROZEN；中性展示，不本地撤销激活。',
    when: '连接被 server 许可拒绝（暂停）',
  },
  'bridge.lines.available': {
    from: { profile: 'active', bridge: 'lines' },
    label: '可用线路',
    description: '含默认线路；isDefault 才是默认选择，不按数组下标猜测。',
    when: '线路页/连接页',
  },
  'bridge.lines.empty': {
    from: { profile: 'lines-empty', bridge: 'lines' },
    label: '没有可用线路',
    description: 'lines 为空；不要假装有默认线路，提供刷新或重试。',
    when: '线路列表为空',
  },
  'bridge.settings.auto': {
    from: { profile: 'active', bridge: 'settings' },
    label: '默认设置',
    description: 'protocol 与 split（region/ip/domain/domain_suffix/domain_regex）；只渲染实际字段。',
    when: '设置页/诊断',
  },
  'bridge.appInfo.default': {
    from: { profile: 'active', bridge: 'appInfo' },
    label: 'App 版本信息',
    description: 'version/build；设置页“关于”或诊断展示。',
    when: '关于/诊断',
  },
  'bridge.capabilities.bridge6': {
    from: { profile: 'active', bridge: 'capabilities' },
    label: '平台能力（Web / 无商店）',
    description: 'bridge=6、platform；store=null 表示 Web 模式。只展示 Web 套餐与网页支付，不使用商店商品/流程。',
    when: 'Web/直发或没有商店时',
  },
};


export const STORE_CATALOG = {
  'bridge.capabilities.apple': {
    from: { environment: 'apple', bridge: 'capabilities' },
    label: '平台能力（App Store）',
    description: 'bridge=6、store=apple；只能走 App Store 套餐/价格/购买，不显示 CRM 价格或网页支付。',
    when: 'App Store 安装来源',
  },
  'bridge.capabilities.google': {
    from: { environment: 'google', bridge: 'capabilities' },
    label: '平台能力（Google Play）',
    description: 'bridge=6、store=google；只能走 Google Play 套餐/价格/购买，不显示 CRM 价格或网页支付。',
    when: 'Google Play 安装来源',
  },
  'storeProducts.apple': {
    from: { environment: 'apple', bridge: 'storeProducts' },
    label: 'App Store 商品',
    description: 'StoreKit 返回的本地化商品；用 displayPrice 原样展示；只展示有匹配 store_product_id.apple 的套餐。',
    when: 'store=apple 且套餐加载后',
  },
  'storeProducts.google': {
    from: { environment: 'google', bridge: 'storeProducts' },
    label: 'Google Play 商品',
    description: 'Play Billing 返回的本地化商品；用 displayPrice 原样展示；只展示有匹配 store_product_id.google 的套餐。',
    when: 'store=google 且套餐加载后',
  },
};

export const STORE_ENVIRONMENTS = {
  web: {
    label: 'Web / 直发',
    description: 'capabilities.store=null；展示 CRM Web 套餐，价格用 display_price_minor/price_minor，支付方式用 payment_methods；走 quote → createOrder → order。',
    mode: 'web',
    capabilities: { ref: 'bridge.capabilities.bridge6' },
    plans: { ref: 'plans.no-subscription' },
    priceSource: 'AppData.plans（display_price_minor/price_minor）',
    purchaseFlow: 'flows.groups.purchase.createOrder',
  },
  apple: {
    label: 'App Store',
    description: 'capabilities.store=apple；只展示有 store_product_id.apple 且 storeProducts 返回商品的套餐，价格用商店 displayPrice；走 storePurchase → iapOrder → order → Apple finish；绝不显示 Web 价格/支付方式。',
    mode: 'store',
    store: 'apple',
    capabilities: { ref: 'bridge.capabilities.apple' },
    storeProducts: { ref: 'storeProducts.apple' },
    plans: { ref: 'plans.no-subscription' },
    priceSource: 'bridge.storeProducts[].displayPrice（原样，不换算）',
    purchaseFlow: 'flows.groups.purchase.storePurchase',
  },
  google: {
    label: 'Google Play',
    description: 'capabilities.store=google；只展示有 store_product_id.google 且 storeProducts 返回商品的套餐，价格用商店 displayPrice；走 storePurchase → iapOrder → order；Google 由 CRM consume（storeFinish no-op）；绝不显示 Web 价格/支付方式。',
    mode: 'store',
    store: 'google',
    capabilities: { ref: 'bridge.capabilities.google' },
    storeProducts: { ref: 'storeProducts.google' },
    plans: { ref: 'plans.no-subscription' },
    priceSource: 'bridge.storeProducts[].displayPrice（原样，不换算）',
    purchaseFlow: 'flows.groups.purchase.storePurchase',
  },
};

export const STORE_PROBE_PROFILES = [
  { environment: 'apple', mock: 'no-subscription', store: 'apple' },
  { environment: 'google', mock: 'no-subscription', store: 'google' },
];

export const EXAMPLES = {
  meWithoutEmail: {
    label: '用户没有邮箱',
    description: '/me.user.email 为 null；显示“未绑定邮箱/—”，不能判断为未登录。',
    from: 'me.default',
    mutate: (data) => ({ ...data, user: { ...data.user, email: null } }),
  },
  ordersEmpty: {
    label: '订单为空',
    description: '没有订单。展示空态和返回/购买入口，不显示不存在的订单。',
    data: { items: [] },
  },
  giftsEmpty: {
    label: '礼包为空',
    description: '没有可领取礼包。展示空态；不要把空列表等同于未登录。',
    data: { items: [] },
  },
  webNoStore: {
    label: '没有商店（Web 模式）',
    description: 'capabilities.store=null；展示 Web 套餐和网页支付，不是错误，也不会走商店流程。',
    data: { store: null },
  },
  storeCancelled: {
    label: '商店支付取消',
    description: 'storePurchase 返回 status=cancelled；取消是正常结果，回到套餐，不显示错误。',
    data: { status: 'cancelled' },
  },
};

export const HOW_TO_READ = {
  catalog: 'catalog 是共享数据目录。data 是资源值；label/description/when 解释样例本身。',
  environments: 'environments 是支付渠道维度（web/apple/google），与 17 个 profile 正交；capabilities/storeProducts 指向 catalog。',
  profiles: 'key 与 states.json 的 profile 一致。resources/bridge 用 ref 指向 catalog；error 表示该资源 get() 失败；source=cache 表示数据来自缓存。',
  examples: 'examples 是额外边界样例，不新增 profile；用于空列表、缺失字段和能力不可用。',
  fields: '字段类型、可选性和服务端文案规则在 reference.json；fixtures 不复制完整字段字典。',
};

export const LEGEND = {
  ref: 'catalog 条目 id。',
  source: 'fresh = 本次读取；cache = 缓存数据（可能同时有刷新失败错误）；unavailable = 本次读取失败且没有可用数据。',
  error: '资源 get() 的错误码；消息/状态见 reference.json 的 errors。',
  profile: 'states.json 中的命名 profile；profilesAreExamples=true，说明这些是覆盖样例而非全部 UI 状态。',
  environment: '支付渠道环境；不是 profile，不能由用户手动切换。',
};

export const PROFILE_SOURCES = {
  // 只有显式缓存 profile 会把“缓存数据 + 刷新失败”组合写进 fixtures。
  'network-down': { subscription: 'cache' },
};
