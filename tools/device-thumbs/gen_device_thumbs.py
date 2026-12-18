"""生成新版 UI 风格的设备图（2026-12-18，main-ui）。

风格参照产品给的新版设备图标 assets/images/icon-device.jpg（设计稿原图是 #FF5D00 纯橙线稿、
透明底，页面上按 59% 不透明度显示）：只有线稿、不垫底块，线宽与它一致，59% 不透明度直接烘进 alpha。
画布 192×192（64pt 显示的 3 倍图），线稿贴满画布的长边，按 aspectFit 显示时与 icon-device 观感一致。

  EC-370 → home-device-rectangle-thumb.png：拱形顶 + 挂孔 + 竖屏
  EB-169 → home-device-circle-thumb.png：水滴形 + 挂孔 + 圆屏
  WiFi   → home-device-wifi-large|medium|small-thumb.png：相框 + 屏幕开口 + 四角斜接线，
           按 13 寸框线稿，三档只按屏幕尺寸缩放相框（1 / 0.86 / 0.72），线宽不变

不依赖第三方库（服务器上没有 PIL）：轮廓都转成折线，按到折线的距离做抗锯齿描边，手写 PNG 编码。
用法：python3 tools/device-thumbs/gen_device_thumbs.py [输出目录，默认 assets/images]
"""
import math
import os
import struct
import sys
import zlib

SIZE = 192
COLOR = (0xFF, 0x5D, 0x00)
OPACITY = 0.59
OUTER = 9.0   # 外轮廓线宽（icon-device 外框约占图宽 4.7%）
INNER = 7.5   # 屏幕 / 开口
DETAIL = 6.0  # 挂孔、斜接线


def arc(cx, cy, rx, ry, a0, a1, n):
    return [(cx + rx * math.cos(a0 + (a1 - a0) * i / n), cy + ry * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def rrect(x0, y0, x1, y1, r, n=16):
    pts = []
    pts += arc(x1 - r, y0 + r, r, r, -math.pi / 2, 0, n)
    pts += arc(x1 - r, y1 - r, r, r, 0, math.pi / 2, n)
    pts += arc(x0 + r, y1 - r, r, r, math.pi / 2, math.pi, n)
    pts += arc(x0 + r, y0 + r, r, r, math.pi, 1.5 * math.pi, n)
    return pts + [pts[0]]


def circle(cx, cy, r, n=160):
    return arc(cx, cy, r, r, 0, 2 * math.pi, n)


def stadium(cx, cy, w, h, n=24):
    r = h / 2
    return rrect(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, r, n)


def drop(cx, top_cy, top_r, bottom_cy, bottom_r, n=200):
    """两圆的外包络（上小下大的水滴形）。y 轴向下：右侧公切点的外法线角为 -t，左侧为 pi + t，
    sin t = (下圆半径 - 上圆半径) / 圆心距。轮廓：上圆从右切点经顶部到左切点，左切线，下圆经底部回到右切点。"""
    t = math.asin((bottom_r - top_r) / (bottom_cy - top_cy))
    pts = arc(cx, top_cy, top_r, top_r, -t, -math.pi + t, n // 4)
    pts += arc(cx, bottom_cy, bottom_r, bottom_r, math.pi + t, -t, n)
    return pts + [pts[0]]


def arch_body(cx, top, bottom, hw, arch_h, r, n=48):
    """拱形顶的竖向牌子：上沿是半椭圆（高 arch_h），下面两角圆角 r"""
    cy = top + arch_h
    pts = arc(cx, cy, hw, arch_h, math.pi, 2 * math.pi, n)          # 左 → 顶 → 右
    pts += arc(cx + hw - r, bottom - r, r, r, 0, math.pi / 2, 12)    # 右下角
    pts += arc(cx - hw + r, bottom - r, r, r, math.pi / 2, math.pi, 12)  # 左下角
    return pts + [pts[0]]


class Canvas:
    def __init__(self):
        self.cov = [0.0] * (SIZE * SIZE)

    def stroke(self, pts, width):
        half = width / 2
        dist = {}
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            minx = int(max(0, math.floor(min(x0, x1) - half - 1)))
            maxx = int(min(SIZE - 1, math.ceil(max(x0, x1) + half + 1)))
            miny = int(max(0, math.floor(min(y0, y1) - half - 1)))
            maxy = int(min(SIZE - 1, math.ceil(max(y0, y1) + half + 1)))
            dx, dy = x1 - x0, y1 - y0
            ll = dx * dx + dy * dy or 1e-9
            for py in range(miny, maxy + 1):
                for px in range(minx, maxx + 1):
                    qx, qy = px + 0.5 - x0, py + 0.5 - y0
                    u = max(0.0, min(1.0, (qx * dx + qy * dy) / ll))
                    ex, ey = qx - u * dx, qy - u * dy
                    d = math.sqrt(ex * ex + ey * ey)
                    k = py * SIZE + px
                    if d < dist.get(k, 1e9):
                        dist[k] = d
        for k, d in dist.items():
            c = max(0.0, min(1.0, half - d + 0.5))
            if c > self.cov[k]:
                self.cov[k] = c

    def save(self, path):
        raw = bytearray()
        for y in range(SIZE):
            raw.append(0)
            for x in range(SIZE):
                a = round(self.cov[y * SIZE + x] * OPACITY * 255)
                raw += bytes(COLOR) + bytes([a]) if a else b'\x00\x00\x00\x00'
        def chunk(t, b):
            return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
        png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0)) \
            + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b'')
        with open(path, 'wb') as f:
            f.write(png)


