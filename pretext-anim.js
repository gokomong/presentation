/**
 * Pretext 기반 AI 로고 × 텍스트 산란 애니메이션
 *
 * - 로고가 텍스트를 통과할 때 글자들이 물리적으로 튕겨나감
 * - 로고가 지나가면 글자들이 원래 자리로 스프링 복귀
 * - Pretext: 텍스트 라인 구조 측정 (DOM reflow 없이)
 */

import { prepare, layoutWithLines } from 'https://unpkg.com/@chenglou/pretext@0.0.3/dist/layout.js';

// ── 애니메이션 적용 슬라이드 (0-based) ──
const ANIMATED = new Set([1, 3, 4, 6, 11, 20]);

// ── 로고 ──
const CDN = 'https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/';
const LOGO_DEFS = [
  { src: CDN + 'openai.svg',       color: '#10a37f', glow: '#10a37f66' },
  { src: CDN + 'googlegemini.svg', color: '#4285f4', glow: '#4285f466' },
  { src: CDN + 'claude.svg',       color: '#cc785c', glow: '#cc785c66' },
];

// ── 물리 파라미터 ──
const LOGO_SIZE     = 60;
const LOGO_SPEED    = 2.6;
const SCATTER_R     = 90;   // 글자 산란 시작 반경 (px)
const REPULSION     = 14;   // 반발력 강도
const SPRING        = 0.10; // 스프링 복원력
const DAMPING       = 0.72; // 속도 감쇠

// ── 전역 상태 ──
let overlay  = null;
let logos    = [];
let chars    = [];   // { el, origX, origY, tx, ty, vx, vy }
let rafId    = null;
let running  = false;

// ─────────────────────────────────────────────
// 오버레이 + 로고 생성
// ─────────────────────────────────────────────
function createOverlay() {
  overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999;overflow:hidden;';
  document.body.appendChild(overlay);

  logos = LOGO_DEFS.map((def, i) => {
    const el = document.createElement('div');
    el.style.cssText = `
      position:absolute;
      width:${LOGO_SIZE}px; height:${LOGO_SIZE}px;
      border-radius:50%;
      background:${def.color};
      display:flex; align-items:center; justify-content:center;
      padding:11px; box-sizing:border-box;
      box-shadow:0 0 24px ${def.glow};
      will-change:transform;
      opacity:0;
      transition:opacity 0.35s;
    `;
    const img = document.createElement('img');
    img.src = def.src;
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;filter:brightness(0) invert(1);';
    el.appendChild(img);
    overlay.appendChild(el);

    return { ...def, el, x: 0, y: 0, vx: 0, vy: 0 };
  });
}

// ─────────────────────────────────────────────
// 슬라이드 텍스트 → 글자 단위 span으로 분해
// Pretext로 라인 구조 파악 후 위치 캐싱
// ─────────────────────────────────────────────
async function splitSlideText(slide) {
  restoreText();  // 이전 슬라이드 복원
  chars = [];

  const els = slide.querySelectorAll('.xl, .lg, .md, p, .work-title, .closing, .tl-t, .pn');

  for (const el of els) {
    const raw = el.textContent.trim();
    if (!raw) continue;

    // Pretext: 텍스트 라인 구조 측정 (DOM reflow 없이 캐시 활용)
    const style    = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize);
    const fontStr  = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
    const lineH    = style.lineHeight === 'normal' ? fontSize * 1.25 : parseFloat(style.lineHeight);
    const maxW     = el.offsetWidth || window.innerWidth * 0.7;

    let lineCount = 1;
    try {
      const prepared = prepare(raw, fontStr);
      const result   = layoutWithLines(prepared, maxW, lineH);
      lineCount = result.lineCount ?? (result.lines?.length ?? 1);
    } catch (_) {}

    // 원본 저장 후 글자 span으로 교체
    el.dataset.ptOriginal = el.innerHTML;

    const frag = document.createDocumentFragment();
    for (const ch of raw) {
      const s = document.createElement('span');
      s.textContent = ch;
      s.style.cssText = 'display:inline-block;will-change:transform;';
      frag.appendChild(s);
    }
    el.innerHTML = '';
    el.appendChild(frag);

    // 위치 캐싱 (DOM read 1회 per span, 이후 순수 산술)
    el.querySelectorAll('span').forEach(s => {
      const r = s.getBoundingClientRect();
      chars.push({
        el: s,
        origX: r.left + r.width  / 2,
        origY: r.top  + r.height / 2,
        tx: 0, ty: 0,
        vx: 0, vy: 0,
      });
    });
  }
}

