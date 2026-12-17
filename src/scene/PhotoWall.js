import * as THREE from 'three';
import { helixPoint } from './TreeParticles.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const GOLDEN_ANGLE = 2.399963229728653;
const TURN = Math.PI * 2;
const FLIP_SECONDS = 1.20;
// 照片取下放大时的出场动效；focusStyle 设为 'random' 时每张随机换一种
export const FOCUS_STYLES = ['flip', 'tumble', 'spin', 'swing', 'pop', 'glide'];

/**
 * 3D 照片挂件墙：
 * - 运行在独立的 post-composite photoScene 中，材质 toneMapped = false，
 *   不受粒子 Bloom 泛光与色调映射影响，色彩真实通透。
 * - 当无可见照片时完全跳过渲染，零性能损耗。
 */
// 保持照片原始宽高比画到画布上；只有极端长图才居中裁到 16:9 / 9:16 以内
function cropToCanvas(img, maxSide) {
  const aspect = clamp(img.width / img.height, 9 / 16, 16 / 9);
  const sw = Math.min(img.width, img.height * aspect);
  const sh = Math.min(img.height, img.width / aspect);
  const fit = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * fit));
  canvas.height = Math.max(1, Math.round(sh * fit));
  canvas.getContext('2d').drawImage(img, (img.width - sw) * 0.5, (img.height - sh) * 0.5, sw, sh, 0, 0, canvas.width, canvas.height);
  return { canvas, aspect };
}

export class PhotoWall {
  constructor(renderer) {
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.items = [];
    this.visible = true;
    this.anyOpacityVisible = false;
    this.themeAccent = new THREE.Color('#f9dda0');

    this._camDir = new THREE.Vector3();
    this._targetPos = new THREE.Vector3();
    this._lookDummy = new THREE.Object3D();
    this._projVec = new THREE.Vector3();
    this._worldPos = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._camUp = new THREE.Vector3();
    this._raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();
    this._localRay = new THREE.Ray();
    this._inverse = new THREE.Matrix4();

    this.photoRadius = 0.46;
    this.frameSize = 1.24;
    this.sharedPhotoGeom = new THREE.PlaneGeometry(1, 1);
    this.sharedBackGeom = this.sharedPhotoGeom.clone();
    const backUv = this.sharedBackGeom.getAttribute('uv');
    for (let i = 0; i < backUv.count; i++) backUv.setX(i, 1 - backUv.getX(i));
    this.sharedFrameTex = this._createFrameTexture();
    this._sortList = [];
    this._layoutList = [];
    this.focusStyle = 'flip';
    this._lastStyle = null;
    // 视频挂件：放大后开始播放；onVideoEnded 返回 true 表示外部（放映）已接管，否则循环播放
    this.onVideoPlay = () => {};
    this.onVideoEnded = () => false;
    // 照片放大时停在哪一侧：-1 左、1 右、0 居中（竖屏或星云画廊）
    this.onFocusSide = () => {};
  }

  hasVisiblePhotos() {
    return this.visible && this.items.length > 0;
  }

  shouldRender() {
    return this.hasVisiblePhotos() && this.anyOpacityVisible;
  }

  setVisible(val) {
    this.visible = Boolean(val);
    if (!this.visible) {
      this.anyOpacityVisible = false;
      this.group.visible = false;
    }
  }

  setThemeAccent(hexColor) {
    this.themeAccent.set(hexColor);
    const ringTint = new THREE.Color('#ffffff').lerp(this.themeAccent, 0.15);
    for (const item of this.items) {
      item.frameMat.color.copy(ringTint);
    }
  }

