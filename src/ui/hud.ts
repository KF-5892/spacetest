// DOMオーバーレイ(コックピットHUD・字幕・画面遷移)の制御

import { BODIES, PLANETS } from '../sky/bodies';
import type { PlanetKind } from '../sky/bodies';

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element: #${id}`);
  return e as T;
}

export interface HudCallbacks {
  onStart(): void;
  onFree(): void;
  onReplay(): void;
  onReturnMenu(): void;
  onComfortChange(enabled: boolean): void;
  onMarker(index: number): void;  // 目印を押した
  onLanding(index: number): void; // 降りる場所を選んだ
  onPrompt(): void; // 降下/上昇の案内を押した
  onGiveUp(): void; // 地図の読み込みを待つのをやめた
  onPause(): void;
  onQuality(): void;
  onChart(): void; // 太陽系の地図を開く
  onLabs(): void;  // その「実習」を開く
  onPlanet(kind: PlanetKind): void; // 計器盤で惑星を選んだ
}

const MARKERS = 24; // 同時に出せる目印の数。土星では、衛星が7つある

export interface Marker {
  x: number; // 画面での位置(CSSピクセル)
  y: number;
  name: string;
  dist: string;
  selected: boolean;
  no?: number; // 見どころ(FR-86)の番号
}

export interface FreeHud {
  speedText: string;
  speedUnit: string;
  targetName: string;
  targetDist: string;
  boosting: boolean;
  approaching: string | null; // 自動操縦の行き先と、していること
  prompt: string | null;
}

export class Hud {
  private subtitle = el<HTMLDivElement>('subtitle');
  private phaseLabel = el<HTMLDivElement>('phase-label');
  private phaseConsole = el<HTMLDivElement>('phase-console');
  private speed = el<HTMLDivElement>('speed');
  private speedUnit = el<HTMLDivElement>('speed-unit');
  private progressFill = el<HTMLDivElement>('progress-fill');
  private warpFill = el<HTMLDivElement>('warp-fill');
  private status = el<HTMLDivElement>('status');
  private fps = el<HTMLDivElement>('fps');
  private flashEl = el<HTMLDivElement>('flash');
  private fadeEl = el<HTMLDivElement>('fade');
  private hazeEl = el<HTMLDivElement>('haze');
  private entryGlowEl = el<HTMLDivElement>('entry-glow');
  private pauseBadge = el<HTMLDivElement>('pause-badge');
  private pauseButton = el<HTMLButtonElement>('pause-btn');
  private qualityButton = el<HTMLButtonElement>('quality-btn');
  private startScreen = el<HTMLDivElement>('start-screen');
  private endScreen = el<HTMLDivElement>('end-screen');
  private sources = el<HTMLDivElement>('sources');
  private hint = el<HTMLDivElement>('hint');
  private planets = el<HTMLDivElement>('planets');
  private routeNodes = [el<HTMLSpanElement>('route-earth'), el<HTMLSpanElement>('route-moon'), el<HTMLSpanElement>('route-mars')];

  // フリーフライトHUD
  private freeTargetName = el<HTMLDivElement>('free-target-name');
  private freeTargetDist = el<HTMLDivElement>('free-target-dist');
  private freePrompt = el<HTMLButtonElement>('free-prompt');
  private freePromptText = el<HTMLSpanElement>('free-prompt-text');
  private markerLayer = el<HTMLDivElement>('marker-layer');
  private markers: HTMLButtonElement[] = [];
  private landings = el<HTMLDivElement>('landings');
  private readonly landed: (index: number) => void;
  private strip: readonly string[] = []; // 一覧に出している場所の名前
  private chosen = 0;
  private loading = el<HTMLDivElement>('loading');

  private lastSubtitle = '';
  private frames = 0;
  private fpsTimer = 0;
  currentFps = 0;

