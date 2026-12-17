// 一键播放「年度回忆」：把开场生长动画、祝福语、照片 / 视频放映、烟花和片尾串成一条流程。
// 每一幕都只是调用已有功能再等它结束，所以单独使用那些功能时行为不变。
const STORAGE_KEY = 'galaxy-show';
const FIREWORK_PHOTOS = 9; // 烟花秀只取前几张，全年几百张逐张放烟花太久

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Show {
  constructor({ experience, controls, slideshow, sound, arrange }) {
    Object.assign(this, { experience, controls, slideshow, sound, arrange });
    this.running = false;
    this.runId = 0;
    const year = new Date().getFullYear();
    this.opts = {
      title: `${year} · 我们的一年`,
      ending: `你好，${year + 1}`,
      intro: true,
      blessing: true,
      memories: true,
      fireworks: true,
    };
    try { Object.assign(this.opts, JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch { /* 用默认值 */ }

    const modal = document.createElement('div');
    modal.className = 'photo-modal hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'show-modal-title');
    modal.innerHTML = `
      <div class="photo-modal-card show-modal-card">
        <div class="photo-modal-header">
          <strong id="show-modal-title">一键播放 · 年度回忆</strong>
          <button class="cam-close" type="button" data-act="close" aria-label="关闭">×</button>
        </div>
        <p class="photo-modal-tip show-stats"></p>
        <label class="blessing-field"><span>片头标题</span>
          <input class="blessing-input" data-opt="title" type="text" maxlength="30" /></label>
        <label class="blessing-field"><span>片尾寄语</span>
          <input class="blessing-input" data-opt="ending" type="text" maxlength="30" /></label>
        <ol class="show-steps">
          <li><label><input type="checkbox" data-opt="intro" /><b>开场</b><span>圣诞树重新生长，打出片头标题和年度统计</span></label></li>
          <li><label><input type="checkbox" data-opt="blessing" /><b>祝福</b><span>逐字写出祝福语（在「祝福」里编辑）</span></label></li>
          <li><label><input type="checkbox" data-opt="memories" /><b>回忆</b><span>照片和视频按顺序从树上飞出，换月份时打出章节标题</span></label></li>
          <li><label><input type="checkbox" data-opt="fireworks" /><b>烟花</b><span>3 · 2 · 1 倒计时，照片化作烟花，最后打出片尾寄语</span></label></li>
        </ol>
        <div class="photo-modal-actions">
          <button class="tool-btn active" type="button" data-act="start">开始播放</button>
          <button class="tool-btn" type="button" data-act="arrange">编排顺序与文字</button>
          <button class="tool-btn" type="button" data-act="photos">上传 / 管理素材</button>
        </div>
        <p class="photo-modal-tip">播放中按 Esc 或点左上角「退出播放」随时退出；建议先按 F 进入全屏。</p>
      </div>`;
    const card = document.createElement('div');
    card.className = 'show-card';
    card.setAttribute('aria-live', 'polite');
    card.innerHTML = '<h2></h2><p></p>';
    const exit = document.createElement('button');
    exit.className = 'show-exit';
    exit.type = 'button';
    exit.textContent = '退出播放';
    document.body.append(modal, card, exit);
    Object.assign(this, { modal, card });

    for (const input of modal.querySelectorAll('[data-opt]')) {
      const key = input.dataset.opt;
      if (input.type === 'checkbox') input.checked = Boolean(this.opts[key]);
      else input.value = this.opts[key];
      input.addEventListener('input', () => {
        this.opts[key] = input.type === 'checkbox' ? input.checked : input.value.trim();
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.opts)); } catch { /* 隐私模式下忽略 */ }
      });
    }
    modal.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (e.target === modal || act === 'close') this.closeModal();
      else if (act === 'start') this.play();
      else if (act === 'arrange') {
        this.closeModal();
        this.arrange.open();
      } else if (act === 'photos') {
        this.closeModal();
        controls.openPhotoModal();
      }
    });
    exit.addEventListener('click', () => this.cancel());
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!modal.classList.contains('hidden')) {
        e.stopImmediatePropagation();
        this.closeModal();
      } else if (this.running && !slideshow.open) {
        // 放映那一幕里的 Esc 由 Slideshow 处理，它停下后这里会当作整场取消
        e.stopImmediatePropagation();
        this.cancel();
      }
    }, true);
  }

  openModal() {
    const items = this.experience.photoWall.items;
    const videos = items.filter((it) => it.videoUrl).length;
    const months = new Set(items.filter((it) => it.takenAt).map((it) => new Date(it.takenAt).getMonth())).size;
    this.modal.querySelector('.show-stats').textContent = items.length
      ? this._stats(items.length, videos, months)
      : '还没有照片或视频，先去「上传 / 管理素材」里上传。';
    this.modal.classList.remove('hidden');
  }

  closeModal() {
    this.modal.classList.add('hidden');
  }

  _stats(count, videos, months) {
    return [`${count} 个瞬间`, videos && `${videos} 段视频`, months > 1 && `跨越 ${months} 个月`].filter(Boolean).join(' · ');
  }

  cancel() {
    this.runId++; // 让正在等待的那一幕在下一次检查时退出
  }

  async play() {
    if (this.running) return;
    const { experience, controls, slideshow, sound, opts } = this;
    const runId = ++this.runId;
    const alive = () => {
      if (runId !== this.runId) throw new Error('cancelled');
    };
    const wait = async (ms) => {
      for (let left = ms; left > 0; left -= 150) {
        await sleep(Math.min(150, left));
        alive();
      }
    };
    const until = async (done, timeoutMs) => {
      for (let waited = 0; !done() && waited < timeoutMs; waited += 150) await wait(150);
    };
    const showCard = async (title, sub, ms) => {
      this.card.querySelector('h2').textContent = title;
      this.card.querySelector('p').textContent = sub;
      this.card.classList.add('is-on');
      try {
        await wait(ms);
      } finally {
        this.card.classList.remove('is-on');
      }
      await wait(900);
    };

    this.running = true;
    this.closeModal();
    controls.closePhotoModal();
    controls.setToolbarHidden(true);
    document.body.classList.add('show-playing');
    sound?.unlock({ fromGesture: true }); // 由「开始播放」的点击触发，可以解锁音乐
    const items = experience.photoWall.items;
    const videos = items.filter((it) => it.videoUrl).length;
    const months = new Set(items.filter((it) => it.takenAt).map((it) => new Date(it.takenAt).getMonth())).size;

    try {
      // 第一幕：开场。重播生长动画；动画结束时场景会自动开始写祝福语
      if (opts.intro) {
        experience.replayIntro();
        controls.syncModeUI();
        await showCard(opts.title, this._stats(items.length, videos, months), 4200);
        await until(() => experience.introCompleted, 20000);
        await wait(300);
      } else {
        experience.setMode('TREE');
        controls.syncModeUI();
      }

      // 第二幕：祝福语
      if (opts.blessing) {
        if (!opts.intro) controls.playIntroPoetry();
        await wait(500);
        await until(() => !controls.openingPlaying, 90000);
      } else {
        controls.cancelIntroPoetry();
      }

      // 第三幕：回忆放映（每个只放一遍）
      if (opts.memories && items.length) {
        const result = await slideshow.start({ once: true });
        alive();
        if (result !== 'finished') throw new Error('cancelled');
        await wait(1200);
      }

      // 第四幕：烟花 + 片尾
      if (opts.fireworks) {
        controls.startFireworks(FIREWORK_PHOTOS);
        const busy = () => experience.photoFireworks.playing || experience.fireworkCountdown || controls.plainFireworksActive;
        await wait(600);
        // 烟花最后几秒叠上片尾寄语
        await until(() => !busy(), 240000);
      }
      if (opts.ending) await showCard(opts.ending, 'Merry Christmas & Happy New Year', 6000);
    } catch (err) {
      if (err.message !== 'cancelled') throw err;
    } finally {
      this.running = false;
      this.runId++;
      slideshow.stop();
      experience.photoFireworks.stop();
      experience.cancelCountdown();
      // 烟花会把树炸散，收尾时聚回树形，别停在一片散开的星云上
      experience.setMode('TREE');
      controls.syncModeUI();
      this.card.classList.remove('is-on');
      document.body.classList.remove('show-playing');
      controls.setToolbarHidden(false);
    }
  }
}