  _createFrameTexture() {
    // 细金边相框：一张斜向流金渐变，铺在比照片略大的矩形上
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d', { colorSpace: 'srgb' }) || c.getContext('2d');
    const gold = ctx.createLinearGradient(0, 0, 64, 64);
    gold.addColorStop(0, '#f8dfaf');
    gold.addColorStop(0.24, '#d9a85b');
    gold.addColorStop(0.5, '#8f642f');
    gold.addColorStop(0.76, '#ebc587');
    gold.addColorStop(1, '#a27035');
    ctx.fillStyle = gold;
    ctx.fillRect(0, 0, 64, 64);
    const frameTex = new THREE.CanvasTexture(c);
    frameTex.colorSpace = THREE.SRGBColorSpace;
    return frameTex;
  }

  // 按照片宽高比设定卡片尺寸：长边固定，短边按比例
  _sizeItem(item, aspect) {
    const long = this.photoRadius * 2;
    const w = aspect >= 1 ? long : long * aspect;
    const h = aspect >= 1 ? long / aspect : long;
    const border = 0.05;
    item.halfW = w / 2;
    item.halfH = h / 2;
    item.photoMesh.scale.set(w, h, 1);
    item.back.scale.set(w, h, 1);
    item.frameMesh.scale.set(w + border, h + border, 1);
    item.cardW = w + 0.18;
    item.cardH = h + 0.18;
  }

  _nextFocusStyle() {
    if (this.focusStyle !== 'random') return this.focusStyle;
    const pool = FOCUS_STYLES.filter((style) => style !== this._lastStyle);
    return (this._lastStyle = pool[Math.floor(Math.random() * pool.length)]);
  }

  addPhoto({ id, dataUrl, videoUrl = null, takenAt = null, name = '', chapter = '', firework = false }) {
    if (this.items.some((it) => it.id === id)) return;

    const cardGroup = new THREE.Group();
    cardGroup.scale.setScalar(0.001);
    cardGroup.visible = false;

    const tex = new THREE.Texture();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, this.renderer?.capabilities?.getMaxAnisotropy?.() || 4);

    // 保持照片原始宽高比；只有极端长图才居中裁到 16:9 / 9:16 以内
    const img = new Image();
    if (/^https?:\/\//i.test(dataUrl)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      const { canvas, aspect } = cropToCanvas(img, 640);
      const item = this.items.find((it) => it.id === id);
      if (item) this._sizeItem(item, aspect);
      tex.image = canvas;
      tex.needsUpdate = true;
    };
    img.src = dataUrl;

