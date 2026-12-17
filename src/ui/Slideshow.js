// 照片 / 视频放映：不另开页面，直接驱动 3D 场景——挂件从树上（或星云画廊）飞出放大，
// 照片停留几秒、视频播完，再挂回原位换下一个。这里只负责节奏、字幕和底部控制条。
const SCENES = [['tree', '挂在树上'], ['nebula', '星云画廊']];
const STYLES = [
  ['random', '随机'], ['flip', '翻转'], ['tumble', '翻滚'], ['spin', '旋入'],
  ['swing', '摇摆'], ['pop', '弹出'], ['glide', '飘出'],
];
const SPEEDS = [3, 5, 8];
const STORAGE_KEY = 'galaxy-slideshow-v2';
const MONTHS_EN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
// 相机 / 手机默认文件名（IMG_1234、微信图片_2026…）不值得当说明文字显示
const AUTO_NAME = /^(img|dsc|pxl|vid|mvimg|wx|mmexport|screenshot|photo|image|video|微信|截屏|屏幕)|^[\d\s_\-.]+$/i;

const ICON = {
  prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path class="ss-i-play" d="M8 5.5v13l11-6.5z"/><path class="ss-i-pause" d="M8 5v14M16 5v14"/></svg>',
};
const chips = (list, key) => list
  .map(([id, label]) => `<button class="ss-chip" type="button" data-${key}="${id}">${label}</button>`).join('');

