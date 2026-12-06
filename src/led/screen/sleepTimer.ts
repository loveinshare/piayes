// 点阵屏的「休眠」逻辑 —— 纯逻辑, 方便单测.
//
// 为什么要有
// ----------
// 面板是练琴时盯着看的, 但人总会离开 —— 面板一直亮着既费电 (Pi 那边 led_anim
// 一直在刷) 又烧屏. 所以空闲一段时间就**熄屏** (真的把 led_anim 停了, 不是
// 刷黑帧), 一收到音符 (自己弹琴 / 放曲子) 立刻点亮.
//
// 「有新数据」= 有音符事件:
//   - 弹琴 (MIDI / 电脑键盘) —— 用户输入
//   - 放曲子 (播放/重放) —— 曲子里的音到了
//
// 时长可以调 (设置里那一项), 0 = 不熄屏.
//
// 这个类只管「该不该睡 / 睡没睡 / 醒没醒」, 怎么熄屏/点亮是 ScreenController
// 的事 (它负责发指令给树莓派).

/** 默认空闲多久熄屏 (分钟). */
export const SLEEP_DEFAULT_MINUTES = 5
/** 最长能设多久 (分钟). */
export const SLEEP_MAX_MINUTES = 120
/** 0 = 不熄屏. */
export const SLEEP_OFF = 0

/** 把设置里的值夹到合法范围 (0 .. SLEEP_MAX_MINUTES, 取整). */
export function clampSleepMinutes(v: number): number {
  if (!Number.isFinite(v)) return SLEEP_DEFAULT_MINUTES
  return Math.max(SLEEP_OFF, Math.min(SLEEP_MAX_MINUTES, Math.round(v)))
}

export class SleepTimer {
  /** 空闲多久熄屏 (分钟) —— 0 = 不熄屏. */
  private minutes: number
  /** 最近一次「有新数据」的时刻 (跟 performance.now 同基准). */
  private lastActivityAt: number
  /** 现在是不是睡着. */
  private asleep = false

  constructor(minutes: number = SLEEP_DEFAULT_MINUTES, now: number = 0) {
    this.minutes = clampSleepMinutes(minutes)
    this.lastActivityAt = now
  }

  /** 改时长 —— 改了之后空闲窗口重新算 (从现在起). */
  setMinutes(minutes: number, now: number = this.lastActivityAt): void {
    this.minutes = clampSleepMinutes(minutes)
    this.lastActivityAt = now
  }

  getMinutes(): number {
    return this.minutes
  }

  isAsleep(): boolean {
    return this.asleep
  }

  /**
   * 空闲到点了没.
   *
   * 注意是「>=」: 正好到点就该睡.
   */
  due(now: number): boolean {
    if (this.minutes <= 0 || this.asleep) return false
    return now - this.lastActivityAt >= this.minutes * 60_000
  }

  /** 熄屏. */
  sleep(): void {
    this.asleep = true
  }

  /**
   * 有新数据 (弹琴 / 放曲子).
   *
   * 顺带把空闲窗口的起点挪到现在 —— 不然连续有数据的时候, 窗口还是从
   * 最早那次活动算的, 会莫名其妙地熄屏.
   *
   * @returns true = 刚才是在睡的 (调用方该去点亮面板)
   */
  notify(now: number): boolean {
    this.lastActivityAt = now
    if (!this.asleep) return false
    this.asleep = false
    return true
  }
}