function restoreText() {
  document.querySelectorAll('[data-pt-original]').forEach(el => {
    el.innerHTML = el.dataset.ptOriginal;
    delete el.dataset.ptOriginal;
  });
  chars = [];
}

// ─────────────────────────────────────────────
// 애니메이션 루프
// ─────────────────────────────────────────────
function tick() {
  if (!running) return;

  const W = window.innerWidth;
  const H = window.innerHeight;
  const R = LOGO_SIZE / 2;

  // ── 로고 이동 ──
  logos.forEach(lg => {
    lg.x += lg.vx;
    lg.y += lg.vy;

    if (lg.x - R < 0)  { lg.x = R;   lg.vx =  Math.abs(lg.vx); }
    if (lg.x + R > W)  { lg.x = W-R; lg.vx = -Math.abs(lg.vx); }
    if (lg.y - R < 0)  { lg.y = R;   lg.vy =  Math.abs(lg.vy); }
    if (lg.y + R > H)  { lg.y = H-R; lg.vy = -Math.abs(lg.vy); }

    // 최저 속도 유지
    const spd = Math.hypot(lg.vx, lg.vy);
    if (spd < LOGO_SPEED * 0.55) {
      lg.vx = (lg.vx / (spd || 1)) * LOGO_SPEED * 0.65;
      lg.vy = (lg.vy / (spd || 1)) * LOGO_SPEED * 0.65;
    }

    lg.el.style.transform = `translate(${(lg.x - R).toFixed(1)}px,${(lg.y - R).toFixed(1)}px)`;
  });

  // ── 글자 물리 ──
  chars.forEach(ch => {
    let fx = 0, fy = 0;

    // 로고 반발력
    logos.forEach(lg => {
      const wx = ch.origX + ch.tx;
      const wy = ch.origY + ch.ty;
      const dx = wx - lg.x;
      const dy = wy - lg.y;
      const dist = Math.hypot(dx, dy) || 1;

      if (dist < SCATTER_R) {
        const mag = ((SCATTER_R - dist) / SCATTER_R) * REPULSION;
        fx += (dx / dist) * mag;
        fy += (dy / dist) * mag;
      }
    });

    // 원점 스프링 복원
    fx -= ch.tx * SPRING;
    fy -= ch.ty * SPRING;

    ch.vx = (ch.vx + fx) * DAMPING;
    ch.vy = (ch.vy + fy) * DAMPING;
    ch.tx += ch.vx;
    ch.ty += ch.vy;

    if (Math.abs(ch.tx) > 0.08 || Math.abs(ch.ty) > 0.08) {
      ch.el.style.transform = `translate(${ch.tx.toFixed(1)}px,${ch.ty.toFixed(1)}px)`;
    } else {
      ch.el.style.transform = '';
      ch.tx = 0; ch.ty = 0; ch.vx = 0; ch.vy = 0;
    }
  });

  rafId = requestAnimationFrame(tick);
}

// ─────────────────────────────────────────────
// 시작 / 정지
// ─────────────────────────────────────────────
function startAnim(slide) {
  stopAnim();
  running = true;

  const W = window.innerWidth;
  const H = window.innerHeight;

  logos.forEach((lg, i) => {
    const angle = (i / logos.length) * Math.PI * 2 + Math.random() * 0.8;
    lg.x  = W / 2 + Math.cos(angle) * 280;
    lg.y  = H / 2 + Math.sin(angle) * 180;
    lg.vx = Math.cos(angle + 1.6) * LOGO_SPEED * (0.75 + Math.random() * 0.5);
    lg.vy = Math.sin(angle + 1.6) * LOGO_SPEED * (0.75 + Math.random() * 0.5);
    lg.el.style.opacity = '1';
  });

  splitSlideText(slide).then(() => {
    rafId = requestAnimationFrame(tick);
  });
}

function stopAnim() {
  running = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  logos.forEach(lg => { lg.el.style.opacity = '0'; });
  restoreText();
}

// ─────────────────────────────────────────────
// Reveal.js 연동
// ─────────────────────────────────────────────
function init() {
  createOverlay();

  Reveal.on('ready', ({ indexh }) => {
    if (ANIMATED.has(indexh)) startAnim(Reveal.getCurrentSlide());
  });

  Reveal.on('slidechanged', ({ indexh, currentSlide }) => {
    ANIMATED.has(indexh) ? startAnim(currentSlide) : stopAnim();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
