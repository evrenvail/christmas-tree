// 画廊：一排可左右滑动的照片/视频卡片。手感 = 分层视差 + 弹簧阻尼：
// 卡片 0.75 倍跟手、文字移动更少、底层光晕不动只换色；松手弹簧归位，到头橡皮筋。

const FOLLOW = 0.75;      // 跟手比例
const SWITCH_AT = 0.3;    // 拖过 30% 切换
const GLIDE = 600;       // 惯性：按松手速度再滑这么多毫秒的距离
const FLICK = 0.0012;     // 快速一甩也切换（index / ms）
const STIFF = 260;        // 弹簧刚度
const DAMP = 22;          // 阻尼（约 5% 过冲）

/** 越界距离 o（单位：张）→ 实际位移，起步约 0.2 倍，越拖越拖不动。 */
export const rubberBand = (o) => 0.35 * (1 - Math.exp(-0.6 * o));

/** 拖动中的位置：范围内原样，越界部分走橡皮筋。 */
export function dragPos(raw, count) {
  const max = count - 1;
  if (raw < 0) return -rubberBand(-raw);
  if (raw > max) return max + rubberBand(raw - max);
  return raw;
}

/** 松手后该停在哪一张：甩得越快滑得越远（惯性），慢拖则按 30% 阈值只切一张。 */
export function releaseTarget(from, pos, velocity, count) {
  let target = from;
  if (Math.abs(velocity) > FLICK) {
    // 按松手速度往前推算 GLIDE 毫秒的距离，至少切一张
    const glide = Math.round(pos + velocity * GLIDE);
    target = velocity > 0 ? Math.max(from + 1, glide) : Math.min(from - 1, glide);
  } else if (Math.abs(pos - from) > SWITCH_AT) {
    target = from + Math.sign(pos - from);
  }
  return Math.min(count - 1, Math.max(0, target));
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Gallery {
  constructor({ experience, onVideo = () => {}, onEmpty = () => {} }) {
    this.experience = experience;
    this.onVideo = onVideo;
    this.onEmpty = onEmpty;
    this.pos = 0;
    this.vel = 0;
    this.index = 0;
    this.zoomed = false;

    const root = this.root = document.createElement('div');
    root.className = 'gal hidden';
    root.tabIndex = -1;
    root.innerHTML = `
      <div class="gal-glow"></div><div class="gal-glow"></div>
      <div class="gal-stage"></div>
      <div class="gal-text"><i></i><b></b><span></span></div>
      <div class="gal-bar"><i></i></div>
      <button class="gal-close" type="button" aria-label="关闭">×</button>`;
    document.body.append(root);
    [this.glowA, this.glowB] = root.querySelectorAll('.gal-glow');
    this.stage = root.querySelector('.gal-stage');
    this.text = root.querySelector('.gal-text');
    this.bar = root.querySelector('.gal-bar i');

    root.querySelector('.gal-close').addEventListener('click', () => this.back());
    root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.back();
      else if (e.key === 'ArrowLeft') this.go(this.target - 1);
      else if (e.key === 'ArrowRight') this.go(this.target + 1);
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.setZoom(!this.zoomed); }
    });
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (this.zoomed || Math.abs(d) < 20 || performance.now() < (this._wheelUntil || 0)) return;
      this._wheelUntil = performance.now() + 260;
      this.go(this.target + Math.sign(d));
    }, { passive: false });
    this._bindDrag();
    window.addEventListener('resize', () => { if (this.cards) this._layout(); });
  }

  open() {
    const items = this.experience.photoWall.items;
    if (!items.length) { this.onEmpty(); return; }
    this.stage.textContent = '';
    this.cards = items.map((item, i) => {
      const el = document.createElement('div');
      el.className = `gal-card${item.videoUrl ? ' is-video' : ''}`;
      el.dataset.i = i;
      const img = Object.assign(document.createElement('img'), { alt: item.name || '', draggable: false });
      const card = { el, item, aspect: 4 / 3, color: '60,48,90' };
      img.addEventListener('load', () => {
        card.aspect = clamp(img.naturalWidth / img.naturalHeight, 0.6, 1.8);
        card.color = mainColor(img);
        this._layout();
      });
      img.src = item.dataUrl;
      el.append(img);
      this.stage.append(el);
      return card;
    });
    this.index = clamp(this.index, 0, this.cards.length - 1);
    this.pos = this.target = this.index;
    this.vel = 0;
    this.root.classList.remove('hidden');
    this.root.focus();
    this._layout();
    this._showText(0);
  }

  close() {
    this.setZoom(false);
    cancelAnimationFrame(this._raf);
    this.root.classList.add('hidden');
    this.stage.textContent = '';
    this.cards = null;
  }

  back() {
    if (this.zoomed) this.setZoom(false);
    else this.close();
  }

  go(i) {
    if (!this.cards || this.zoomed) return;
    const target = clamp(i, 0, this.cards.length - 1);
    // 已经在头/尾还往外走：给一下速度，弹簧自己弹回来，提示到头了
    if (target === this.target && i !== target) this.vel = (i - target) * 0.004;
    this._springTo(target);
  }

  setZoom(on) {
    if (!this.cards || on === this.zoomed) return;
    this.zoomed = on;
    this.root.classList.toggle('gal-zoomed', on);
    this.root.classList.add('gal-anim'); // 只在放大/还原这一下用 CSS 过渡，平时逐帧驱动
    clearTimeout(this._animTimer);
    this._animTimer = setTimeout(() => this.root.classList.remove('gal-anim'), 420);
    const card = this.cards[this.index];
    if (on) {
      this.pos = this.index;
      this.vel = 0;
      cancelAnimationFrame(this._raf);
      if (card.item.videoUrl) {
        const video = this.video = Object.assign(document.createElement('video'), {
          src: card.item.videoUrl, controls: true, autoplay: true, playsInline: true, poster: card.item.dataUrl,
        });
        video.addEventListener('ended', () => this.setZoom(false));
        card.el.append(video);
        this.onVideo(true);
      }
    } else if (this.video) {
      this.video.pause();
      this.video.remove();
      this.video = null;
      this.onVideo(false);
    }
    this._render();
  }

  /* ---------- 布局与渲染 ---------- */

  _layout() {
    const H = this.H = this.stage.clientHeight;
    let x = 0;
    this.centers = this.cards.map((card) => {
      card.w = H * card.aspect;
      card.el.style.width = `${card.w}px`;
      const c = x + card.w / 2;
      x += card.w * 0.88 + H * 0.05;
      return c;
    });
    this._render();
  }

  /** 把连续的 pos（可越界）换成像素位置。 */
  _camX(pos) {
    const c = this.centers;
    const max = c.length - 1;
    if (max === 0) return c[0] + (pos) * this.H;
    const i = clamp(Math.floor(pos), 0, max - 1);
    return c[i] + (c[i + 1] - c[i]) * (pos - i);
  }

  _render() {
    const { cards, pos } = this;
    const cam = this._camX(pos);
    const near = clamp(Math.round(pos), 0, cards.length - 1);
    const vw = this.stage.clientWidth;

    cards.forEach((card, i) => {
      const d = i - pos;
      const ad = Math.abs(d);
      const s = card.el.style;
      if (ad > 6 && !this.zoomed) { s.display = 'none'; return; }
      s.display = '';
      if (this.zoomed) {
        const fit = Math.min((window.innerWidth * 0.94) / card.w, (window.innerHeight * 0.92) / this.H);
        const dy = window.innerHeight / 2 - (this.stage.offsetTop + this.H / 2);
        s.transform = i === this.index ? `translate(-50%, ${dy}px) scale(${fit})` : `translate(${(this.centers[i] - cam) - card.w / 2}px, 0) scale(0.8)`;
        s.opacity = i === this.index ? 1 : 0;
        s.zIndex = i === this.index ? 50 : 0;
        return;
      }
      const t = Math.min(ad, 1);
      // 当前卡片：朝拖动方向微倾、缩到 0.85、淡到 0.3；相邻卡片反过来提前露出
      s.transform = `translate(${this.centers[i] - cam - card.w / 2}px, 0) perspective(1200px) rotateY(${clamp(d, -1, 1) * -16}deg) scale(${1 - 0.15 * t})`;
      s.opacity = Math.max(0.12, 1 - 0.7 * t - 0.09 * Math.max(0, ad - 1));
      s.zIndex = 40 - Math.round(ad * 4);
      s.pointerEvents = Math.abs(this.centers[i] - cam) < vw / 2 + card.w ? '' : 'none';
    });

    // 底层光晕不跟着平移，只在两张的主色之间按进度过渡
    const lo = clamp(Math.floor(pos), 0, cards.length - 1);
    const hi = Math.min(cards.length - 1, lo + 1);
    this.glowA.style.setProperty('--c', cards[lo].color);
    this.glowB.style.setProperty('--c', cards[hi].color);
    this.glowB.style.opacity = clamp(pos - lo, 0, 1);

    // 文字层：比卡片移动得少（视差），离开当前张时淡出
    const off = pos - this.index;
    if (!this._textIn) {
      this.text.style.transform = `translateX(${-off * this.H * 0.35}px)`;
      this.text.style.opacity = clamp(1 - Math.abs(off) * 1.6, 0, 1);
    }
    if (near !== this.index && !this.dragging) {
      const dir = Math.sign(near - this.index);
      this.index = near;
      this._showText(dir);
    }
  }

  _showText(dir) {
    const { item } = this.cards[this.index];
    const [chapter, name, count] = this.text.children;
    chapter.textContent = item.chapter || '';
    name.textContent = item.name || (item.videoUrl ? '视频' : '');
    count.textContent = `${String(this.index + 1).padStart(2, '0')} / ${String(this.cards.length).padStart(2, '0')}`;
    this.bar.style.width = `${((this.index + 1) / this.cards.length) * 100}%`;
    // 文字比卡片晚 50ms 入场，逐行再错开一点
    this.text.style.transform = '';
    this.text.style.opacity = '';
    this.text.style.setProperty('--from', `${dir * 46}px`);
    this.text.classList.remove('gal-text-in');
    void this.text.offsetWidth;
    this.text.classList.add('gal-text-in');
    this._textIn = true;
    clearTimeout(this._textTimer);
    this._textTimer = setTimeout(() => { this._textIn = false; }, 520);
  }

  _springTo(target) {
    this.target = target;
    cancelAnimationFrame(this._raf);
    let last = performance.now();
    const step = (now) => {
      // ponytail: 半隐式欧拉积分够用；掉帧时把步长限制在 32ms 防止发散
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const v = this.vel * 1000; // index / s
      // 远距离滑行用临界阻尼，否则过冲会按距离放大；只在最后一张内保留轻微回弹
      const damp = Math.abs(this.pos - this.target) > 1 ? 32 : DAMP;
      const a = -STIFF * (this.pos - this.target) - damp * v;
      const nv = v + a * dt;
      this.pos += nv * dt;
      this.vel = nv / 1000;
      if (Math.abs(this.pos - this.target) < 0.0015 && Math.abs(nv) < 0.02) {
        this.pos = this.target;
        this.vel = 0;
        this._render();
        return;
      }
      this._render();
      this._raf = requestAnimationFrame(step);
    };
    this._raf = requestAnimationFrame(step);
  }

  /* ---------- 拖拽 ---------- */

  _bindDrag() {
    const stage = this.root;
    let start = null;
    stage.addEventListener('pointerdown', (e) => {
      if (!this.cards || e.target.closest('.gal-close, video') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      cancelAnimationFrame(this._raf);
      start = { x: e.clientX, y: e.clientY, t: performance.now(), pos: this.pos, from: this.index, moved: 0, lastX: e.clientX, lastT: performance.now(), v: 0, target: e.target };
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      start.moved = Math.max(start.moved, Math.abs(dx), Math.abs(e.clientY - start.y));
      if (this.zoomed || start.moved < 6) return;
      this.dragging = true;
      const i = clamp(start.from, 0, this.cards.length - 2);
      const slot = this.cards.length > 1 ? this.centers[i + 1] - this.centers[i] : this.H;
      this.pos = dragPos(start.pos - (dx * FOLLOW) / slot, this.cards.length);
      const now = performance.now();
      if (now > start.lastT) {
        const v = -((e.clientX - start.lastX) * FOLLOW) / slot / (now - start.lastT);
        start.v = start.v * 0.6 + v * 0.4;
        start.lastX = e.clientX;
        start.lastT = now;
      }
      this._render();
    });
    const end = (e) => {
      if (!start) return;
      const s = start;
      start = null;
      const wasDrag = this.dragging;
      this.dragging = false;
      if (!wasDrag) {
        if (e.type === 'pointercancel') return;
        // 点击：点当前张放大/还原，点旁边的滑过去，点空白处还原
        const el = s.target.closest?.('.gal-card');
        if (this.zoomed) this.setZoom(false);
        else if (!el) this._springTo(this.index);
        else if (Number(el.dataset.i) === this.index) this.setZoom(true);
        else this._springTo(Number(el.dataset.i));
        return;
      }
      const stale = performance.now() - s.lastT > 90; // 停住再松手不算甩
      this.vel = stale ? 0 : s.v;
      this._springTo(releaseTarget(s.from, this.pos, this.vel, this.cards.length));
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  }
}

/** 取图片主色（缩到 1 像素取平均），用作背景光晕。 */
function mainColor(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `${r},${g},${b}`;
  } catch {
    return '60,48,90'; // 跨域图片读不了像素，用默认紫
  }
}
