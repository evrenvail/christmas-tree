// 默认示例照片：没有上传任何照片时，用画布现画 20 张圣诞小卡挂到树上。
// ponytail: 用 emoji + 光斑背景代替真实图片，不占仓库体积也没有版权问题；想要真照片直接上传即可。
const CARDS = [
  ['🎄', '#0f3d2e', '#1f7a4d'], ['🎁', '#5c1220', '#c0392b'], ['⛄', '#16324f', '#4a90c2'],
  ['🦌', '#3b2414', '#a8672e'], ['🎅', '#641220', '#e63946'], ['🔔', '#4a3508', '#d4a017'],
  ['🕯️', '#2b1a10', '#b5651d'], ['🧦', '#4a1525', '#d1495b'], ['🍪', '#3e2a18', '#c58b4e'],
  ['❄️', '#0b2545', '#5fa8d3'], ['🌟', '#2d1b4e', '#8e6bbf'], ['🧣', '#14342b', '#3a9d7e'],
  ['🛷', '#1b2a49', '#6c8ed4'], ['☕', '#2f1b12', '#9c6644'], ['🏔️', '#102a43', '#829ab1'],
  ['🌙', '#0d1b3e', '#3f5fa8'], ['🍰', '#4a1942', '#c9659a'], ['🎶', '#1f1147', '#7353ba'],
  ['🧤', '#0e3b43', '#2a9d8f'], ['💝', '#4d0f2a', '#e05780'],
];

// 固定种子的伪随机，保证每次刷新画出来的卡片一致
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

export function createDemoPhotos(size = 512) {
  return CARDS.map(([emoji, dark, light], i) => {
    const c = document.createElement('canvas');
    // 横图、竖图、方图轮流出现，方便看不同比例的相框效果
    const [w, h] = [[size, size * 0.75], [size * 0.75, size], [size, size]][i % 3];
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const rand = rng(i * 97 + 13);

    const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, size * 0.05, w * 0.5, h * 0.5, size * 0.75);
    bg.addColorStop(0, light);
    bg.addColorStop(1, dark);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 暖色光斑
    ctx.globalCompositeOperation = 'screen';
    for (let k = 0; k < 16; k++) {
      const x = rand() * w;
      const y = rand() * h;
      const r = size * (0.04 + rand() * 0.1);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255, 226, 170, ${0.1 + rand() * 0.22})`);
      g.addColorStop(0.7, 'rgba(255, 226, 170, 0.05)');
      g.addColorStop(1, 'rgba(255, 226, 170, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = 'source-over';

    ctx.font = `${Math.min(w, h) * 0.52}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = size * 0.05;
    ctx.shadowOffsetY = size * 0.02;
    ctx.fillText(emoji, w * 0.5, h * 0.53);
    ctx.shadowColor = 'transparent';

    // 前景飘雪
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (let k = 0; k < 34; k++) {
      ctx.globalAlpha = 0.25 + rand() * 0.6;
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * h, size * (0.003 + rand() * 0.008), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 日期均匀铺满今年 1–12 月，用来演示按月份分章节
    const takenAt = new Date(new Date().getFullYear(), Math.floor((i * 12) / CARDS.length), 3 + i).getTime();
    return { id: `demo-${i}`, dataUrl: c.toDataURL('image/jpeg', 0.9), takenAt, name: '' };
  });
}
