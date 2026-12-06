#!/usr/bin/env python3
"""点阵屏帧通道的回归测试 (2026-11-13).

钉住用户报的「像素随机乱删 + 整体闪烁」在**树莓派底层**那几条根因:

1. **帧长不对的帧绝不能进 led_anim 的 stdin** —— 它的 stdin 是一条裸字节流,
   里面没有帧边界 (按 width*height*3 一段一段切). 只要错一个字节, 后面
   **每一帧**都错位 → 屏幕上一堆随机像素乱跳.
   (换屏数时残留的旧尺寸帧 / 客户端算错帧长, 都会造成这个.)

2. **换尺寸时旧槽位必须清掉** —— 以前 stop_proc() 不清 _pending,
   新进程可能先吃到一个旧尺寸的帧.

3. **同一个 stdin 只能有一个写者** —— 以前 self._stop 是跨代共用的布尔量,
   start() 里把它置 False 会把上一代的写线程「复活」, 两个线程交错写.

4. **led_anim 挂了要自己拉起来** —— 以前写失败只 log 一句, 屏从此定格.

5. **两个客户端不能同时推帧** —— 否则面板在两路画面之间来回跳 (抖 + 闪).
   现在是「新客户端接管, 旧的回 1012」—— 前端认这个码, 收到就不再重连.

运行: python scripts/bt_pi/tests/test_matrix_server.py
"""
import asyncio
import json
import os
import struct
import sys
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pi"))

import matrix_server  # noqa: E402


# ---------------------------------------------------------------------------
# 假 led_anim 进程 —— 只实现 Panel 用到的那一小撮接口.
# ---------------------------------------------------------------------------
class FakeStdin:
    def __init__(self, sink, gen):
        self.sink = sink
        self.gen = gen
        self.closed = False

    def write(self, data):
        if self.closed:
            raise ValueError("write to closed file")
        self.sink.append((self.gen, bytes(data)))
        return len(data)

    def flush(self):
        pass

    def close(self):
        self.closed = True


class FakeProc:
    def __init__(self, sink, gen):
        self.sink = sink
        self.gen = gen
        self.stdin = FakeStdin(sink, gen)
        # Panel._drain_stdout 看到 None 就直接返回 (不派线程)
        self.stdout = None
        self.returncode = None

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        self.returncode = 0
        return 0

    def terminate(self):
        self.returncode = -15

    def kill(self):
        self.returncode = -9


def make_args(**over):
    base = dict(
        led_anim="/fake/led_anim",
        fps=60,
        rows=64,
        cols=64,
        chain_per_screen=2,
        mapping="regular",
        # 亮度 100 = 不做帧缩放. 绝大多数用例要比**原始字节**, 所以默认关掉缩放;
        # 缩放本身单独有用例 (test_brightness_scales_frames).
        brightness=100,
        slowdown=3,
        pwm_bits=7,
        dither_bits=0,
        limit_refresh=0,
        pwm_lsb_ns=0,
        show_refresh=False,
        cpu=3,
        takeover=True,
        idle_stop_s=0,
        max_clients=1,
        # 面板适配参数 (默认 -1/None = 不传给 led_anim)
        row_addr_type=-1,
        multiplexing=-1,
        scan_mode=-1,
        panel_type=None,
        pixel_mapper=None,
        rgb_sequence=None,
        inverse=False,
        no_hardware_pulse=False,
        chip=None,
    )
    base.update(over)
    return type("Args", (), base)()


