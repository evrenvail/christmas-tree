// 编排页：一行一个素材，调整播放顺序、改章节和说明文字。
// 顺序沿用 Controls._applyOrder（挂件顺序 = 播放顺序）；文字改动存在 localStorage，加载时覆盖默认值。
const ORDER_KEY = 'galaxy-photo-order';
export const TEXT_KEY = 'galaxy-photo-text';

export function loadTextOverrides() {
  try { return JSON.parse(localStorage.getItem(TEXT_KEY)) || {}; } catch { return {}; }
}

export class Arrange {
  constructor({ experience, controls }) {
    this.wall = experience.photoWall;
    this.controls = controls;

    const root = document.createElement('div');
    root.className = 'arrange hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '编排顺序与文字');
    root.innerHTML = `
      <header class="arrange-head">
        <div>
          <strong>编排顺序与文字</strong>
          <p>从上到下就是播放顺序。拖动整行或用箭头调整；「章节」一变，放映时会打出章节大字；「说明」是照片旁的那行字；点亮 ✦ 的照片会用在烟花里。</p>
        </div>
        <div class="arrange-actions">
          <span class="arrange-fw-count"></span>
          <button class="tool-btn" type="button" data-act="reset" title="恢复默认推荐的顺序和文字">恢复默认推荐</button>
          <button class="tool-btn active" type="button" data-act="close">完成</button>
        </div>
      </header>
      <ol class="arrange-list"></ol>`;
    document.body.append(root);
    this.root = root;
    this.list = root.querySelector('.arrange-list');

    // 在输入框里打字时别触发全局快捷键（M 静音、空格等）；Esc 关闭
    root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
    });
    root.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'close') this.close();
      else if (act === 'reset' && confirm('恢复默认推荐的顺序和文字？你在这里做的调整会丢失。')) {
        localStorage.removeItem(ORDER_KEY);
        localStorage.removeItem(TEXT_KEY);
        location.reload(); // ponytail: 重新加载最省事，默认值本来就由加载流程给出
      }
    });
  }

  open() {
    this.render();
    this.root.classList.remove('hidden');
  }

  close() {
    this.root.classList.add('hidden');
  }

  _move(id, toIndex) {
    const ids = this.wall.items.map((it) => it.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, toIndex)), 0, id);
    this.controls._applyOrder(ids);
    this.render();
    this.list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  _saveText(item, field, value) {
    item[field] = value;
    const all = loadTextOverrides();
    all[item.id] = { name: item.name || '', chapter: item.chapter || '', firework: Boolean(item.firework) };
    this._count();
    try { localStorage.setItem(TEXT_KEY, JSON.stringify(all)); } catch { /* 隐私模式下只在本次生效 */ }
  }

  _count() {
    const n = this.wall.items.filter((it) => it.firework).length;
    this.root.querySelector('.arrange-fw-count').textContent = n
      ? `烟花用 ${n} 张`
      : '烟花未选，默认用前 9 张';
  }

  render() {
    const { items } = this.wall;
    this._count();
    this.list.replaceChildren(...items.map((item, i) => {
      const row = document.createElement('li');
      row.className = 'arrange-row';
      row.dataset.id = item.id;
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        // 在输入框里拖动是选文字，不是拖行
        if (e.target.closest?.('input')) return e.preventDefault();
        this._dragId = item.id;
      });
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        if (this._dragId && this._dragId !== item.id) this._move(this._dragId, i);
      });

      const num = Object.assign(document.createElement('span'), { className: 'arrange-num', textContent: String(i + 1).padStart(2, '0') });
      const thumb = document.createElement('span');
      thumb.className = `arrange-thumb${item.videoUrl ? ' is-video' : ''}`;
      thumb.append(Object.assign(document.createElement('img'), { src: item.dataUrl, alt: '', loading: 'lazy', draggable: false }));

      const field = (key, placeholder, cls) => {
        const input = Object.assign(document.createElement('input'), {
          className: `blessing-input ${cls}`, value: item[key] || '', placeholder, maxLength: 40,
        });
        input.setAttribute('aria-label', `第 ${i + 1} 个：${placeholder}`);
        input.addEventListener('input', () => this._saveText(item, key, input.value.trim()));
        return input;
      };
      const btn = (label, title, to, disabled) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'arrange-move', textContent: label, title, disabled });
        b.setAttribute('aria-label', title);
        b.addEventListener('click', () => this._move(item.id, to));
        return b;
      };
      // 烟花标记：点亮的照片会在烟花那一幕里炸开
      const fw = Object.assign(document.createElement('button'), {
        type: 'button', className: 'arrange-move arrange-fw', textContent: '✦', title: '烟花里用这张',
      });
      const paint = () => fw.setAttribute('aria-pressed', String(Boolean(item.firework)));
      paint();
      fw.setAttribute('aria-label', `第 ${i + 1} 个：烟花里用这张`);
      fw.addEventListener('click', () => {
        this._saveText(item, 'firework', !item.firework);
        paint();
      });
      row.append(
        num, thumb,
        field('chapter', '章节', 'arrange-chapter'),
        field('name', item.videoUrl ? '视频说明' : '照片说明', 'arrange-name'),
        fw,
        btn('↑', '上移', i - 1, i === 0),
        btn('↓', '下移', i + 1, i === items.length - 1),
      );
      return row;
    }));
  }
}