  constructor(cb: HudCallbacks) {
    el<HTMLButtonElement>('start-btn').addEventListener('click', () => cb.onStart());
    el<HTMLButtonElement>('free-btn').addEventListener('click', () => cb.onFree());
    el<HTMLButtonElement>('replay-btn').addEventListener('click', () => cb.onReplay());
    el<HTMLButtonElement>('menu-btn').addEventListener('click', () => cb.onReturnMenu());
    el<HTMLButtonElement>('exit-btn').addEventListener('click', () => cb.onReturnMenu());
    el<HTMLButtonElement>('sources-btn').addEventListener('click', () => this.showSources(true));
    el<HTMLButtonElement>('sources-close').addEventListener('click', () => this.showSources(false));
    // 押したボタンが選ばれたままだと、飛行中の Enter や Space でもう一度押されてしまう
    const bind = (button: HTMLButtonElement, press: () => void) => {
      button.addEventListener('click', () => { button.blur(); press(); });
    };
    bind(this.freePrompt, () => cb.onPrompt());
    bind(this.pauseButton, () => cb.onPause());
    bind(this.qualityButton, () => cb.onQuality());
    bind(el<HTMLButtonElement>('chart-btn'), () => cb.onChart());
    el<HTMLButtonElement>('planets-btn').addEventListener('click', () => cb.onChart());
    el<HTMLButtonElement>('labs-btn').addEventListener('click', () => cb.onLabs());
    // iPadの全画面は、下へなぞると終わってしまうので使わない。iPhoneには全画面がない
    const full = el<HTMLButtonElement>('full-btn');
    if (!document.fullscreenEnabled || CSS.supports('-webkit-touch-callout', 'none')) full.remove();
    bind(full, () => {
      (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => full.classList.toggle('on', document.fullscreenElement !== null));
    el<HTMLDivElement>('reticle'); // 存在確認(表示は body.free-mode のCSSで制御)
    el<HTMLDivElement>('free-info');
    const comfort = el<HTMLInputElement>('comfort-check');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      comfort.checked = true;
      cb.onComfortChange(true);
    }
    comfort.addEventListener('change', () => cb.onComfortChange(comfort.checked));
    // 操作ヒントはしばらくしたら控えめに
    window.setTimeout(() => this.hint.classList.add('dim'), 14000);

    // 目印(クリックで自動接近: FR-21)
    for (let i = 0; i < MARKERS; i++) {
      const m = document.createElement('button');
      m.className = 'marker';
      m.innerHTML = '<span class="marker-dot"></span><span class="marker-label"></span><span class="marker-dist"></span>';
      m.style.display = 'none';
      m.addEventListener('click', (e) => { e.stopPropagation(); m.blur(); cb.onMarker(i); });
      this.markerLayer.appendChild(m);
      this.markers.push(m);
    }
    this.landed = (i) => cb.onLanding(i);
    new ResizeObserver(() => this.showChosen()).observe(this.landings);
    this.landings.addEventListener('scroll', () => this.fadeEnds(), { passive: true });
    bind(this.loading.querySelector('button')!, () => cb.onGiveUp());
    for (const kind of PLANETS) {
      const button = document.createElement('button');
      button.textContent = BODIES[kind].name.slice(0, 1);
      button.title = BODIES[kind].name;
      button.setAttribute('aria-label', BODIES[kind].name);
      bind(button, () => cb.onPlanet(kind));
      this.planets.appendChild(button);
    }
  }

  // ---- フリーフライト ----
  // 表示は body.free-mode のCSSで切り替える(個別トグルより堅牢)
  setFreeMode(on: boolean): void {
    document.body.classList.toggle('free-mode', on);
    document.body.classList.remove('warping');
    for (const gauge of document.querySelectorAll<HTMLButtonElement>('.gauge')) gauge.disabled = !on; // 解説は、自由飛行でだけ開ける
    if (!on) {
      this.setMarkers([]);
      this.setLandings(null);
      this.setLoading(null);
      this.freePrompt.classList.add('hidden');
    }
  }

  // その天体で降りる場所の一覧。先頭は、見どころをめぐる道具(FR-86)の入口。chosen は、いま選ばれている番号。降りられない所では null
  setLandings(names: readonly string[] | null, chosen = 0): void {
    this.landings.classList.toggle('hidden', names === null);
    if (!names) return;
    const fresh = names.join() !== this.strip.join();
    if (!fresh && chosen === this.chosen) return;
    this.chosen = chosen;
    if (fresh) {
      this.strip = names;
      this.landings.replaceChildren(...names.map((name, i) => {
        const button = document.createElement('button');
        button.textContent = name;
        button.addEventListener('click', () => { button.blur(); this.landed(i); });
        return button;
      }));
    }
    [...this.landings.children].forEach((button, i) => { if (i) button.setAttribute('aria-pressed', String(i === chosen)); });
    this.showChosen();
  }

  // スマホの一覧は、1段のまま横へ送る。選ばれている名前を、見える所へ出す
  private showChosen(): void {
    const list = this.landings;
    const button = list.children[this.chosen] as HTMLElement | undefined;
    if (button) list.scrollLeft = button.offsetLeft - (list.clientWidth + (list.firstChild as HTMLElement).offsetWidth - button.offsetWidth) / 2;
    this.fadeEnds();
  }

  // 続きがあれば、右の端を薄くして、横へ送れることを示す
  private fadeEnds(): void {
    const { scrollLeft, clientWidth, scrollWidth, style } = this.landings;
    style.setProperty('--ahead', scrollLeft + clientWidth < scrollWidth - 2 ? '30px' : '0px');
  }

  // 降りる先の地図を待っている間の表示と、そのデータの出典。待っていなければ null
  setLoading(text: string | null, credit = ''): void {
    this.loading.classList.toggle('hidden', text === null);
    this.loading.querySelector('p')!.textContent = text ?? '';
    this.loading.querySelector('small')!.textContent = credit;
  }

  setFreeHud(f: FreeHud): void {
    this.speed.textContent = f.speedText;
    this.speedUnit.textContent = f.speedUnit;
    this.speed.classList.toggle('warp', f.boosting);
    this.freeTargetName.textContent = f.approaching ? `▶ ${f.approaching}` : f.targetName;
    this.freeTargetName.classList.toggle('approaching', !!f.approaching);
    this.freeTargetDist.textContent = f.targetDist;
    if (f.prompt) {
      this.freePromptText.textContent = f.prompt;
      this.freePrompt.classList.remove('hidden');
    } else {
      this.freePrompt.classList.add('hidden');
    }
  }

  // note は、状態に添える言葉
  setStatusText(txt: string, note = ''): void {
    this.status.textContent = note ? `${txt} ${note}` : txt;
    this.status.dataset.mode = txt === 'BOOST' || txt === 'AUTO' ? 'warp' : 'cruise';
    this.warpFill.style.width = txt === 'BOOST' ? '100%' : txt === 'AUTO' ? '60%' : '0%';
  }

  // 並びの番号が、onMarker に渡る番号になる。null の番号には何も出さない
  setMarkers(marks: (Marker | null)[]): void {
    this.markers.forEach((m, i) => {
      const mark = marks[i];
      m.style.display = mark ? 'flex' : 'none';
      if (!mark) return;
      m.style.setProperty('--x', `${mark.x}px`);
      m.style.top = `${mark.y}px`;
      m.classList.toggle('selected', mark.selected);
      m.classList.toggle('numbered', !!mark.no);
      (m.querySelector('.marker-dot') as HTMLElement).textContent = mark.no ? String(mark.no) : '';
      (m.querySelector('.marker-label') as HTMLElement).textContent = mark.name;
      (m.querySelector('.marker-dist') as HTMLElement).textContent = mark.dist;
    });
  }

  setSubtitle(text: string | null): void {
    const t = text ?? '';
    if (t === this.lastSubtitle) return;
    this.lastSubtitle = t;
    if (!t) {
      this.subtitle.classList.add('hidden');
    } else {
      this.subtitle.innerHTML = `<span class="navi">NAVI</span>${t}`;
      this.subtitle.classList.remove('hidden');
    }
  }

  setPhase(label: string): void {
    if (this.phaseLabel.textContent !== label) {
      this.phaseLabel.textContent = label;
      this.phaseConsole.textContent = label;
    }
  }

  setProgress(f: number): void {
    this.progressFill.style.width = `${(f * 100).toFixed(2)}%`;
  }

  // 自由飛行で、いまいる惑星
  setPlanet(kind: PlanetKind): void {
    PLANETS.forEach((planet, i) => {
      const now = String(planet === kind);
      if (this.planets.children[i].getAttribute('aria-current') !== now) this.planets.children[i].setAttribute('aria-current', now);
    });
  }

  setRouteLeg(leg: 0 | 1 | 2): void {
    this.routeNodes.forEach((n, i) => n.classList.toggle('active', i === leg));
  }

  setSpeed(value: string, unit: string, warp: boolean): void {
    this.speed.textContent = value;
    this.speedUnit.textContent = unit;
    this.speed.classList.toggle('warp', warp);
  }

  setWarp(fill: number, status: string, mode: 'cruise' | 'charge' | 'warp'): void {
    document.body.classList.toggle('warping', fill > 0);
    this.warpFill.style.width = `${(fill * 100).toFixed(1)}%`;
    this.status.textContent = status;
    this.status.dataset.mode = mode;
  }

  flash(): void {
    this.flashEl.classList.remove('run');
    void this.flashEl.offsetWidth; // CSSアニメーション再生のためのリフロー
    this.flashEl.classList.add('run');
  }

  setFade(opacity: number): void {
    this.fadeEl.style.opacity = String(opacity);
  }

  setHaze(opacity: number, body = 'mars'): void {
    this.hazeEl.style.opacity = String(opacity);
    this.hazeEl.dataset.body = body;
  }

  setEntryGlow(opacity: number): void {
    this.entryGlowEl.style.opacity = String(opacity);
  }

  setPaused(paused: boolean): void {
    this.pauseBadge.classList.toggle('hidden', !paused);
    this.pauseButton.textContent = paused ? '再開' : '一時停止';
  }

  showStart(show: boolean): void {
    this.toggleScreen(this.startScreen, show);
  }

  showEnd(show: boolean): void {
    this.toggleScreen(this.endScreen, show);
  }

  // 地図と画像の出典。開いている間は、下のロビーを選べなくする
  showSources(show: boolean): void {
    this.sources.classList.toggle('hidden', !show);
    this.sources.inert = !show;
    this.startScreen.inert = show;
    el<HTMLButtonElement>(show ? 'sources-close' : 'sources-btn').focus({ preventScroll: true }); // 長い一覧の、上から読めるように
  }

  get readingSources(): boolean {
    return !this.sources.inert;
  }

  private toggleScreen(screen: HTMLElement, show: boolean): void {
    document.body.classList.toggle('lobby', show);
    screen.classList.toggle('hidden', !show);
    // 透明にしただけではボタンにフォーカスが残り、飛行中の Enter や Space で押されてしまう
    screen.inert = !show;
  }

  setQualityLabel(q: string): void {
    this.fps.dataset.q = q;
    this.qualityButton.textContent = `画質 ${q}`;
  }

  tickFps(dt: number): void {
    this.frames++;
    this.fpsTimer += dt;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.frames / this.fpsTimer);
      this.frames = 0;
      this.fpsTimer = 0;
      this.fps.textContent = `${this.currentFps} FPS ┆ ${this.fps.dataset.q ?? ''}`;
    }
  }
}
