import { COPYABLE_DETECTOR_SNIPPET } from '../../worker/detect';
import {
  FIRMWARE_PRESETS,
  GEO_PRESETS,
  getFirmwarePreset,
  getGeoPreset,
  getProfile,
  type FirmwareId,
} from '../../worker/profiles';
import { formatScorecardMarkdown } from './scorecard';
import type { AppState, CustomHeaderRow, GeoSpoofConfig, InspectorTab } from './types';

export interface InspectorCallbacks {
  onSelectTab: (tab: InspectorTab) => void;
  onRunDiffInspect: () => void;
  onRedetectCar: () => void;
  onSyncToDetectedCar: () => void;
  onApplyUaConfig: (
    fwId: FirmwareId,
    customUa: string,
    customHeaders: CustomHeaderRow[],
    customViewport: { width: number; height: number } | null,
    geoSpoof: GeoSpoofConfig | null
  ) => void;
  onCopyText: (text: string, label: string) => void;
  onClearConsole: () => void;
  onSetConsoleFilter: (filter: 'all' | 'warn' | 'error') => void;
}

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class InspectorController {
  private readonly bodyEl: HTMLElement;
  private readonly callbacks: InspectorCallbacks;

  constructor(bodyEl: HTMLElement, callbacks: InspectorCallbacks) {
    this.bodyEl = bodyEl;
    this.callbacks = callbacks;

    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as InspectorTab | undefined;
        if (tab) this.callbacks.onSelectTab(tab);
      });
    });
  }

  render(state: AppState): void {
    // Sync tab active states & console count badge
    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      const isAct = btn.dataset.tab === state.activeTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    const cntEl = document.getElementById('consoleCount');
    if (cntEl) cntEl.textContent = String(state.consoleEntries.length);

    // Sync top bar Grade pill
    const pill = document.getElementById('gradePill');
    const letterEl = document.getElementById('gradeLetter');
    const scoreEl = document.getElementById('gradeScore');
    if (pill && letterEl && scoreEl) {
      pill.classList.remove('grade-a', 'grade-b', 'grade-c', 'grade-f');
      if (state.scorecard) {
        pill.classList.add(state.scorecard.gradeBand);
        letterEl.textContent = state.scorecard.grade;
        scoreEl.textContent = String(state.scorecard.total);
      } else {
        letterEl.textContent = '--';
        scoreEl.textContent = '--';
      }
    }

    if (state.activeTab === 'score') {
      this.renderScoreTab(state);
    } else if (state.activeTab === 'detect') {
      this.renderDetectTab(state);
    } else if (state.activeTab === 'headers') {
      this.renderHeadersTab(state);
    } else if (state.activeTab === 'ua') {
      this.renderUaTab(state);
    } else {
      this.renderConsoleTab(state);
    }
  }

  private renderDetectTab(state: AppState): void {
    const host = state.hostDetection;
    const emu = state.emulatedDetection;
    const profile = getProfile(state.profileId);

    this.bodyEl.innerHTML = `
      <div class="kv-block">
        <div class="kv-title" style="display:flex;justify-content:space-between;align-items:center;">
          <span>YOUR CURRENT BROWSER</span>
          <span class="chk-pill ${host.isTesla ? 'pass' : 'warn'}">${host.isTesla ? `TESLA ${host.confidence}%` : 'DESKTOP / HOST'}</span>
        </div>
        <div class="kv-line"><span class="kv-k">Detected:</span> ${esc(host.vehicleLabel)}</div>
        <div class="kv-line"><span class="kv-k">MCU:</span> ${esc(host.mcuDetail)}</div>
        ${host.firmwareVersion ? `<div class="kv-line"><span class="kv-k">Firmware:</span> Tesla/${esc(host.firmwareVersion)}</div>` : ''}
        ${host.evidence.map((e) => `<div class="kv-line">&bull; ${esc(e)}</div>`).join('')}
        <div class="ins-actions" style="margin-top:6px;">
          <button type="button" class="ins-btn primary" id="redetectCarBtn">Re-Detect My Car</button>
          ${host.isTesla ? '<button type="button" class="ins-btn" id="syncDetectedBtn">Match My Car</button>' : ''}
        </div>
      </div>

      <div class="kv-block">
        <div class="kv-title" style="display:flex;justify-content:space-between;align-items:center;">
          <span>WHAT SITES DETECT INSIDE EMULATOR</span>
          <span class="chk-pill pass">${emu.confidence}% MATCH</span>
        </div>
        <div class="kv-line"><span class="kv-k">Vehicle:</span> ${esc(emu.vehicleLabel)}</div>
        <div class="kv-line"><span class="kv-k">MCU Tier:</span> ${esc(emu.mcuTier)} (${esc(emu.mcuDetail)})</div>
        <div class="kv-line"><span class="kv-k">Panel / Cores:</span> ${profile.panel.width}&times;${profile.panel.height} · ${profile.cores} cores · ${profile.memoryGb} GB</div>
        <div class="kv-line"><span class="kv-k">Spoofed GPU:</span> ${esc(profile.gpuRenderer)}</div>
        <div class="kv-line"><span class="kv-k">Mode:</span> ${state.mode === 'theater' ? 'Theater Full-Panel' : emu.detectedMode === 'parked' ? 'Parked Fullscreen' : 'Driving Split-Screen'}</div>
        ${state.geoSpoof ? `<div class="kv-line"><span class="kv-k">Pinned GPS/TZ:</span> ${esc(state.geoSpoof.label)} (${state.geoSpoof.lat.toFixed(3)}, ${state.geoSpoof.lng.toFixed(3)} · ${esc(state.geoSpoof.tz)})</div>` : ''}
        ${emu.evidence.map((e) => `<div class="kv-line">&bull; ${esc(e)}</div>`).join('')}
      </div>

      <div class="kv-block">
        <div class="kv-title">ADD CAR DETECTION TO YOUR SITE</div>
        <div class="kv-line">Zero-dependency JS detector + live edge endpoint <code>/api/detect</code>.</div>
        <div class="ins-actions" style="margin-top:6px;">
          <button type="button" class="ins-btn primary" id="copyDetectJsBtn">Copy detectTeslaCar() JS</button>
          <button type="button" class="ins-btn" id="copyDetectJsonBtn">Copy JSON</button>
        </div>
      </div>
    `;

    document.getElementById('redetectCarBtn')?.addEventListener('click', () => {
      this.callbacks.onRedetectCar();
    });
    document.getElementById('syncDetectedBtn')?.addEventListener('click', () => {
      this.callbacks.onSyncToDetectedCar();
    });
    document.getElementById('copyDetectJsBtn')?.addEventListener('click', () => {
      this.callbacks.onCopyText(COPYABLE_DETECTOR_SNIPPET, 'Copied detectTeslaCar() JS snippet');
    });
    document.getElementById('copyDetectJsonBtn')?.addEventListener('click', () => {
      this.callbacks.onCopyText(
        JSON.stringify({ host: state.hostDetection, emulated: state.emulatedDetection }, null, 2),
        'Copied detection JSON'
      );
    });
  }

  private renderScoreTab(state: AppState): void {
    if (!state.url) {
      this.bodyEl.innerHTML = `
        <div class="empty-note">
          Load any public URL (or click <strong>NIX/FM</strong> on the Speed Dial) in <strong>Proxy</strong> mode to run the 5-category Tesla Compatibility Scorecard.
        </div>`;
      return;
    }

    if (state.transport === 'direct') {
      this.bodyEl.innerHTML = `
        <div class="empty-note">
          Scorecard telemetry requires <strong>Proxy</strong> mode (same-origin Tesla Bridge Shim). Switch the top bar to <strong>Proxy</strong> to audit tap targets, MCU2 weight, and MediaSession.
        </div>`;
      return;
    }

    const sc = state.scorecard;
    const tel = state.telemetry;
    if (!sc || !tel) {
      this.bodyEl.innerHTML = `<div class="empty-note">Waiting for Tesla Bridge telemetry from page&hellip;</div>`;
      return;
    }

    const catsHtml = sc.categories
      .map(
        (cat) => `
      <div class="cat-row">
        <div class="cat-head">
          <span class="cat-name">${esc(cat.name)}</span>
          <span class="cat-pts">${cat.score}/${cat.maxScore}</span>
        </div>
        ${cat.checks
          .map(
            (c) => `
          <div class="check-row">
            <span class="chk-pill ${c.status}">${c.status.toUpperCase()}</span>
            <span>${esc(c.text)}</span>
          </div>`
          )
          .join('')}
      </div>`
      )
      .join('');

    this.bodyEl.innerHTML = `
      <div class="score-hero">
        <div class="score-badge-lg ${sc.gradeBand}">
          <span class="lg-g">${esc(sc.grade)}</span>
          <span class="lg-n">${sc.total}/100</span>
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-family:var(--mono);font-size:11px;font-weight:700;color:var(--text);">Tesla Compatibility</div>
          <div style="font-family:var(--mono);font-size:10px;color:var(--text-muted);margin-top:2px;">
            DOM: ${tel.mcu2.domNodes} | Blurs: ${tel.mcu2.backdropFilterCount} | WebGL: ${tel.mcu2.webglContexts} | Hover CSS: ${tel.mcu2.hoverRuleCount}
          </div>
          <div class="score-bar-track"><div class="score-bar-fill" style="width:${sc.total}%"></div></div>
        </div>
      </div>

      <div class="ins-actions">
        <button type="button" class="ins-btn primary" id="copyScoreMdBtn">Copy Markdown</button>
        <button type="button" class="ins-btn" id="copyScoreJsonBtn">Copy JSON</button>
      </div>

      ${catsHtml}
    `;

    document.getElementById('copyScoreMdBtn')?.addEventListener('click', () => {
      this.callbacks.onCopyText(formatScorecardMarkdown(sc), 'Scorecard Markdown copied');
    });
    document.getElementById('copyScoreJsonBtn')?.addEventListener('click', () => {
      this.callbacks.onCopyText(JSON.stringify(sc, null, 2), 'Scorecard JSON copied');
    });
  }

  private renderHeadersTab(state: AppState): void {
    if (!state.url) {
      this.bodyEl.innerHTML = `
        <div class="empty-note">
          Load a URL to inspect spoofed Tesla request headers, redirect hops, and run the parallel Desktop vs Tesla UA Diff check.
        </div>`;
      return;
    }

    const ins = state.inspect;
    const btnHtml = `
      <div class="ins-actions">
        <button type="button" class="ins-btn primary" id="runDiffBtn" ${state.inspectLoading ? 'disabled' : ''}>
          ${state.inspectLoading ? 'Inspecting...' : 'Run Desktop vs Tesla Diff'}
        </button>
      </div>
    `;

    if (state.inspectError) {
      this.bodyEl.innerHTML = `${btnHtml}<div class="kv-block"><div class="kv-title">INSPECT ERROR</div><div class="kv-line">${esc(state.inspectError)}</div></div>`;
      document.getElementById('runDiffBtn')?.addEventListener('click', () => this.callbacks.onRunDiffInspect());
      return;
    }

    if (!ins) {
      this.bodyEl.innerHTML = `${btnHtml}<div class="empty-note">${state.inspectLoading ? 'Fetching upstream headers &amp; diff...' : 'Click above to fetch header trace.'}</div>`;
      document.getElementById('runDiffBtn')?.addEventListener('click', () => this.callbacks.onRunDiffInspect());
      return;
    }

    const diffHtml = ins.diff
      ? `<div class="kv-block">
          <div class="kv-title">DESKTOP vs TESLA DIFF</div>
          <div class="check-row" style="margin-bottom:4px;">
            <span class="chk-pill ${ins.diff.adaptedForTesla ? 'pass' : 'warn'}">${ins.diff.adaptedForTesla ? 'ADAPTED' : 'IDENTICAL'}</span>
            <span>${ins.diff.adaptedForTesla ? 'Site serves a Tesla-adapted response!' : 'Site returns identical response to Desktop Chrome.'}</span>
          </div>
          <div class="kv-line"><span class="kv-k">Tesla:</span> HTTP ${ins.diff.teslaStatus} · ${(ins.diff.teslaContentLength / 1024).toFixed(1)} KB</div>
          <div class="kv-line"><span class="kv-k">Desktop:</span> HTTP ${ins.diff.desktopStatus} · ${(ins.diff.desktopContentLength / 1024).toFixed(1)} KB</div>
          <div class="kv-line"><span class="kv-k">Delta:</span> ${ins.diff.sizeDeltaBytes >= 0 ? '+' : ''}${ins.diff.sizeDeltaBytes} B (${ins.diff.sizeDeltaPct}%)</div>
          ${ins.diff.reasons.map((r) => `<div class="kv-line">&bull; ${esc(r)}</div>`).join('')}
        </div>`
      : '';

    const hopsHtml = ins.tesla.hops
      .map(
        (h, i) => `
      <div class="kv-line">
        <span class="kv-k">#${i + 1} [${h.status}]</span> ${esc(h.url)} (${h.durationMs}ms)${h.location ? ` &rarr; ${esc(h.location)}` : ''}
      </div>`
      )
      .join('');

    const reqHdrHtml = Object.entries(ins.tesla.requestHeaders)
      .map(([k, v]) => `<div class="kv-line"><span class="kv-k">${esc(k)}:</span> ${esc(v)}</div>`)
      .join('');

    const resHdrHtml = Object.entries(ins.tesla.responseHeaders)
      .slice(0, 30)
      .map(([k, v]) => `<div class="kv-line"><span class="kv-k">${esc(k)}:</span> ${esc(v)}</div>`)
      .join('');

    const escapesHtml =
      state.netEscapes.length === 0
        ? '<div class="kv-line" style="color:var(--text-dim);">None yet (all same-origin GET/HEAD stayed inside proxy).</div>'
        : state.netEscapes
            .slice(-30)
            .reverse()
            .map(
              (n) =>
                `<div class="kv-line"><span class="chk-pill warn" style="margin-right:4px;">${esc(n.reason)}</span><span class="kv-k">${esc(n.method)}</span> ${esc(n.url)}</div>`
            )
            .join('');

    const escapeBlockHtml = `
      <div class="kv-block">
        <div class="kv-title">PROXY-ESCAPE NETWORK LOG (${state.netEscapes.length})</div>
        ${escapesHtml}
      </div>
    `;

    this.bodyEl.innerHTML = `
      ${btnHtml}
      ${diffHtml}
      ${escapeBlockHtml}
      <div class="kv-block">
        <div class="kv-title">REDIRECT CHAIN (${ins.tesla.hops.length} HOP${ins.tesla.hops.length === 1 ? '' : 'S'} · ${ins.tesla.durationMs}ms)</div>
        ${hopsHtml}
        ${ins.tesla.frameBlockedUpstream ? '<div class="kv-line" style="color:var(--amber);">Note: Upstream sent X-Frame-Options/frame-ancestors (bypassed cleanly by proxy).</div>' : ''}
      </div>
      <div class="kv-block">
        <div class="kv-title">SPOOFED REQUEST HEADERS</div>
        ${reqHdrHtml}
      </div>
      <div class="kv-block">
        <div class="kv-title">UPSTREAM RESPONSE HEADERS</div>
        ${resHdrHtml}
      </div>
    `;

    document.getElementById('runDiffBtn')?.addEventListener('click', () => this.callbacks.onRunDiffInspect());
  }

  private renderUaTab(state: AppState): void {
    const preset = getFirmwarePreset(state.fwId);
    const activeUa = state.fwId === 'custom' && state.customUa ? state.customUa : preset.userAgent;

    const optionsHtml = FIRMWARE_PRESETS.map(
      (f) => `<option value="${f.id}" ${f.id === state.fwId ? 'selected' : ''}>${esc(f.label)}</option>`
    ).join('');

    const hdrRowsHtml = state.customHeaders
      .map(
        (row, idx) => `
      <div class="hdr-edit-row" data-hdr-idx="${idx}">
        <input type="text" class="ins-input hdr-k" placeholder="Header-Name" value="${esc(row.key)}" />
        <input type="text" class="ins-input hdr-v" placeholder="Value" value="${esc(row.value)}" />
        <button type="button" class="hdr-del-btn" data-del-hdr="${idx}" title="Remove">&times;</button>
      </div>`
      )
      .join('');

    this.bodyEl.innerHTML = `
      <div class="kv-block">
        <label class="field-label" for="fwPresetSelect">Firmware &amp; User-Agent Preset</label>
        <select id="fwPresetSelect" class="ins-select">${optionsHtml}</select>
      </div>

      <div class="kv-block">
        <label class="field-label" for="uaTextarea">Spoofed User-Agent String</label>
        <textarea id="uaTextarea" class="ins-textarea" spellcheck="false">${esc(activeUa)}</textarea>
      </div>

      <div class="kv-block">
        <div class="kv-title" style="display:flex;justify-content:space-between;align-items:center;">
          <span>CUSTOM SAFE HEADERS</span>
          <button type="button" class="vol-btn" id="addCustomHdrBtn">+ Add</button>
        </div>
        <div id="customHdrList">${hdrRowsHtml || '<div class="kv-line" style="color:var(--text-dim);">No extra headers (e.g. Accept-Language, X-Test).</div>'}</div>
      </div>

      <div class="kv-block">
        <div class="kv-title">MANUAL VIEWPORT OVERRIDE (OPTIONAL)</div>
        <div class="vp-override-row">
          <input type="number" id="customVpW" class="ins-input" min="320" max="3840" placeholder="Width px" value="${state.customViewport ? state.customViewport.width : ''}" />
          <input type="number" id="customVpH" class="ins-input" min="240" max="2400" placeholder="Height px" value="${state.customViewport ? state.customViewport.height : ''}" />
          <button type="button" class="vol-btn" id="resetVpBtn">Reset</button>
        </div>
      </div>

      <div class="kv-block">
        <label class="field-label" for="geoPresetSelect">Pinned GPS &amp; Timezone Spoof</label>
        <select id="geoPresetSelect" class="ins-select">
          <option value="off" ${!state.geoSpoof ? 'selected' : ''}>System Location &amp; Timezone (Off)</option>
          ${GEO_PRESETS.map(
            (g) => `<option value="${g.id}" ${state.geoSpoof?.presetId === g.id ? 'selected' : ''}>${esc(g.label)}</option>`
          ).join('')}
        </select>
      </div>

      <button type="button" class="ins-btn primary" id="applyUaBtn" style="flex:none;height:30px;">Apply &amp; Reload Viewport</button>
    `;

    const fwSelect = document.getElementById('fwPresetSelect') as unknown as HTMLSelectElement;
    const uaTextarea = document.getElementById('uaTextarea') as unknown as HTMLTextAreaElement;
    const hdrList = document.getElementById('customHdrList')!;

    fwSelect.addEventListener('change', () => {
      const nextFw = fwSelect.value as FirmwareId;
      if (nextFw !== 'custom') {
        uaTextarea.value = getFirmwarePreset(nextFw).userAgent;
      }
    });

    uaTextarea.addEventListener('input', () => {
      if (fwSelect.value !== 'custom') {
        fwSelect.value = 'custom';
      }
    });

    const collectCurrentRows = (): CustomHeaderRow[] => {
      const rows: CustomHeaderRow[] = [];
      hdrList.querySelectorAll<HTMLElement>('.hdr-edit-row').forEach((rowEl) => {
        const k = rowEl.querySelector<HTMLInputElement>('.hdr-k')?.value || '';
        const v = rowEl.querySelector<HTMLInputElement>('.hdr-v')?.value || '';
        rows.push({ key: k, value: v });
      });
      return rows;
    };

    document.getElementById('addCustomHdrBtn')?.addEventListener('click', () => {
      const nextRows = [...collectCurrentRows(), { key: 'Accept-Language', value: 'en-US,en;q=0.9' }];
      state.customHeaders = nextRows;
      this.renderUaTab(state);
    });

    hdrList.querySelectorAll<HTMLButtonElement>('[data-del-hdr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delHdr);
        const nextRows = collectCurrentRows().filter((_, i) => i !== idx);
        state.customHeaders = nextRows;
        this.renderUaTab(state);
      });
    });

    document.getElementById('resetVpBtn')?.addEventListener('click', () => {
      const wEl = document.getElementById('customVpW') as HTMLInputElement;
      const hEl = document.getElementById('customVpH') as HTMLInputElement;
      wEl.value = '';
      hEl.value = '';
    });

    document.getElementById('applyUaBtn')?.addEventListener('click', () => {
      const nextFw = fwSelect.value as FirmwareId;
      const nextUa = uaTextarea.value.trim();
      const nextHeaders = collectCurrentRows().filter((r) => r.key.trim() && r.value.trim());
      const w = Number((document.getElementById('customVpW') as HTMLInputElement).value);
      const h = Number((document.getElementById('customVpH') as HTMLInputElement).value);
      const customVp = w >= 320 && h >= 240 ? { width: Math.round(w), height: Math.round(h) } : null;
      const geoVal = (document.getElementById('geoPresetSelect') as HTMLSelectElement | null)?.value || 'off';
      const geoPreset = getGeoPreset(geoVal);
      const nextGeo: GeoSpoofConfig | null = geoPreset
        ? { presetId: geoPreset.id, lat: geoPreset.lat, lng: geoPreset.lng, tz: geoPreset.tz, label: geoPreset.label }
        : null;
      this.callbacks.onApplyUaConfig(nextFw, nextUa, nextHeaders, customVp, nextGeo);
    });
  }

  private renderConsoleTab(state: AppState): void {
    const filtered = state.consoleEntries.filter((e) => {
      if (state.consoleFilter === 'error') return e.level === 'error';
      if (state.consoleFilter === 'warn') return e.level === 'warn' || e.level === 'error';
      return true;
    });

    const itemsHtml =
      filtered.length === 0
        ? '<div class="empty-note">No captured console logs yet.</div>'
        : filtered
            .slice(-120)
            .reverse()
            .map((e) => {
              const ts = new Date(e.ts).toLocaleTimeString([], {
                hour12: false,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              return `<div class="console-item ${e.level}"><span class="console-ts">${ts}</span>${esc(e.text)}</div>`;
            })
            .join('');

    this.bodyEl.innerHTML = `
      <div class="ins-actions">
        <button type="button" class="ins-btn ${state.consoleFilter === 'all' ? 'primary' : ''}" data-cfilt="all">All</button>
        <button type="button" class="ins-btn ${state.consoleFilter === 'warn' ? 'primary' : ''}" data-cfilt="warn">Warn+</button>
        <button type="button" class="ins-btn ${state.consoleFilter === 'error' ? 'primary' : ''}" data-cfilt="error">Errors</button>
        <button type="button" class="ins-btn" id="clearConsoleBtn">Clear</button>
      </div>
      ${itemsHtml}
    `;

    this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-cfilt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.cfilt as 'all' | 'warn' | 'error';
        this.callbacks.onSetConsoleFilter(f);
      });
    });

    document.getElementById('clearConsoleBtn')?.addEventListener('click', () => {
      this.callbacks.onClearConsole();
    });
  }
}
