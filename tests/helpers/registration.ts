// 注册口开关 —— 测试用.
//
// ★ 2026-12-05: 生产上注册口**默认关着** (「必须登录才能用」之后, 注册口就是
//   站点的唯一入口 —— 见 ambiguities.md A-008). 设 `REGISTRATION_OPEN=1` 开回来.
//
// 测试里要用注册接口建账号, 所以每个用得上的测试文件都在 beforeAll 里调一次
// enableRegistration().

/** 打开注册口 (测试用). */
export function enableRegistration(): void {
  process.env.REGISTRATION_OPEN = '1'
}

/** 关掉注册口 (测试用) —— 用来验「默认关着」这条. */
export function disableRegistration(): void {
  delete process.env.REGISTRATION_OPEN
}
