"""生成新版 UI 风格的设备图（2026-12-18，main-ui）。

风格参照产品给的新版设备图标 icon-device.jpg（56×51，2026-12-22 已由本脚本画的 icon-device.png 取代；设计稿原图是 #FF5D00 纯橙线稿、
透明底，页面上按 59% 不透明度显示）：只有线稿、不垫底块，线宽与它一致，59% 不透明度直接烘进 alpha。
画布 192×192（64pt 显示的 3 倍图），线稿贴满画布的长边，按 aspectFit 显示时与 icon-device 观感一致。

  EF6-370 / EF6-589 / 认不出的 → icon-device.png：3.7 寸正面线稿（2026-12-22，矢量 PDF：外框、横屏、下方长条、
           右下星形按键），288×288，替换原来只有 56×51 的 icon-device.jpg
  EC-370 → home-device-rectangle-thumb.png：拱形顶 + 挂孔 + 竖屏
  EB-169 → home-device-circle-thumb.png：圆屏挂件正面线稿（2026-12-22，矢量 PDF：外壳、椭圆挂孔、圆屏、底部小孔），288×288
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


def arch_body(cx, top, bottom, hw, arch_h, r, n=48):
    """拱形顶的竖向牌子：上沿是半椭圆（高 arch_h），下面两角圆角 r"""
    cy = top + arch_h
    pts = arc(cx, cy, hw, arch_h, math.pi, 2 * math.pi, n)          # 左 → 顶 → 右
    pts += arc(cx + hw - r, bottom - r, r, r, 0, math.pi / 2, 12)    # 右下角
    pts += arc(cx - hw + r, bottom - r, r, r, math.pi / 2, math.pi, 12)  # 左下角
    return pts + [pts[0]]


# 3.7 寸正面线稿 docs/相册新版UI/37front_views.pdf 的矢量轮廓（单位 pt，原点＝外框左上角，y 轴向下）。
# 外框不是普通圆角矩形，按原路径抽稀取点（误差 0.12pt）；屏幕 / 长条 / 按键是圆角矩形，记 x0, y0, x1, y1, r。
EF_OUTER = [
    (145.0, 283.5), (49.0, 283.4), (34.5, 283.2), (25.9, 282.7), (21.7, 282.2), (18.3, 281.6), (15.2, 280.6), (12.5, 279.4),
    (10.0, 277.8), (7.8, 275.8), (5.9, 273.6), (4.4, 271.1), (3.2, 268.4), (2.2, 265.3), (1.5, 261.4), (1.1, 256.8),
    (0.5, 243.7), (0.4, 220.6), (0.4, 68.3), (0.5, 39.8), (0.9, 29.7), (1.4, 23.0), (2.4, 17.7), (3.9, 13.4),
    (5.8, 10.2), (8.2, 7.3), (10.9, 5.1), (14.2, 3.3), (17.5, 2.2), (21.7, 1.3), (26.7, 0.7), (33.4, 0.4),
    (65.6, 0.0), (247.7, 0.2), (259.3, 0.5), (266.5, 1.0), (272.0, 2.0), (276.3, 3.5), (279.6, 5.4), (282.4, 7.9),
    (284.6, 10.6), (286.4, 13.9), (287.6, 17.4), (288.4, 21.4), (288.9, 26.4), (289.3, 33.1), (289.6, 45.5), (289.6, 66.9),
    (289.5, 241.3), (289.2, 252.5), (288.7, 260.0), (287.7, 265.6), (286.1, 270.1), (284.6, 272.9), (282.8, 275.3), (280.6, 277.3),
    (278.2, 279.0), (275.6, 280.3), (272.5, 281.4), (269.1, 282.1), (264.9, 282.7), (256.1, 283.2), (241.0, 283.4), (145.0, 283.5),
]
EF_SCREEN = (33.1, 32.8, 256.9, 182.7, 8.7)
EF_STRIP = (33.1, 204.0, 186.2, 251.0, 11.0)
EF_BUTTON = (210.1, 204.0, 257.2, 251.1, 11.0)


# 圆屏挂件正面线稿 docs/相册新版UI/挂件1217_selected_views.pdf 的外壳轮廓，取法同上（单位 pt，原点＝外框左上角）。
EB_OUTER = [
    (180.3, 46.2), (188.2, 57.0), (196.0, 68.9), (205.9, 84.9), (213.1, 97.4), (217.8, 106.8), (221.8, 115.9), (224.8, 124.5), (227.0, 132.9), (228.7, 142.5),
    (229.5, 152.4), (229.4, 162.3), (228.5, 171.8), (226.8, 181.2), (224.3, 190.1), (220.8, 199.6), (216.2, 209.6), (211.0, 219.4), (204.6, 230.3), (195.9, 244.4),
    (188.1, 256.0), (180.5, 266.5), (173.0, 275.9), (169.4, 279.9), (167.8, 281.2), (166.0, 282.2), (163.0, 283.2), (159.9, 283.5), (70.0, 283.5), (66.5, 283.2),
    (63.3, 282.1), (61.2, 280.8), (59.3, 279.0), (53.8, 272.5), (48.4, 265.7), (38.6, 251.8), (28.2, 235.6), (19.1, 220.2), (12.6, 208.1), (9.8, 202.0),
    (7.6, 196.6), (5.6, 191.2), (4.0, 185.8), (2.7, 180.9), (1.7, 175.7), (0.9, 170.5), (0.4, 165.5), (0.1, 160.2), (0.0, 155.0), (0.2, 149.5),
    (0.7, 144.2), (1.3, 139.2), (2.3, 134.0), (3.4, 129.3), (4.8, 124.2), (8.5, 114.1), (13.3, 103.4), (17.5, 95.5), (22.6, 86.6), (30.0, 74.5),
    (36.2, 64.7), (41.8, 56.5), (47.0, 49.2), (52.4, 42.2), (57.7, 35.8), (63.1, 29.7), (69.0, 23.6), (74.3, 18.6), (79.8, 14.1), (84.7, 10.5),
    (89.8, 7.2), (94.8, 4.6), (99.9, 2.6), (104.8, 1.2), (109.6, 0.3), (114.6, 0.0), (119.3, 0.2), (123.9, 1.0), (128.8, 2.3), (133.5, 4.1),
    (138.4, 6.5), (143.3, 9.4), (148.1, 12.7), (153.2, 16.8), (158.3, 21.4), (163.6, 26.7), (169.4, 32.9), (174.9, 39.4), (180.3, 46.2),
]
EB_SCREEN = (114.7, 157.6, 80.8)               # 圆屏：圆心 x, y, 半径


def star(cx, cy, r, n=16):
    """四角星：四段向内凹的圆弧（圆心在外接正方形的四角），与线稿按键上的星形一致"""
    pts = []
    for i in range(4):
        a = -math.pi / 2 + i * math.pi / 2              # 第 i 个尖角的方向，顺时针走到下一个
        b = a + math.pi / 2
        ox, oy = cx + r * (math.cos(a) + math.cos(b)), cy + r * (math.sin(a) + math.sin(b))
        pts += arc(ox, oy, r, r, b + math.pi, a + math.pi, n)
    return pts + [pts[0]]


class Canvas:
    """坐标一律按 192 画布写；size 是实际输出边长，线宽与坐标同比放大"""

    def __init__(self, size=SIZE):
        self.size = size
        self.cov = [0.0] * (size * size)

    def fill(self, pts, sub=6):
        """实心多边形：每像素 sub×sub 点采样"""
        k = self.size / 192
        pts = [(x * k, y * k) for x, y in pts]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        for py in range(int(min(ys)), int(max(ys)) + 1):
            for px in range(int(min(xs)), int(max(xs)) + 1):
                hit = 0
                for i in range(sub * sub):
                    x, y = px + (i % sub + 0.5) / sub, py + (i // sub + 0.5) / sub
                    inside = False
                    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
                        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
                            inside = not inside
                    hit += inside
                j = py * self.size + px
                self.cov[j] = max(self.cov[j], hit / (sub * sub))

    def stroke(self, pts, width):
        SIZE = self.size
        k = SIZE / 192
        pts = [(x * k, y * k) for x, y in pts]
        half = width * k / 2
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
        SIZE = self.size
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


def ef():
    c = Canvas(288)
    k = 180 / 289.6                                # 外框中线宽 180，与其他几张一样贴满画布长边
    ox, oy = 6, 96 - 283.5 * k / 2

    def box(b):
        return rrect(ox + b[0] * k, oy + b[1] * k, ox + b[2] * k, oy + b[3] * k, b[4] * k)
    c.stroke([(ox + x * k, oy + y * k) for x, y in EF_OUTER], OUTER)
    c.stroke(box(EF_SCREEN), INNER)
    c.stroke(box(EF_STRIP), DETAIL)
    c.stroke(box(EF_BUTTON), DETAIL)
    # 按键里的圆圈与按键边框只差 3pt，缩到图标尺寸会糊成一团，不画；星形放大约 2.3 倍并填实才看得清
    c.fill(star(ox + (EF_BUTTON[0] + EF_BUTTON[2]) / 2 * k, oy + (EF_BUTTON[1] + EF_BUTTON[3]) / 2 * k, 10))
    return c


def eb169():
    c = Canvas(288)
    k = 180 / 283.5                                # 外壳中线高 180，贴满画布长边
    ox, oy = 96 - EB_SCREEN[0] * k, 6
    c.stroke([(ox + x * k, oy + y * k) for x, y in EB_OUTER], OUTER)
    c.stroke(circle(96, oy + EB_SCREEN[1] * k, EB_SCREEN[2] * k), INNER)
    # 挂孔和底部小孔照原位原大小画会和外壳描边粘在一起 / 看不清：挂孔略收窄并下移约 9，小孔放大填实
    # 外壳内侧倒角线与外轮廓只差 5pt，缩到图标尺寸会糊成一条，不画
    c.stroke(arc(96, 26, 13, 6.5, 0, 2 * math.pi, 96), DETAIL)
    c.fill(circle(96, 171.5, 3.5, 48))
    return c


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
        'icon-device.png': ef,
        'home-device-rectangle-thumb.png': ec370,
        'home-device-circle-thumb.png': eb169,
        'home-device-wifi-large-thumb.png': lambda: wifi(1.0),
        'home-device-wifi-medium-thumb.png': lambda: wifi(0.86),
        'home-device-wifi-small-thumb.png': lambda: wifi(0.72),
    }
    for name, make in jobs.items():
        make().save(os.path.join(out, name))
        print('wrote', name)