    const photoMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 1,
      toneMapped: false,
      depthWrite: false,
      depthTest: true,
    });
    const photoMesh = new THREE.Mesh(this.sharedPhotoGeom, photoMat);
    photoMesh.position.z = 0.020;
    const coin = new THREE.Group();
    const back = new THREE.Mesh(this.sharedBackGeom, photoMat);
    back.rotation.y = Math.PI;
    back.position.z = -photoMesh.position.z;

    const ringTint = new THREE.Color('#ffffff').lerp(this.themeAccent, 0.15);
    const frameMat = new THREE.MeshBasicMaterial({
      map: this.sharedFrameTex,
      color: ringTint,
      transparent: true,
      opacity: 0,
      toneMapped: false,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    const frameMesh = new THREE.Mesh(this.sharedPhotoGeom, frameMat);

    coin.add(frameMesh, back, photoMesh);
    cardGroup.add(coin);
    this.group.add(cardGroup);

    const seed = (this.items.length * 1.618 + 0.37) % 1;
    this.items.push({
      id,
      dataUrl,
      videoUrl,
      takenAt,
      name,
      chapter,
      firework,
      video: null,
      videoTex: null,
      videoStarted: false,
      focusAge: 0,
      cardW: 1.10,
      cardH: 1.10,
      cardGroup,
      coin,
      back,
      frameMesh,
      photoMesh,
      photoMat,
      frameMat,
      tex,
      treeBase: new THREE.Vector3(),
      scatterBase: new THREE.Vector3(),
      targetPos: new THREE.Vector3(),
      screenPos: new THREE.Vector2(),
      baseScreenPos: new THREE.Vector2(),
      screenRadius: 0,
      depth: 0,
      phase: seed * Math.PI * 2,
      isFocused: false,
      flipTime: FLIP_SECONDS,
      flipStart: 0,
      currentOpacity: 0,
      sortDepth: 0,
    });
    this._sizeItem(this.items.at(-1), 1);

    this._relayout();
  }

  removePhoto(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx === -1) return;
    const [item] = this.items.splice(idx, 1);
    this._disposeItem(item);
    this._relayout();
  }

  clear() {
    for (const item of this.items) {
      this._disposeItem(item);
    }
    this.items = [];
  }

  reorder(ids) {
    const rank = new Map(ids.map((id, i) => [id, i]));
    this.items.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
    this._relayout();
  }

  // 挂在树上用 640 的小贴图省显存；放大时临时换一张高清的，收回去就释放
  _openHiRes(item) {
    const img = new Image();
    if (/^https?:\/\//i.test(item.dataUrl)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (item.hiImg !== img || item.videoTex) return;
      const hi = new THREE.CanvasTexture(cropToCanvas(img, 1600).canvas);
      hi.colorSpace = THREE.SRGBColorSpace;
      hi.anisotropy = item.tex.anisotropy;
      item.hiTex = hi;
      item.photoMat.map = hi;
      item.photoMat.needsUpdate = true;
    };
    item.hiImg = img;
    img.src = item.dataUrl;
  }

  _closeHiRes(item) {
    item.hiImg = null;
    if (!item.hiTex) return;
    if (item.photoMat.map === item.hiTex) {
      item.photoMat.map = item.tex;
      item.photoMat.needsUpdate = true;
    }
    item.hiTex.dispose();
    item.hiTex = null;
  }

  _openVideo(item) {
    const video = document.createElement('video');
    video.src = item.videoUrl;
    video.playsInline = true;
    video.preload = 'auto';
    video.onplaying = () => {
      if (item.video !== video) return;
      if (!item.videoTex) {
        item.videoTex = new THREE.VideoTexture(video);
        item.videoTex.colorSpace = THREE.SRGBColorSpace;
        item.photoMat.map = item.videoTex;
        item.photoMat.needsUpdate = true;
      }
      this.onVideoPlay(item.id, video);
    };
    video.onended = video.onerror = () => {
      if (item.video !== video || this.onVideoEnded(item.id) === true) return;
      video.currentTime = 0;
      video.play().catch(() => {});
    };
    item.video = video;
    item.videoStarted = false;
  }

  _closeVideo(item) {
    const { video } = item;
    if (!video) return;
    item.video = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    item.photoMat.map = item.hiTex || item.tex;
    item.photoMat.needsUpdate = true;
    item.videoTex?.dispose();
    item.videoTex = null;
  }

  _disposeItem(item) {
    this._closeVideo(item);
    this._closeHiRes(item);
    this.group.remove(item.cardGroup);
    item.tex.dispose();
    item.photoMat.dispose();
    item.frameMat.dispose();
  }

  _relayout() {
    const total = this.items.length;
    if (!total) return;

    for (let i = 0; i < total; i++) {
      const item = this.items[i];
      // 树形挂件布局：沿外层螺旋轮廓均匀攀升，避开底座与顶星
      const t = total === 1 ? 0.44 : 0.16 + (i / (total - 1)) * 0.62;
      const [r0, , y0] = helixPoint(t);
      const r = r0 * 1.15 + 0.18;
      const a = i * GOLDEN_ANGLE + 0.5;
      item.treeBase.set(r * Math.cos(a), y0, r * Math.sin(a));

      // 星云态画廊环布局
      const sa = (i / total) * Math.PI * 2 + 0.4;
      const sr = 6.8 + (i % 3) * 1.5;
      const sy = 2.2 + ((i * 0.618) % 1) * 5.0;
      item.scatterBase.set(sr * Math.cos(sa), sy, sr * Math.sin(sa));
    }
  }

  pickNearestToScreenPoint(camera, ndcX = 0, ndcY = 0, excludeId = null, maxDist = Infinity) {
    if (!this.items.length) return null;
    let bestId = null;
    let bestDist = Infinity;

    for (const item of this.items) {
      if (this.items.length > 1 && item.id === excludeId) continue;
      if (Number.isFinite(maxDist) && !item.cardGroup.visible) continue;
      item.cardGroup.getWorldPosition(this._worldPos);
      this._projVec.copy(this._worldPos).project(camera);
      // 过滤相机背面的点
      if (this._projVec.z < -1 || this._projVec.z > 1) continue;
      const d = Math.hypot(this._projVec.x - ndcX, this._projVec.y - ndcY);
      if (d <= maxDist && d < bestDist) {
        bestDist = d;
        bestId = item.id;
      }
    }
    return bestId || (Number.isFinite(maxDist) ? null : this.items[0].id);
  }

  focusFlipRemaining(photoId) {
    const item = this.items.find((photo) => photo.id === photoId);
    if (!item) return 0;
    return item.isFocused ? FLIP_SECONDS - item.flipTime : FLIP_SECONDS;
  }

  pickAtScreenPoint(camera, ndcX, ndcY, viewportHeight, padding = 0, occlusionDepth = Infinity) {
    if (!this.shouldRender() || Math.abs(ndcX) > 1 || Math.abs(ndcY) > 1) return null;
    camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._pointer.set(ndcX, ndcY), camera);
    const focalHeight = camera.projectionMatrix.elements[5] * viewportHeight * 0.5;
    let directId = null;
    let nearest = Infinity;
    let edgeId = null;
    let ambiguousEdge = false;

    for (const item of this.items) {
      if (!item.cardGroup.visible || item.currentOpacity < 0.55) continue;
      // 用未被宽高拉伸的 coin 矩阵，在卡片自己的平面内按矩形判定
      item.coin.updateWorldMatrix(true, false);
      const matrix = item.coin.matrixWorld;
      const viewDepth = -this._worldPos.setFromMatrixPosition(matrix).applyMatrix4(camera.matrixWorldInverse).z;
      if (viewDepth <= camera.near || viewDepth >= camera.far) continue;

      // 在徽章自己的平面内测半径，跟随实际缩放、角度及远近。
      const ray = this._localRay.copy(this._raycaster.ray).applyMatrix4(this._inverse.copy(matrix).invert());
      if (Math.abs(ray.direction.z) < 1e-5) continue;
      const t = -ray.origin.z / ray.direction.z;
      if (t <= 0) continue;
      ray.at(t, this._worldPos);
      const ax = Math.abs(this._worldPos.x);
      const ay = Math.abs(this._worldPos.y);
      if (Number.isFinite(occlusionDepth)) {
        const hitDepth = -this._worldPos.applyMatrix4(matrix).applyMatrix4(camera.matrixWorldInverse).z;
        if (hitDepth > occlusionDepth) continue;
      }
      const scale = item.cardGroup.scale.x;
      const distance = t * scale;
      const inside = ax <= item.halfW && ay <= item.halfH;
      const pad = (padding * viewDepth) / (focalHeight * scale);
      if (inside) {
        if (distance < nearest) {
          directId = item.id;
          nearest = distance;
        }
      } else if (padding && ax <= item.halfW + pad && ay <= item.halfH + pad) {
        ambiguousEdge ||= edgeId !== null;
        edgeId = item.id;
      }
    }
    return directId || (ambiguousEdge ? null : edgeId);
  }

  _spaceCards(camera, morph, scale, tanHalfFov) {
    // 保留 3D 轨道深度，用相机平面的小幅偏移给相邻圆片腾出间距。
    const layout = this._layoutList;
    layout.length = 0;
    const aspect = camera.aspect;
    const compact = aspect < 0.9;
    let fitX = 1;
    let fitY = compact ? 1.22 : 1;
    for (const item of this.items) {
      item.depth = -this._projVec.copy(item.targetPos).applyMatrix4(camera.matrixWorldInverse).z;
      if (item.depth <= camera.near) continue;
      const halfHeight = item.depth * tanHalfFov;
      this._projVec.copy(item.targetPos).project(camera);
      item.screenPos.set(this._projVec.x * aspect, this._projVec.y);
      item.screenRadius = Math.min(0.24, this.frameSize * 0.44 * scale / halfHeight);
      if (compact) {
        const margin = item.screenRadius + 0.025;
        fitX = Math.min(fitX, (aspect - margin) / Math.max(0.01, Math.abs(item.screenPos.x)));
        fitY = Math.min(fitY, (0.84 - margin) / Math.max(0.01, Math.abs(item.screenPos.y)));
      } else if (Math.abs(item.screenPos.x) > aspect || Math.abs(item.screenPos.y) > 1) {
        continue;
      }
      item.baseScreenPos.copy(item.screenPos);
      layout.push(item);
    }

    for (const item of layout) {
      item.screenPos.x *= Math.max(0, fitX);
      item.screenPos.y *= fitY;
    }
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < layout.length; i++) {
        const a = layout[i];
        for (let j = i + 1; j < layout.length; j++) {
          const b = layout[j];
          const dx = b.screenPos.x - a.screenPos.x;
          const dy = b.screenPos.y - a.screenPos.y;
          const gap = a.screenRadius + b.screenRadius + 0.026;
          const distance = Math.hypot(dx, dy);
          if (distance >= gap) continue;
          const push = (gap - distance) * 0.5;
          const x = distance > 1e-6 ? dx / distance * push : push;
          const y = distance > 1e-6 ? dy / distance * push : 0;
          a.screenPos.x = clamp(a.screenPos.x - x, -aspect + a.screenRadius, aspect - a.screenRadius);
          a.screenPos.y = clamp(a.screenPos.y - y, -1 + a.screenRadius, 1 - a.screenRadius);
          b.screenPos.x = clamp(b.screenPos.x + x, -aspect + b.screenRadius, aspect - b.screenRadius);
          b.screenPos.y = clamp(b.screenPos.y + y, -1 + b.screenRadius, 1 - b.screenRadius);
        }
      }
    }

    this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    this._camUp.setFromMatrixColumn(camera.matrixWorld, 1);
    for (const item of layout) {
      const worldFactor = item.depth * tanHalfFov * morph;
      item.targetPos.addScaledVector(this._camRight, (item.screenPos.x - item.baseScreenPos.x) * worldFactor);
      item.targetPos.addScaledVector(this._camUp, (item.screenPos.y - item.baseScreenPos.y) * worldFactor);
    }
  }

  update(dt, elapsed, camera, mode, focusedId, scatterFactor, introProgress, hoveredId = null) {
    if (!this.hasVisiblePhotos()) return;

    const introReveal = smoothstep(0.68, 0.96, introProgress);
    if (introReveal <= 0.001) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const morph = smoothstep(0.0, 1.0, scatterFactor);
    const scatterReveal = smoothstep(0.18, 0.72, scatterFactor);
    const spinTree = elapsed * 0.065;
    const cosT = Math.cos(spinTree);
    const sinT = Math.sin(spinTree);
    const spinScatter = elapsed * 0.025;
    const cosS = Math.cos(spinScatter);
    const sinS = Math.sin(spinScatter);

    camera.updateMatrixWorld();
    camera.getWorldDirection(this._camDir);
    const fovRad = (camera.fov * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad * 0.5);
    let maxOpacity = 0;
    this._sortList.length = 0;
    // 树形态下照片缩成挂件挂在树上，星云态放大成画廊
    // 照片越多挂件越小，全年几百张也不会把树盖住
    const count = this.items.length;
    const treeScale = 0.85 * clamp(Math.sqrt(16 / count), 0.36, 1);
    const scatterScale = 1.2 * clamp(Math.sqrt(14 / count), 0.5, 1);
    const galleryScale = (treeScale + (scatterScale - treeScale) * scatterReveal) * introReveal
      * Math.min(1, 0.80 + camera.aspect * 0.20);

    for (const item of this.items) {
      const tx = item.treeBase.x * cosT - item.treeBase.z * sinT;
      const tz = item.treeBase.x * sinT + item.treeBase.z * cosT;
      const floatPhase = elapsed * 0.65 + item.phase;
      const sx = item.scatterBase.x * cosS - item.scatterBase.z * sinS + Math.cos(floatPhase * 0.73) * 0.18;
      const sz = item.scatterBase.x * sinS + item.scatterBase.z * cosS;
      const sy = item.scatterBase.y + Math.sin(floatPhase) * 0.20;
      item.targetPos.set(tx + (sx - tx) * morph, item.treeBase.y + (sy - item.treeBase.y) * morph, tz + (sz - tz) * morph);
    }
    if (scatterReveal > 0.01) this._spaceCards(camera, morph, galleryScale, tanHalfFov);

    for (const item of this.items) {
      const isFocused = mode === 'FOCUS' && item.id === focusedId;
      const isHovered = mode === 'SCATTER' && item.id === hoveredId;
      // 树形态下停在树的一侧，放大到不压住树为止（横图更宽，所以再收一点）；星云画廊里仍是全尺寸
      const sideScale = item.cardW > item.cardH ? 0.72 : 0.9;
      const targetScale = isFocused ? sideScale + (1 - sideScale) * morph : galleryScale;
      // 照片层叠在粒子之上、没有深度遮挡，所以转到树背面的挂件要淡出
      const facing = -(item.targetPos.x * this._camDir.x + item.targetPos.z * this._camDir.z)
        / Math.max(0.01, Math.hypot(item.targetPos.x, item.targetPos.z));
      const reveal = scatterReveal + (1 - scatterReveal) * smoothstep(-0.1, 0.4, facing);
      const dim = mode === 'FOCUS' ? 0.75 - 0.59 * scatterReveal : 1;
      const targetOpacity = isFocused ? 1 : dim * reveal * introReveal;
      const targetPos = this._targetPos.copy(item.targetPos);

      if (isFocused) {
        // 聚焦照片尺寸调整为原来的 80%（约占屏幕 51% 高度 / 59% 宽度）
        const fitW = (item.cardW * 0.5) / (0.59 * tanHalfFov * Math.max(0.55, camera.aspect));
        const fitH = (item.cardH * 0.5) / (0.51 * tanHalfFov);
        const focusDist = clamp(Math.max(fitW, fitH), 1.65, 5.8);

        targetPos.copy(camera.position).addScaledVector(this._camDir, focusDist);
        // 挂在树左半边的照片向左放大，右半边的向右，停在中间高度不挡住树；竖屏放不下就居中
        const wide = camera.aspect > 1.15;
        if (!item.isFocused) {
          this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);
          item.focusSide = item.targetPos.dot(this._camRight) < 0 ? -1 : 1;
          this.onFocusSide(item.id, wide && morph < 0.5 ? item.focusSide : 0);
          this._openHiRes(item);
        }
        if (wide) {
          this._camRight.setFromMatrixColumn(camera.matrixWorld, 0);
          targetPos.addScaledVector(this._camRight, item.focusSide * 0.46 * (1 - morph) * focusDist * tanHalfFov * Math.min(camera.aspect, 2));
        }
        if (!item.isFocused) {
          item.flipStyle = this._nextFocusStyle();
          item.flipTime = item.flipStyle === 'glide' ? FLIP_SECONDS : 0;
          item.flipStart = item.coin.rotation.y % TURN;
          item.focusAge = 0;
          if (item.videoUrl) this._openVideo(item);
        }
        item.focusAge += dt;
        // 等放大动画基本结束再开始播放；自动播放被拦截时退回静音播放
        if (item.video && !item.videoStarted && item.focusAge > 0.9) {
          item.videoStarted = true;
          const { video } = item;
          video.play().catch(() => {
            video.muted = true;
            return video.play();
          }).catch(() => video.onerror?.());
        }
      } else if (item.isFocused) {
        this._closeVideo(item);
        this._closeHiRes(item);
      }
      item.isFocused = isFocused;
      if (item.flipTime < FLIP_SECONDS) {
        item.flipTime = Math.min(FLIP_SECONDS, item.flipTime + dt);
        const t = item.flipTime / FLIP_SECONDS;
        const ease = smoothstep(0, 1, t);
        const rot = item.coin.rotation;
        // 每种动效在 t = 1 时都回到正面朝前的原始姿态
        rot.x = 0;
        rot.z = 0;
        item.coin.scale.setScalar(1);
        if (item.flipStyle === 'swing') {
          // 像刚从枝头取下的挂件，左右摆几下再停稳
          rot.z = 0.55 * Math.sin(TURN * 1.5 * t) * (1 - t) * (1 - t);
        } else if (item.flipStyle === 'tumble') {
          rot.x = (ease - 1) * TURN;
        } else if (item.flipStyle === 'spin') {
          rot.z = (1 - ease) * TURN;
        } else if (item.flipStyle === 'pop') {
          item.coin.scale.setScalar(1 + 0.32 * Math.sin(Math.PI * Math.min(1, t * 1.5)) * (1 - t));
        } else {
          const end = (2 + Math.ceil(item.flipStart / TURN)) * TURN;
          rot.y = THREE.MathUtils.lerp(item.flipStart, end, ease);
          rot.z = 0.12 * Math.sin(Math.PI * t);
        }
      }

      this._lookDummy.position.copy(targetPos);
      this._lookDummy.lookAt(camera.position);
      if (!isFocused) this._lookDummy.rotateZ(0.037 * Math.sin(elapsed * 0.65 + item.phase));

      const posSpeed = 1 - Math.exp(-dt * (isFocused ? 6.2 : 5.5));
      item.cardGroup.position.lerp(targetPos, posSpeed);
      item.cardGroup.quaternion.slerp(this._lookDummy.quaternion, posSpeed);

      const curScale = item.cardGroup.scale.x;
      const nextScale = curScale + (targetScale - curScale) * posSpeed;
      item.cardGroup.scale.setScalar(nextScale);

      item.currentOpacity += (targetOpacity - item.currentOpacity) * (1 - Math.exp(-dt * 8));
      if (targetOpacity === 0 && item.currentOpacity < 0.004) {
        item.currentOpacity = 0;
      }

      const visibleCard = item.currentOpacity > 0.004;
      item.cardGroup.visible = visibleCard;
      if (visibleCard) {
        item.photoMat.opacity = item.currentOpacity;
        item.frameMat.opacity += (item.currentOpacity * (isHovered ? 1 : 0.88) - item.frameMat.opacity) * (1 - Math.exp(-dt * 12));
        item.sortDepth = isFocused ? -1 : -this._projVec.copy(item.cardGroup.position).applyMatrix4(camera.matrixWorldInverse).z;
        this._sortList.push(item);
        maxOpacity = Math.max(maxOpacity, item.currentOpacity);
      }
    }

    // 按相机深度由远到近叠放，聚焦照片始终在最上层。
    if (this._sortList.length > 0) {
      this._sortList.sort((a, b) => b.sortDepth - a.sortDepth);
      for (let i = 0; i < this._sortList.length; i++) {
        const it = this._sortList[i];
        const order = i * 4;
        it.frameMesh.renderOrder = order + 1;
        it.back.renderOrder = order + 2;
        it.photoMesh.renderOrder = order + 3;
      }
    }

    this.anyOpacityVisible = maxOpacity > 0.004;
    this.group.visible = this.anyOpacityVisible;
  }

  dispose() {
    this.clear();
    this.sharedPhotoGeom.dispose();
    this.sharedBackGeom.dispose();
    this.sharedFrameTex.dispose();
  }
}