def wait_for(pred, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if pred():
            return True
        time.sleep(0.01)
    return False


class PanelFrameChannelTest(unittest.TestCase):
    def setUp(self):
        self.writes = []          # [(gen, bytes)]
        self.procs = []
        self.cmds = []            # 每次 spawn 的完整命令行
        sink = self.writes

        def fake_popen(cmd, **kwargs):
            self.cmds.append(list(cmd))
            proc = FakeProc(sink, len(self.procs) + 1)
            self.procs.append(proc)
            return proc

        self._patch = mock.patch.object(matrix_server.subprocess, "Popen", side_effect=fake_popen)
        self._patch.start()
        self.panel = matrix_server.Panel(make_args())

    def tearDown(self):
        self.panel.stop_proc()
        self._patch.stop()

    def frame_records(self, gen, size):
        return [w for (g, w) in self.writes if g == gen and len(w) == size]

    # -- 1. 正常路径: 帧头一次 + 每帧原样写进去 ------------------------------
    def test_header_written_once_then_frames(self):
        self.panel.start(128, 64, [3])
        # chain_per_screen(2) * 1 屏 = 2
        self.assertEqual(self.panel.chain, 2)
        size = 128 * 64 * 3
        self.assertEqual(self.panel._frame_size, size)
        self.assertTrue(wait_for(lambda: len(self.writes) == 1))
        self.assertEqual(self.writes[0], (1, struct.pack("<II", 128, 64)))

        frame = bytes(range(256)) * (size // 256)
        self.assertTrue(self.panel.submit(frame))
        self.assertTrue(wait_for(lambda: self.panel.frames_drawn == 1))
        self.assertEqual(self.frame_records(1, size), [frame])
        # 帧头只写一次
        self.assertEqual(len([w for (g, w) in self.writes if g == 1 and len(w) == 8]), 1)

    # -- 2. 帧长不对: 直接拒, 一个字节都不许流进管道 --------------------------
    def test_wrong_size_frame_is_rejected(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        self.assertFalse(self.panel.submit(b"\x00" * 100))
        self.assertEqual(self.panel.frames_bad, 1)
        self.assertEqual(self.panel.frames_drawn, 0)
        # 只有帧头, 没有别的东西
        self.assertEqual(len(self.writes), 1)

    # -- 3. 槽位里混进旧尺寸的帧: 写线程也要再校验一次 ------------------------
    def test_stale_slot_frame_is_dropped_by_writer(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        # 直接塞一个旧尺寸的帧进槽位 (模拟换尺寸残留)
        with self.panel._lock:
            self.panel._pending = b"\x00" * 176 * 64 * 3
            self.panel._wake.notify()
        self.assertTrue(wait_for(lambda: self.panel.frames_bad == 1))
        self.assertFalse([w for (g, w) in self.writes if g == 1 and len(w) == 176 * 64 * 3])

    # -- 4. 换尺寸: 清槽位 + 换写者, 旧尺寸的帧再也不会出现 -------------------
    def test_resize_swaps_writer_and_clears_queue(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        small = bytes(128 * 64 * 3)
        self.panel.submit(small)
        self.assertTrue(wait_for(lambda: self.panel.frames_drawn == 1))

        # 换 2 块屏 -> 帧宽 256
        old_writer = self.panel._writer
        self.panel.start(256, 64, [3, 4])
        self.assertEqual(self.panel._frame_size, 256 * 64 * 3)
        self.assertEqual(len(self.procs), 2)
        # ★ 旧写线程必须已经退出 + 旧 stdin 已关 (不然两个线程抢同一个 stdin)
        self.assertFalse(old_writer.is_alive())
        self.assertTrue(self.procs[0].stdin.closed)
        big = bytes(256 * 64 * 3)
        self.panel.submit(big)
        self.assertTrue(wait_for(lambda: self.frame_records(2, len(big)) == [big]))
        # 第二个进程只收到 8 字节帧头 + 新尺寸的帧
        self.assertEqual([len(w) for (g, w) in self.writes if g == 2][:1], [8])
        self.assertEqual(self.frame_records(2, len(small)), [])

    # -- 5. 槽位只有一个: 第二帧盖掉第一帧, 记一笔丢帧 ------------------------
    def test_single_slot_drops_previous(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        size = 128 * 64 * 3
        a = bytes([1]) * size
        b = bytes([2]) * size
        with self.panel._lock:
            self.panel._pending = a
        self.assertTrue(self.panel.submit(b))
        self.assertEqual(self.panel.frames_drops, 1)
        self.assertEqual(self.panel._pending, b)
        self.assertTrue(wait_for(lambda: self.frame_records(1, size) == [b]))

    # -- 6. 亮度: 在服务端按帧缩放, 不用重启 led_anim ------------------------
    def test_brightness_scales_frames(self):
        size = 128 * 64 * 3
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        self.assertEqual(self.panel.set_brightness(50), 50)
        frame = bytes([255, 0, 0] * (128 * 64))
        self.panel.submit(frame)
        self.assertTrue(wait_for(lambda: self.panel.frames_drawn == 1))
        got = self.frame_records(1, size)[0]
        self.assertEqual(list(got[:6]), [128, 0, 0, 128, 0, 0])
        self.assertEqual(len(got), size)          # 缩放不改帧长
        # 100% 时完全不动 (零开销路径)
        self.panel.set_brightness(100)
        self.assertIsNone(self.panel._lut)
        self.panel.submit(frame)
        self.assertTrue(wait_for(lambda: self.panel.frames_drawn == 2))
        self.assertEqual(self.frame_records(1, size)[1], frame)

    def test_brightness_is_clamped(self):
        self.assertEqual(self.panel.set_brightness(0), 1)
        self.assertEqual(self.panel.set_brightness(999), 100)
        self.assertEqual(self.panel.set_brightness("nope"), 100)

    # -- 6b. 命令行里该带的面板参数都带上 ------------------------------------
    def test_spawn_passes_panel_options(self):
        # 这几条都是 2026-11-16 排查出来的: 通道顺序 / 位平面 / 抖动 / 不绑核.
        self.panel.stop_proc()
        self.panel = matrix_server.Panel(make_args(
            rgb_sequence="RBG", pwm_bits=6, dither_bits=1, pwm_lsb_ns=50, cpu=-1))
        self.panel.start(512, 64, [1, 2, 3, 4])
        self.assertTrue(wait_for(lambda: len(self.cmds) == 1))
        cmd = self.cmds[0]
        joined = " ".join(cmd)
        self.assertIn("--led-chain 8", joined)          # 4 屏 x 2 个 64px 模组
        self.assertIn("--led-parallel 1", joined)
        self.assertIn("--led-rows 64", joined)
        self.assertIn("--led-cols 64", joined)
        self.assertIn("--led-pwm-bits 6", joined)
        self.assertIn("--led-pwm-dither-bits 1", joined)
        self.assertIn("--led-pwm-lsb-nanoseconds 50", joined)
        self.assertIn("--led-rgb-sequence RBG", joined)
        # 亮度交给 software LUT, led_anim 固定满值
        self.assertIn("--led-brightness 100", joined)
        # ★ 默认不绑核 (绑核 56->15fps 的实测结论)
        self.assertNotIn("taskset", joined)

    def test_cpu_pin_only_when_explicit(self):
        self.panel.stop_proc()
        self.panel = matrix_server.Panel(make_args(cpu=2))
        self.panel.start(128, 64, [3])
        self.assertTrue(wait_for(lambda: len(self.cmds) == 1))
        self.assertEqual(self.cmds[0][0], "taskset")
        self.assertEqual(self.cmds[0][2], "2")

    # -- 7. led_anim 挂了 -> 下一帧自己拉起来 --------------------------------
    def test_ensure_running_after_death(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        self.panel.proc.returncode = 1          # 假装 led_anim 崩了
        self.assertTrue(self.panel.ensure_running())
        self.assertEqual(self.panel.restarts, 1)
        self.assertEqual(len(self.procs), 2)
        self.assertIs(self.panel.proc, self.procs[1])
        # 新进程读到自己的帧头
        self.assertTrue(wait_for(lambda: any(g == 2 and len(w) == 8 for (g, w) in self.writes)))

    # -- 7. status 里能看到这些诊断计数 --------------------------------------
    def test_status_reports_diagnostics(self):
        self.panel.start(128, 64, [3])
        wait_for(lambda: len(self.writes) == 1)
        st = self.panel.status()
        self.assertEqual(st["width"], 128)
        self.assertEqual(st["frame_size"], 128 * 64 * 3)
        for key in ("frames_in", "frames_drops", "frames_bad", "frames_drawn",
                    "writer_errors", "restarts", "writer_alive", "queue"):
            self.assertIn(key, st)
        self.assertTrue(st["running"])


# ---------------------------------------------------------------------------
# 接管: 两个客户端不能同时推帧
# ---------------------------------------------------------------------------
def _server_available():
    try:
        import websockets  # noqa: F401
    except ImportError:
        return False
    return True


@unittest.skipUnless(_server_available(), "没有 websockets")
class TakeoverTest(unittest.IsolatedAsyncioTestCase):
    """接管语义 (2026-11-13 改过一版, 踩坑记录见 matrix_server.handler 的注释):

    - 只有**发 matrix.init** (要驱动这块屏) 的客户端才接管, 才踢旧的画面来源;
    - 只是来查 status / ping 的连接**不接管**, 也不该被踢 —— 否则一个调试探针
      就能把真正的前端挤掉, 而前端收到 1012 之后按设计不再重连, 面板就黑了.
    """

    async def asyncSetUp(self):
        import websockets
        self.websockets = websockets
        # max_clients=2: 允许「推帧的 + 查状态的」并存
        self.srv = matrix_server.Server(make_args(idle_stop_s=0, max_clients=2))
        self.serve = matrix_server._resolve_serve()
        # 不真的 spawn led_anim (测试机上没有那个二进制)
        self._patch = mock.patch.object(matrix_server.Panel, "start", autospec=True,
                                        return_value=None)
        self._patch.start()

    async def asyncTearDown(self):
        self._patch.stop()

    async def _start(self):
        cm = self.serve(self.srv.handler, "127.0.0.1", 0,
                        max_size=matrix_server.MAX_FRAME_BYTES + 4096)
        server = await cm
        port = server.sockets[0].getsockname()[1]
        return cm, port

    async def _init(self, ws, mid=1):
        await ws.send(json.dumps({"id": mid, "op": "matrix.init",
                                  "args": {"width": 128, "height": 64, "screens": [3]}}))
        return json.loads(await asyncio.wait_for(ws.recv(), 3))

    async def test_second_init_takes_over_with_1012(self):
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            c1 = await self.websockets.connect(url)
            self.assertTrue((await self._init(c1))["ok"])
            c2 = await self.websockets.connect(url)
            self.assertTrue((await self._init(c2, 2))["ok"])
            # c1 应该被 1012 请走
            with self.assertRaises(self.websockets.exceptions.ConnectionClosed) as ctx:
                await asyncio.wait_for(c1.recv(), 3)
            self.assertEqual(ctx.exception.rcvd.code, matrix_server.REPLACED_CODE)
            # c2 成了新 owner
            for _ in range(200):
                if self.srv._owner is not None:
                    break
                await asyncio.sleep(0.01)
            self.assertIsNotNone(self.srv._owner)
            await c2.send(json.dumps({"id": 3, "op": "status"}))
            resp = json.loads(await asyncio.wait_for(c2.recv(), 3))
            self.assertTrue(resp["ok"])
            await c2.close()
        finally:
            await cm.__aexit__(None, None, None)

    async def test_status_probe_does_not_take_over(self):
        """只查状态的连接**不能**把正在推帧的前端挤掉 (今天踩过的坑)."""
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            c1 = await self.websockets.connect(url)
            self.assertTrue((await self._init(c1))["ok"])
            owner_before = self.srv._owner

            probe = await self.websockets.connect(url)
            await probe.send(json.dumps({"id": 9, "op": "status"}))
            resp = json.loads(await asyncio.wait_for(probe.recv(), 3))
            self.assertTrue(resp["ok"])
            await probe.close()

            # c1 没被踢, owner 也没变
            await c1.send(json.dumps({"id": 10, "op": "ping"}))
            self.assertIn("pong", await asyncio.wait_for(c1.recv(), 3))
            self.assertIs(self.srv._owner, owner_before)
            await c1.close()
        finally:
            await cm.__aexit__(None, None, None)

    async def test_frames_from_non_owner_are_ignored(self):
        """非 owner 推的帧不能进面板 (否则两路画面会打架)."""
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            c1 = await self.websockets.connect(url)
            self.assertTrue((await self._init(c1))["ok"])
            probe = await self.websockets.connect(url)   # 没 init, 不是 owner
            await probe.send(b"\x00" * (128 * 64 * 3))
            await asyncio.sleep(0.2)
            self.assertEqual(self.srv.panel.frames_in, 0)
            # probe 还活着 (不被断开)
            await probe.send(json.dumps({"id": 11, "op": "ping"}))
            self.assertIn("pong", await asyncio.wait_for(probe.recv(), 3))
            await probe.close()
            await c1.close()
        finally:
            await cm.__aexit__(None, None, None)


# ---------------------------------------------------------------------------
# 链方向 (chain_rev) —— 接线的事, 在服务端配
# ---------------------------------------------------------------------------
class ChainRevTest(unittest.TestCase):
    """每个口的链可以是「从左往右串」也可以是「从右往左串」(进线在哪边).

    浏览器发的帧永远是「屏 1..N 从左往右」, 但物理上每条链的方向可能相反
    ⇒ 服务端在写给 led_anim 之前, 把反向那条带**逐像素左右镜像**.

    ★ 为什么是逐像素, 不是「按模组换位」(2026-11-24 实测反推出来的):
      本机的接线 = 链从右往左串 **且** 每块 64px 模组内部的像素方向也是反的
      —— 两者叠起来 = 整条带被逐像素镜像了. 三个现象都对得上:
        · 不处理时: 自检「分屏分色」读出 绿红白蓝, 两个黑边落在 255/256
          (四屏正中), 中央 C 在 5%;
        · 只按整屏换位: 每块板子自己左右镜像;
        · 只按模组换位: 两个黑边分别跑到每块小屏自己的中缝 (63 / 448).
      模组**内部**的像素顺序也要换位, 所以是逐像素.
    """

    @staticmethod
    def _frame(width, height):
        """像素的 R 通道 = 它的列号, G = 行号 —— 方便验证镜像后的位置."""
        buf = bytearray(width * height * 3)
        for y in range(height):
            for x in range(width):
                off = (y * width + x) * 3
                buf[off] = x & 0xFF
                buf[off + 1] = y & 0xFF
                buf[off + 2] = 7
        return bytes(buf)

    @staticmethod
    def _px(frame, width, x, y):
        off = (y * width + x) * 3
        return tuple(frame[off:off + 3])

    def test_parse_chain_rev(self):
        self.assertEqual(matrix_server.parse_chain_rev("0"), [False])
        self.assertEqual(matrix_server.parse_chain_rev("1"), [True])
        self.assertEqual(matrix_server.parse_chain_rev("1,1"), [True, True])
        self.assertEqual(matrix_server.parse_chain_rev("0,1"), [False, True])
        self.assertEqual(matrix_server.parse_chain_rev("1, 0"), [True, False])
        self.assertEqual(matrix_server.parse_chain_rev(""), [False])
        self.assertEqual(matrix_server.parse_chain_rev(None), [False])

    def test_mirror_reverses_pixels_in_that_band(self):
        w, h = 256, 128
        frame = self._frame(w, h)

        out = matrix_server.mirror_chain_bands(frame, w, h, 2, [True, True])

        # 口1 那条带 (行 0..63) 的像素左右换了位
        for x in (0, 1, 63, 128, 255):
            self.assertEqual(self._px(out, w, x, 0), self._px(frame, w, w - 1 - x, 0))
        # 口2 那条带 (行 64..127) 同样
        for x in (0, 1, 63, 128, 255):
            self.assertEqual(self._px(out, w, x, 64), self._px(frame, w, w - 1 - x, 64))

    def test_mirror_keeps_rgb_order_inside_a_pixel(self):
        """镜像只搬像素, 不换 R/B —— 换了颜色就错了 (面板是 RBG 序列)."""
        w, h = 256, 128
        buf = bytearray(w * h * 3)
        buf[0:3] = bytes((11, 22, 33))   # 左上角
        buf[(w - 1) * 3:(w - 1) * 3 + 3] = bytes((44, 55, 66))  # 右上角
        frame = bytes(buf)

        out = matrix_server.mirror_chain_bands(frame, w, h, 2, [True, True])

        self.assertEqual(self._px(out, w, 0, 0), (44, 55, 66))
        self.assertEqual(self._px(out, w, w - 1, 0), (11, 22, 33))

    def test_mirror_per_port(self):
        """只倒其中一个口 —— 这就是「一个全局开关」表达不了的情况."""
        w, h = 256, 128
        frame = self._frame(w, h)

        out = matrix_server.mirror_chain_bands(frame, w, h, 2, [False, True])

        self.assertEqual(self._px(out, w, 0, 0), self._px(frame, w, 0, 0))     # 口1 不动
        self.assertEqual(self._px(out, w, 5, 63), self._px(frame, w, 5, 63))
        self.assertEqual(self._px(out, w, 0, 64), self._px(frame, w, w - 1, 64))  # 口2 倒了
        self.assertEqual(self._px(out, w, 5, 127), self._px(frame, w, w - 6, 127))

    def test_no_rev_is_identity(self):
        w, h = 256, 128
        frame = self._frame(w, h)
        self.assertEqual(matrix_server.mirror_chain_bands(frame, w, h, 2, [False, False]), frame)
        self.assertEqual(matrix_server.mirror_chain_bands(frame, w, h, 2, []), frame)

    def test_frame_length_unchanged(self):
        w, h = 256, 128
        frame = self._frame(w, h)
        out = matrix_server.mirror_chain_bands(frame, w, h, 2, [True, True])
        self.assertEqual(len(out), len(frame))

    def test_row_cache_does_not_change_the_result(self):
        """行缓存 (2026-11-30 为省 CPU 加的) 不能改变镜像结果, 也不能无限长."""
        w, h = 256, 128
        # 真实画面: 大量重复行 (键盘区一样, 音符区纯黑) —— 缓存就是冲这个去的
        rows = []
        for y in range(h):
            if y < 96:
                rows.append(bytes(w * 3))                       # 纯黑
            else:
                rows.append(bytes([255, 192, 203] * w))         # 键盘行
        frame = b"".join(rows)
        out = matrix_server.mirror_chain_bands(frame, w, h, 2, [True, True])
        # 逐行对照「朴素实现」的结果
        for y in range(h):
            base = y * w * 3
            row = frame[base:base + w * 3]
            expect = b"".join(row[i * 3:(i + 1) * 3] for i in range(w - 1, -1, -1))
            self.assertEqual(out[base:base + w * 3], expect, f"第 {y} 行镜像不对")
        # 缓存有上限, 不会吃爆内存
        self.assertLessEqual(len(matrix_server._MIRROR_ROW_CACHE),
                             matrix_server._MIRROR_CACHE_MAX)


# ---------------------------------------------------------------------------
# 一条长带 <-> N 条带 的折叠 (老前端 512x64 也能用)
# ---------------------------------------------------------------------------
class FoldBandsTest(unittest.TestCase):
    def _strip(self, w, h):
        """每个像素一个可辨认的值: (x & 0xFF, x >> 8, 7)."""
        buf = bytearray(w * h * 3)
        for y in range(h):
            for x in range(w):
                i = (y * w + x) * 3
                buf[i] = x & 0xFF
                buf[i + 1] = (x >> 8) & 0xFF
                buf[i + 2] = 7
        return bytes(buf)

    @staticmethod
    def _px(buf, bw, x, y):
        i = (y * bw + x) * 3
        return (buf[i], buf[i + 1], buf[i + 2])

    def test_512x64_folds_into_two_256x64_bands(self):
        w, h, pw, ph, par = 512, 64, 256, 128, 2
        frame = self._strip(w, h)
        out = matrix_server.fold_bands(frame, w, h, pw, ph, par)
        self.assertEqual(len(out), len(frame))
        # 上带 = 源左边 256 列; 下带 = 源右边 256 列
        self.assertEqual(self._px(out, pw, 0, 0), self._px(frame, w, 0, 0))
        self.assertEqual(self._px(out, pw, 255, 63), self._px(frame, w, 255, 63))
        self.assertEqual(self._px(out, pw, 0, 64), self._px(frame, w, 256, 0))
        self.assertEqual(self._px(out, pw, 255, 127), self._px(frame, w, 511, 63))
        # 每一行都对得上 (不只抽检四点)
        for p in range(par):
            for y in range(64):
                self.assertEqual(
                    out[(p * 64 + y) * pw * 3:(p * 64 + y + 1) * pw * 3],
                    frame[(y * w + p * 256) * 3:(y * w + p * 256) * 3 + pw * 3],
                )

    def test_same_size_is_identity(self):
        w, h = 256, 128
        frame = self._strip(w, h)
        self.assertEqual(matrix_server.fold_bands(frame, w, h, w, h, 2), frame)

    def test_pixel_count_mismatch_is_left_alone(self):
        w, h = 128, 64
        frame = self._strip(w, h)
        # 像素数不一样就不折叠 (上层会拒绝这种 init)
        self.assertEqual(matrix_server.fold_bands(frame, w, h, 256, 128, 2), frame)


# ---------------------------------------------------------------------------
# 几何以服务端为准 -- 像素数对不上的 init 直接回绝, **不重启 led_anim**
# ---------------------------------------------------------------------------
@unittest.skipUnless(_server_available(), "没有 websockets")
class GeometryGuardTest(unittest.IsolatedAsyncioTestCase):
    """2026-11-30 用户报「播放时突然暗一下 / 闪」的根因:

    接线是 8 块 64x64 横排、两个口各串 4 块 -> 帧 256x128 parallel=2.
    另一个客户端拿 512x64 parallel=1 来 init, 服务端以前照做并重启 led_anim ->
    右边 4 块没波形 (暗一半) + 闪一下. 现在几何是服务端权威: 不匹配就回绝,
    而且**不动**正在跑的面板.
    """

    async def asyncSetUp(self):
        import websockets
        self.websockets = websockets
        # 服务端接线: 64x64 模组, 每个逻辑屏 2 个模组, 2 个口
        self.srv = matrix_server.Server(make_args(
            idle_stop_s=0, max_clients=4, cols=64, rows=64,
            chain_per_screen=2, parallel=2))
        self.serve = matrix_server._resolve_serve()
        self._patch = mock.patch.object(matrix_server.Panel, "start", autospec=True,
                                        return_value=None)
        self._patch.start()

    async def asyncTearDown(self):
        self._patch.stop()

    async def _connect(self):
        cm = self.serve(self.srv.handler, "127.0.0.1", 0,
                        max_size=matrix_server.MAX_FRAME_BYTES + 4096)
        server = await cm
        port = server.sockets[0].getsockname()[1]
        return cm, await self.websockets.connect(f"ws://127.0.0.1:{port}")

    async def _status(self, ws):
        await ws.send(json.dumps({"id": 1, "op": "status"}))
        return json.loads(await asyncio.wait_for(ws.recv(), 3))["result"]

    async def _init(self, ws, mid, width, height, parallel, screens=(1, 2, 3, 4)):
        await ws.send(json.dumps({"id": mid, "op": "matrix.init", "args": {
            "width": width, "height": height, "screens": list(screens),
            "parallel": parallel, "brightness": 60}}))
        return json.loads(await asyncio.wait_for(ws.recv(), 3))

    async def test_status_reports_configured_parallel_even_when_idle(self):
        """刚重启、led_anim 没跑的时候也得报「2 个口」—— 否则客户端只能猜."""
        cm, ws = await self._connect()
        try:
            st = await self._status(ws)
            self.assertEqual(st["chain"], 0)              # 还没跑
            self.assertEqual(st["configured"]["parallel"], 2)
            self.assertEqual(st["configured"]["cols"], 64)
            self.assertEqual(st["configured"]["rows"], 64)
        finally:
            await ws.close()
            await cm.__aexit__(None, None, None)

    async def test_same_pixel_count_but_other_layout_is_folded(self):
        """老前端发 512x64 (一条长带) —— 像素数一样, 服务端自己折成 256x128."""
        cm, ws = await self._connect()
        try:
            ok = await self._init(ws, 2, 512, 64, 1)
            self.assertTrue(ok["ok"], ok)
            # 画布仍是服务端的 256x128 / 2 口
            self.assertEqual(ok["result"]["configured"]["parallel"], 2)
            self.assertEqual(matrix_server.Panel.start.call_count, 1)
            # start 收到的是客户端帧尺寸 + **服务端**口数 (由服务端折叠)
            args = matrix_server.Panel.start.call_args
            self.assertEqual(args.args[1:3], (512, 64))
            self.assertEqual(args.args[4], 2)
        finally:
            await ws.close()
            await cm.__aexit__(None, None, None)

    async def test_wrong_pixel_count_is_rejected_without_restarting(self):
        cm, ws = await self._connect()
        try:
            ok = await self._init(ws, 2, 256, 128, 2)
            self.assertTrue(ok["ok"], ok)
            start_calls = matrix_server.Panel.start.call_count
            owner_before = self.srv._owner

            # 像素数都不一样 (128x64) —— 真的画不出来, 必须回绝
            bad = await self._init(ws, 3, 128, 64, 2)
            self.assertFalse(bad["ok"])
            self.assertIn("geometry mismatch", bad["error"])
            # 回绝包里带着真实几何, 客户端能照着重发
            self.assertEqual(bad["result"]["configured"]["parallel"], 2)
            # ★ 关键: 没有重启面板 (start 的调用次数没变)
            self.assertEqual(matrix_server.Panel.start.call_count, start_calls)
            # 而且没把 owner 抢走
            self.assertIs(self.srv._owner, owner_before)
        finally:
            await ws.close()
            await cm.__aexit__(None, None, None)

    async def test_correct_geometry_after_rejection_is_accepted(self):
        cm, ws = await self._connect()
        try:
            bad = await self._init(ws, 2, 128, 64, 2)      # 像素数不对 -> 拒
            self.assertFalse(bad["ok"])
            good = await self._init(ws, 3, 256, 128, 2)
            self.assertTrue(good["ok"], good)
        finally:
            await ws.close()
            await cm.__aexit__(None, None, None)


# ---------------------------------------------------------------------------
# 休眠 (matrix.sleep) -- 空闲熄屏, 收到音符点亮
# ---------------------------------------------------------------------------
class SleepOpTest(unittest.IsolatedAsyncioTestCase):
    """* 2026-11-25 用户要求: 「给屏幕增加一个休眠模式」.

    客户端空闲 5 分钟 (可调) -> 发 matrix.sleep {on:true} -> 服务端把 led_anim
    停了, 面板真的关掉 (不是刷黑帧); 收到音符再发 {on:false} 点亮.

    只有 owner (在推画面的那个) 能发 -- 别让一个状态探针把面板关了.
    """

    async def asyncSetUp(self):
        import websockets
        self.websockets = websockets
        self.srv = matrix_server.Server(make_args(idle_stop_s=0, max_clients=2))
        self.serve = matrix_server._resolve_serve()
        # 不真的 spawn led_anim (测试机上没有那个二进制)
        self._patch = mock.patch.object(matrix_server.Panel, "start", autospec=True,
                                        return_value=None)
        self._patch.start()

    async def asyncTearDown(self):
        self._patch.stop()

    async def _start(self):
        cm = self.serve(self.srv.handler, "127.0.0.1", 0,
                        max_size=matrix_server.MAX_FRAME_BYTES + 4096)
        server = await cm
        port = server.sockets[0].getsockname()[1]
        return cm, port

    async def _init(self, ws, mid=1):
        await ws.send(json.dumps({"id": mid, "op": "matrix.init",
                                  "args": {"width": 128, "height": 64, "screens": [3]}}))
        return json.loads(await asyncio.wait_for(ws.recv(), 3))

    async def test_owner_can_sleep_and_wake(self):
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            c = await self.websockets.connect(url)
            self.assertTrue((await self._init(c))["ok"])

            await c.send(json.dumps({"id": 2, "op": "matrix.sleep", "args": {"on": True}}))
            resp = json.loads(await asyncio.wait_for(c.recv(), 3))
            self.assertTrue(resp["ok"])
            self.assertTrue(resp["result"]["asleep"])
            self.assertTrue(self.srv.panel.asleep)

            await c.send(json.dumps({"id": 3, "op": "matrix.sleep", "args": {"on": False}}))
            resp = json.loads(await asyncio.wait_for(c.recv(), 3))
            self.assertTrue(resp["ok"])
            self.assertFalse(resp["result"]["asleep"])
            self.assertFalse(self.srv.panel.asleep)
            await c.close()
        finally:
            await cm.__aexit__(None, None, None)

    async def test_non_owner_cannot_sleep_the_panel(self):
        """状态探针不能把面板关了."""
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            owner = await self.websockets.connect(url)
            self.assertTrue((await self._init(owner))["ok"])

            probe = await self.websockets.connect(url)   # 没 init, 不是 owner
            await probe.send(json.dumps({"id": 5, "op": "matrix.sleep", "args": {"on": True}}))
            resp = json.loads(await asyncio.wait_for(probe.recv(), 3))
            self.assertFalse(resp["ok"])
            self.assertFalse(self.srv.panel.asleep)
            await probe.close()
            await owner.close()
        finally:
            await cm.__aexit__(None, None, None)

    async def test_status_reports_asleep(self):
        cm, port = await self._start()
        url = f"ws://127.0.0.1:{port}"
        try:
            c = await self.websockets.connect(url)
            self.assertTrue((await self._init(c))["ok"])
            await c.send(json.dumps({"id": 6, "op": "matrix.sleep", "args": {"on": True}}))
            await asyncio.wait_for(c.recv(), 3)
            await c.send(json.dumps({"id": 7, "op": "status"}))
            resp = json.loads(await asyncio.wait_for(c.recv(), 3))
            self.assertTrue(resp["ok"])
            self.assertTrue(resp["result"]["asleep"])
            await c.close()
        finally:
            await cm.__aexit__(None, None, None)


if __name__ == "__main__":
    unittest.main(verbosity=2)