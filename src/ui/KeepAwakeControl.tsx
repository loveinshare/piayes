// 「屏幕常亮」开关 —— 放在**练习条**上 (用户 2026-12-02 要求).
//
// 浏览器标准 **Screen Wake Lock API** (Chrome / Edge / Firefox 桌面版有,
// iOS Safari 没有). 页面切到后台时浏览器会自己把锁释放掉, 切回来再申请 ——
// 所以是「尽量」, 不保证一定不熄屏.
//
// 浏览器不支持时开关置灰 + 悬停说明为什么.

import { useStore } from '../store'
import { Switch } from './controls'

export function KeepAwakeControl() {
  const keep = useStore((s) => s.keepScreenAwake)
  const supported = useStore((s) => s.wakeLockSupported)
  const locked = useStore((s) => s.screenAwakeLocked)
  const setKeep = useStore((s) => s.setKeepScreenAwake)

  const title = !supported
    ? '这个浏览器不支持 Screen Wake Lock (iOS Safari 没有这个 API), 屏幕还是会自己熄'
    : locked
      ? '已锁上 —— 屏幕不会自己熄掉\n\n切到别的标签页时浏览器会把锁释放掉, 切回来会自动重新申请'
      : '练琴时人离得远, 屏幕一黑就看不见瀑布和提示了'

  return (
    <Switch
      size="sm"
      checked={keep}
      onChange={setKeep}
      disabled={!supported}
      title={title}
      labelClassName="text-[13px]"
      label={
        <span className={keep && supported ? 'text-text font-semibold' : 'text-muted'}>常亮</span>
      }
    />
  )
}
