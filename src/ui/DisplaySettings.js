// 显示设置：清晰度、粒子密度、菜单大小都交给用户，「自动」才走按设备猜的默认值。
const KEY = 'galaxy-display';
const FIELDS = ['quality', 'res', 'density', 'uiZoom'];

export function setupDisplaySettings(experience) {
  const dialog = document.getElementById('display-dialog');
  const quality = document.getElementById('select-quality');
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 用默认 */ }

  const apply = () => {
    const v = Object.fromEntries(FIELDS.map(f => [f, dialog.querySelector(`[name="${f}"]`)?.value]));
    v.quality = quality.value;
    if (v.uiZoom === 'auto') document.documentElement.style.removeProperty('--dock-zoom');
    else document.documentElement.style.setProperty('--dock-zoom', v.uiZoom);
    experience.setDisplay({ res: v.res, density: v.density }, v.quality);
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* 隐私模式下忽略 */ }
  };

  for (const f of FIELDS) {
    const el = f === 'quality' ? quality : dialog.querySelector(`[name="${f}"]`);
    if (saved[f] && [...el.options].some(o => o.value === saved[f])) el.value = saved[f];
    el.addEventListener('change', apply);
  }
  // Controls 也监听了画质 select，这里统一接管保存；已保存过才在启动时重建一次
  if (Object.keys(saved).length) apply();
  document.getElementById('btn-display').addEventListener('click', () => dialog.showModal());
}