def ec370():
    c = Canvas()
    cx, top, bottom = 96, 6, 186
    k = (bottom - top) / 106.0                     # 按旧线稿比例（高 106、半宽 36、拱高 22）
    hw, arch_h = 36 * k, 22 * k
    c.stroke(arch_body(cx, top, bottom, hw, arch_h, 22), OUTER)          # 下角圆角同 icon-device 外框
    c.stroke(stadium(cx, top + 10.5 * k, 30, 13), DETAIL)                 # 挂孔
    sw, sh = 52 * k, 73 * k
    scy = top + 60 * k
    c.stroke(rrect(cx - sw / 2, scy - sh / 2, cx + sw / 2, scy + sh / 2, 12), INNER)  # 屏幕
    return c


def eb169():
    c = Canvas()
    cx, top, bottom = 96, 6, 186
    k = (bottom - top) / 109.0                     # 旧线稿：高 109、下圆半径 44、上圆半径 13
    big_r, small_r = 44 * k, 13 * k
    big_cy, small_cy = bottom - big_r, top + small_r
    c.stroke(drop(cx, small_cy, small_r, big_cy, big_r), OUTER)
    c.stroke(stadium(cx, small_cy - 1, 26, 11), DETAIL)                     # 挂孔
    c.stroke(circle(cx, big_cy - 3, 44), INNER)                             # 圆屏
    return c


def wifi(scale):
    c = Canvas()
    h = 180 * scale
    w = h * 0.83                                   # 13 寸框正面线稿外框宽高比
    x0, y0 = 96 - w / 2, 96 - h / 2
    x1, y1 = 96 + w / 2, 96 + h / 2
    inset = h * 0.137                              # 边框约占高度 13.7%
    ix0, iy0, ix1, iy1 = x0 + inset, y0 + inset, x1 - inset, y1 - inset
    ro, ri = 14, 4                                 # 外框圆角放大到新版风格，开口只微圆
    c.stroke(rrect(x0, y0, x1, y1, ro), OUTER)
    c.stroke(rrect(ix0, iy0, ix1, iy1, ri), INNER)
    # 斜接线：从外框圆角弧的 45° 点连到开口的角
    k = ro * (1 - math.sqrt(0.5))
    j = ri * (1 - math.sqrt(0.5))
    for sx, sy, ox, oy, qx, qy in [(1, 1, x0, y0, ix0, iy0), (-1, 1, x1, y0, ix1, iy0), (-1, -1, x1, y1, ix1, iy1), (1, -1, x0, y1, ix0, iy1)]:
        c.stroke([(ox + sx * k, oy + sy * k), (qx + sx * j, qy + sy * j)], DETAIL)
    return c


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'images')
    jobs = {
        'home-device-rectangle-thumb.png': ec370,
        'home-device-circle-thumb.png': eb169,
        'home-device-wifi-large-thumb.png': lambda: wifi(1.0),
        'home-device-wifi-medium-thumb.png': lambda: wifi(0.86),
        'home-device-wifi-small-thumb.png': lambda: wifi(0.72),
    }
    for name, make in jobs.items():
        make().save(os.path.join(out, name))
        print('wrote', name)