export class Slideshow {
  constructor({ experience, onEmpty = () => {}, onVideo = () => {} }) {
    this.experience = experience;
    this.onEmpty = onEmpty;
    this.onVideo = onVideo; // (playing) => 压低 / 恢复背景音乐
    this.order = [];
    this.pos = 0;
    this.open = false;
    this.paused = false;
    this.driving = false;
    this.once = false;
    this.onVideoItem = false;
    this.lastMonth = null;
    this._resolve = null;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { /* 用默认值 */ }
    this.opts = {
      scene: SCENES.some(([id]) => id === saved.scene) ? saved.scene : 'tree',
      style: STYLES.some(([id]) => id === saved.style) ? saved.style : 'random',
      sec: SPEEDS.includes(saved.sec) ? saved.sec : 5,
      shuffle: Boolean(saved.shuffle),
    };

    const root = document.createElement('div');
    root.className = 'ss hidden';
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', '照片放映控制');
    root.innerHTML = `
      <div class="ss-progress"><i></i></div>
      <div class="ss-row">
        <span class="ss-count"><b>01</b><i>/ 01</i></span>
        <div class="ss-group">
          <button class="ss-icon" type="button" data-act="prev" aria-label="上一张 (←)" title="上一张 (←)">${ICON.prev}</button>
          <button class="ss-icon ss-play" type="button" data-act="toggle" aria-label="暂停或继续 (Space)" title="暂停 / 继续 (Space)">${ICON.play}</button>
          <button class="ss-icon" type="button" data-act="next" aria-label="下一张 (→)" title="下一张 (→)">${ICON.next}</button>
        </div>
        <div class="ss-group ss-sep" aria-label="放映场景">${chips(SCENES, 'scene')}</div>
        <div class="ss-group ss-sep" aria-label="出场动效">${chips(STYLES, 'style')}</div>
        <div class="ss-group ss-sep" aria-label="顺序与停留时长">
          <button class="ss-chip" type="button" data-shuffle="1">乱序</button>
          ${chips(SPEEDS.map((s) => [s, `${s}s`]), 'sec')}
        </div>
        <button class="ss-icon" type="button" data-act="close" aria-label="退出放映 (Esc)" title="退出放映 (Esc)">×</button>
      </div>`;
    // 画面上的字幕：换月份时的章节标题 + 每张的日期 / 说明
    // 两者装在一个文字区里：照片在哪一侧放大，文字区就排到树的另一侧（见 onFocusSide）
    const chapter = document.createElement('div');
    chapter.className = 'ss-chapter';
    chapter.setAttribute('aria-hidden', 'true');
    const caption = document.createElement('div');
    caption.className = 'ss-caption';
    const text = document.createElement('div');
    text.className = 'ss-text hidden';
    text.append(chapter, caption);
    document.body.append(text, root);
    this.text = text;
    this.root = root;
    this.chapter = chapter;
    this.caption = caption;
    this.progress = root.querySelector('.ss-progress');
    this.count = root.querySelector('.ss-count');

    root.addEventListener('click', (e) => {
      const d = e.target.closest('button')?.dataset;
      if (!d) return;
      if (d.act === 'prev') this.step(-1);
      else if (d.act === 'next') this.step(1);
      else if (d.act === 'toggle') this.setPaused(!this.paused);
      else if (d.act === 'close') this.stop();
      else if (d.scene) this.setOption('scene', d.scene);
      else if (d.style) this.setOption('style', d.style);
      else if (d.sec) this.setOption('sec', Number(d.sec));
      else if (d.shuffle) this.setOption('shuffle', !this.opts.shuffle);
    });
    // 进度条走完即换下一张：暂停 = 暂停动画，无需另外维护计时器。视频由「播完」事件推进
    this.progress.addEventListener('animationend', () => {
      if (!this.onVideoItem) this.step(1);
    });

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!this.open) {
        const el = document.activeElement;
        const typing = el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
        if (e.key.toLowerCase() === 'p' && !typing && !document.querySelector('dialog[open]')) this.start();
        return;
      }
      const act = { ArrowLeft: () => this.step(-1), ArrowRight: () => this.step(1), Escape: () => this.stop() }[e.key]
        || (e.code === 'Space' ? () => this.setPaused(!this.paused) : null);
      if (!act) return; // 其余快捷键（切歌、静音、全屏…）照常交给场景
      e.stopImmediatePropagation();
      e.preventDefault();
      act();
    }, true);

    const wall = experience.photoWall;
    wall.onFocusSide = (id, side) => {
      if (this.open) this.text.dataset.side = side;
    };
    wall.onVideoPlay = (id, video) => {
      if (!this.open || this.current?.id !== id) return;
      this.onVideo(true);
      if (this.paused) video.pause();
      else this._restartProgress(Math.max(0.5, (video.duration || 5) - video.currentTime));
    };
    wall.onVideoEnded = (id) => {
      if (!this.open || this.current?.id !== id) return false;
      this.step(1);
      return true;
    };

    this._syncChips();
    // 点击挂件直接放大时也用同一种动效设置
    wall.focusStyle = this.opts.style;
  }

  get items() {
    return this.experience.photoWall.items;
  }

  get current() {
    return this.items[this.order[this.pos]];
  }

  // 一键播放（once）讲的是一年的先后，始终按编排顺序，不理会「乱序」开关
  get shuffled() {
    return this.opts.shuffle && !this.once;
  }

  // once: 每个挂件只放一遍，放完自动结束。返回的 Promise 在放映结束时给出 'finished' 或 'stopped'
  start({ startId, once = false } = {}) {
    if (!this.items.length) {
      this.onEmpty();
      return Promise.resolve('stopped');
    }
    if (this.open) this.stop();
    const { experience } = this;
    if (!experience.photoWall.visible) experience.photoWall.setVisible(true);
    this.open = true;
    this.once = once;
    this.paused = false;
    this.lastMonth = null;
    this._buildOrder(startId);
    this.root.classList.remove('hidden', 'ss-paused');
    this.text.classList.remove('hidden');
    document.body.classList.add('slideshow-open');
    this._show();
    return new Promise((resolve) => { this._resolve = resolve; });
  }

  stop(result = 'stopped') {
    if (!this.open) return;
    this.open = false;
    this.root.classList.add('hidden');
    this.text.classList.add('hidden');
    this.chapter.replaceChildren();
    document.body.classList.remove('slideshow-open');
    this.progress.replaceChildren();
    this.onVideo(false);
    this.experience.exitFocus();
    this._resolve?.(result);
    this._resolve = null;
  }

  // 场景侧的聚焦变化：放映中用户点画布把照片放回去了，就结束放映
  onFocusChange(photoId) {
    if (this.open && !this.driving && !photoId) this.stop();
  }

  step(dir) {
    const n = this.items.length;
    if (!this.open || !n) return this.stop();
    if (this.order.length !== n) this._buildOrder(this.current?.id); // 放映中增删了挂件
    else this.pos += dir;
    if (this.pos >= n && this.once) return this.stop('finished');
    this.pos = (this.pos + n) % n;
    this._show();
  }

  setPaused(paused) {
    this.paused = paused;
    this.root.classList.toggle('ss-paused', paused);
    const video = this.current?.video;
    if (paused) video?.pause();
    else video?.play().catch(() => {});
  }

  setOption(key, value) {
    this.opts[key] = value;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.opts)); } catch { /* 隐私模式下忽略 */ }
    this._syncChips();
    this.experience.photoWall.focusStyle = this.opts.style;
    if (!this.open) return;
    if (key === 'scene') this._show();
    else if (key === 'sec' && !this.onVideoItem) this._restartProgress(this.opts.sec);
    else if (key === 'shuffle') this._buildOrder(this.current?.id);
  }

  // 播放顺序：默认就是挂件顺序（可在照片面板里拖动调整）；乱序时洗牌，保证一轮内不重复
  _buildOrder(startId) {
    const n = this.items.length;
    this.order = Array.from({ length: n }, (_, i) => i);
    if (this.shuffled) {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
    }
    const start = this.items.findIndex((it) => it.id === startId);
    this.pos = start < 0 ? 0 : this.order.indexOf(start);
    if (this.shuffled && start >= 0) {
      // 从指定的那张开始，其余保持洗好的顺序
      [this.order[0], this.order[this.pos]] = [this.order[this.pos], this.order[0]];
      this.pos = 0;
    }
  }

  _syncChips() {
    const { scene, style, sec, shuffle } = this.opts;
    for (const chip of this.root.querySelectorAll('.ss-chip')) {
      const d = chip.dataset;
      const on = d.scene === scene || d.style === style || Number(d.sec) === sec || (d.shuffle && shuffle);
      chip.classList.toggle('active', Boolean(on));
      chip.setAttribute('aria-pressed', String(Boolean(on)));
    }
  }

  _restartProgress(seconds) {
    const bar = document.createElement('i');
    if (seconds) bar.style.animationDuration = `${seconds}s`;
    else bar.style.animation = 'none'; // 视频还在加载，时长未知
    this.progress.replaceChildren(bar);
  }

  _showCaption(item) {
    const date = item.takenAt ? new Date(item.takenAt) : null;
    // 素材自带章节名（如「春」）时用它，否则按拍摄月份分章
    const month = item.chapter || (date ? date.getFullYear() * 12 + date.getMonth() : null);
    // 不是乱序时，章节一变就打出章节标题
    if (month !== null && !this.shuffled && month !== this.lastMonth) {
      const el = document.createElement('div');
      if (item.chapter) el.append(Object.assign(document.createElement('b'), { textContent: item.chapter }));
      else el.innerHTML = `<b>${date.getMonth() + 1}月</b><i>${MONTHS_EN[date.getMonth()]} ${date.getFullYear()}</i>`;
      this.chapter.replaceChildren(el);
    }
    this.lastMonth = month;
    const name = item.name && !AUTO_NAME.test(item.name) ? item.name : '';
    const day = date ? `${date.getMonth() + 1}月${date.getDate()}日` : '';
    // 说明逐字浮现，日期作为小字落在下面；每张的高度略有错落，不总停在同一行
    this.text.style.setProperty('--shift', `${[-7, 0, 7][this.pos % 3]}vh`);
    this.caption.replaceChildren();
    const title = name || day;
    if (title) {
      const el = document.createElement('div');
      const big = document.createElement('b');
      [...title].forEach((ch, i) => {
        const span = document.createElement('span');
        span.textContent = ch;
        span.style.animationDelay = `${0.35 + i * 0.07}s`;
        big.append(span);
      });
      el.append(big);
      if (name && day) el.append(Object.assign(document.createElement('i'), { textContent: day }));
      this.caption.append(el);
    }
  }

  _show() {
    const { experience } = this;
    const item = this.current;
    if (!item) return this.stop();
    const pad = (v) => String(v).padStart(2, '0');
    this.count.innerHTML = `<b>${pad(this.pos + 1)}</b><i>/ ${pad(this.items.length)}</i>`;
    this._showCaption(item);

    this.driving = true;
    const wanted = this.opts.scene === 'nebula' ? 'SCATTER' : 'TREE';
    const current = experience.mode === 'FOCUS' ? experience.modeBeforeFocus : experience.mode;
    if (current !== wanted) experience.setMode(wanted);
    experience.focusPhoto(item.id);
    this.driving = false;

    this.onVideo(false);
    this.onVideoItem = Boolean(item.videoUrl);
    this._restartProgress(this.onVideoItem ? 0 : this.opts.sec);
  }
}
