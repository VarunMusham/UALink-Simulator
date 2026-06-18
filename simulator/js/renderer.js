// ============================================================================
// Renderer — Topology (SVG) and Channel pipeline visualization
// ============================================================================

import { CHANNELS, TX_STATES } from './constants.js';

// ----------------------------------------------------------------------------
// Topology Renderer — SVG-based system view
// ----------------------------------------------------------------------------
export class TopologyRenderer {
    constructor(containerId) {
        this.container = document.getElementById(containerId);
        this.svg = null;
        this.packets = [];
        this._init();
    }

    _init() {
        const w = this.container.clientWidth || 800;
        const h = this.container.clientHeight || 170;
        this.w = w;
        this.h = h;
        this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        this.svg.setAttribute('width', '100%');
        this.svg.setAttribute('height', '100%');
        this.svg.style.display = 'block';
        this.container.innerHTML = '';
        this.container.appendChild(this.svg);

        // Defs for gradients and markers
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        // Glow filter
        defs.innerHTML = `
            <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3" result="blur"/>
                <feComposite in="SourceGraphic" in2="blur" operator="over"/>
            </filter>
            <linearGradient id="linkGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="rgba(100,140,200,0.3)"/>
                <stop offset="50%" stop-color="rgba(0,212,255,0.15)"/>
                <stop offset="100%" stop-color="rgba(100,140,200,0.3)"/>
            </linearGradient>
        `;
        this.svg.appendChild(defs);
    }

    render(layout, activeTransactions = []) {
        // Clear previous content (keep defs)
        const defs = this.svg.querySelector('defs');
        this.svg.innerHTML = '';
        this.svg.appendChild(defs);

        const { accelerators, switch: sw } = layout;
        const w = this.w;
        const h = this.h;

        // Draw links first (behind nodes)
        for (const acc of accelerators) {
            this._drawLink(
                acc.x * w, acc.y * h + 30,
                sw.x * w, sw.y * h - 15
            );
        }

        // Draw switch
        this._drawNode(sw.x * w, sw.y * h, 100, 30, sw.name, '#1e293b', '#00d4ff', true);

        // Draw accelerators
        for (const acc of accelerators) {
            const isActive = activeTransactions.some(tx =>
                tx.srcAccId === acc.id || tx.dstAccId === acc.id
            );
            const borderColor = isActive ? '#00ff88' : '#3b82f6';
            this._drawNode(acc.x * w, acc.y * h, 90, 28, acc.name, '#1e293b', borderColor, false);

            // Originator / Completer labels
            this._drawSmallLabel(acc.x * w - 28, acc.y * h + 18, 'Orig', '#00d4ff');
            this._drawSmallLabel(acc.x * w + 12, acc.y * h + 18, 'Cmp', '#ffaa00');
        }

        // Draw packet dots for active transactions
        for (const tx of activeTransactions) {
            this._drawPacket(tx, layout, w, h);
        }
    }

    _drawLink(x1, y1, x2, y2) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', x1);
        line.setAttribute('y1', y1);
        line.setAttribute('x2', x2);
        line.setAttribute('y2', y2);
        line.setAttribute('stroke', 'url(#linkGrad)');
        line.setAttribute('stroke-width', '2.5');
        line.setAttribute('stroke-dasharray', '6,4');
        line.setAttribute('opacity', '0.6');
        this.svg.appendChild(line);
    }

    _drawNode(cx, cy, rw, rh, label, fill, stroke, isSwitch) {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.classList.add('topo-node');

        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', cx - rw / 2);
        rect.setAttribute('y', cy - rh / 2);
        rect.setAttribute('width', rw);
        rect.setAttribute('height', rh);
        rect.setAttribute('fill', fill);
        rect.setAttribute('stroke', stroke);
        rect.setAttribute('stroke-width', '1.5');
        rect.setAttribute('rx', '8');
        rect.setAttribute('ry', '8');
        g.appendChild(rect);

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', cx);
        text.setAttribute('y', cy + 4);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', isSwitch ? '12' : '11');
        text.setAttribute('font-weight', '600');
        text.setAttribute('fill', '#e2e8f0');
        text.textContent = label;
        g.appendChild(text);

        this.svg.appendChild(g);
    }

    _drawSmallLabel(x, y, text, color) {
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        t.setAttribute('x', x);
        t.setAttribute('y', y);
        t.setAttribute('font-size', '7');
        t.setAttribute('font-weight', '500');
        t.setAttribute('fill', color);
        t.setAttribute('opacity', '0.7');
        t.textContent = text;
        this.svg.appendChild(t);
    }

    _drawPacket(tx, layout, w, h) {
        // Determine position based on state
        let progress = 0;
        let color = '#00d4ff';
        let isReverse = false;

        const srcAcc = layout.accelerators.find(a => a.id === tx.srcAccId);
        const dstAcc = layout.accelerators.find(a => a.id === tx.dstAccId);
        const sw = layout.switch;
        if (!srcAcc || !dstAcc) return;

        switch (tx.state) {
            case TX_STATES.REQ_SENDING:
            case TX_STATES.ORIGDATA_SENDING:
                progress = 0.05;
                color = tx.command.color;
                break;
            case TX_STATES.IN_TRANSIT_TO_SW:
                progress = 0.3;
                color = tx.command.color;
                break;
            case TX_STATES.AT_SWITCH:
            case TX_STATES.ROUTING:
                progress = 0.5;
                color = tx.command.color;
                break;
            case TX_STATES.IN_TRANSIT_TO_DST:
                progress = 0.7;
                color = tx.command.color;
                break;
            case TX_STATES.AT_COMPLETER:
            case TX_STATES.PROCESSING:
                progress = 0.95;
                color = '#ffaa00';
                break;
            case TX_STATES.RSP_SENDING:
            case TX_STATES.RSP_DATA_SENDING:
                progress = 0.95;
                isReverse = true;
                color = tx.rspChannel === 'read' ? '#ffaa00' : '#ff6644';
                break;
            case TX_STATES.IN_TRANSIT_RSP_SW:
                progress = 0.7;
                isReverse = true;
                color = tx.rspChannel === 'read' ? '#ffaa00' : '#ff6644';
                break;
            case TX_STATES.RSP_AT_SWITCH:
            case TX_STATES.RSP_ROUTING:
                progress = 0.5;
                isReverse = true;
                color = tx.rspChannel === 'read' ? '#ffaa00' : '#ff6644';
                break;
            case TX_STATES.IN_TRANSIT_RSP_DST:
                progress = 0.3;
                isReverse = true;
                color = tx.rspChannel === 'read' ? '#ffaa00' : '#ff6644';
                break;
            default:
                return;
        }

        // Compute path: Src → Switch → Dst (request) or Dst → Switch → Src (response)
        let x, y;
        if (!isReverse) {
            if (progress <= 0.5) {
                const t = progress * 2;
                x = srcAcc.x * w + (sw.x * w - srcAcc.x * w) * t;
                y = (srcAcc.y * h + 30) + ((sw.y * h - 15) - (srcAcc.y * h + 30)) * t;
            } else {
                const t = (progress - 0.5) * 2;
                x = sw.x * w + (dstAcc.x * w - sw.x * w) * t;
                y = (sw.y * h - 15) + ((dstAcc.y * h + 30) - (sw.y * h - 15)) * t;
            }
        } else {
            if (progress >= 0.5) {
                const t = (1 - progress) * 2;
                x = dstAcc.x * w + (sw.x * w - dstAcc.x * w) * t;
                y = (dstAcc.y * h + 30) + ((sw.y * h - 15) - (dstAcc.y * h + 30)) * t;
            } else {
                const t = (0.5 - progress) * 2;
                x = sw.x * w + (srcAcc.x * w - sw.x * w) * t;
                y = (sw.y * h - 15) + ((srcAcc.y * h + 30) - (sw.y * h - 15)) * t;
            }
        }

        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', x);
        circle.setAttribute('cy', y);
        circle.setAttribute('r', '5');
        circle.setAttribute('fill', color);
        circle.setAttribute('filter', 'url(#glow)');
        this.svg.appendChild(circle);

        // Label
        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', x);
        label.setAttribute('y', y - 10);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('font-size', '7');
        label.setAttribute('font-weight', '600');
        label.setAttribute('fill', color);
        label.textContent = `T${tx.tag}`;
        this.svg.appendChild(label);
    }
}

// ----------------------------------------------------------------------------
// Channel Renderer — Pipeline visualization for all 4 UPLI channels
// ----------------------------------------------------------------------------
export class ChannelRenderer {
    constructor(containerId) {
        this.container = document.getElementById(containerId);
    }

    render(channels) {
        const channelDefs = [
            { key: 'req',   def: CHANNELS.REQ,       ch: channels.req },
            { key: 'odata', def: CHANNELS.ORIG_DATA,  ch: channels.odata },
            { key: 'rdrsp', def: CHANNELS.RD_RSP,     ch: channels.rdrsp },
            { key: 'wrrsp', def: CHANNELS.WR_RSP,     ch: channels.wrrsp },
        ];

        let html = '';
        for (const { key, def, ch } of channelDefs) {
            const beat = ch.currentBeat;
            const isActive = beat.valid;
            const credit = ch.credits[0]; // Show port 0 for simplicity
            const creditPct = credit.total > 0 ? (credit.available / credit.total) * 100 : 0;
            const creditColor = creditPct > 60 ? 'var(--credit-full)' :
                               creditPct > 25 ? 'var(--credit-mid)' : 'var(--credit-low)';

            html += `
            <div class="channel-row">
                <div class="channel-label">
                    <span class="ch-name" style="color: ${def.color}">
                        <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${def.color};margin-right:6px;opacity:${isActive ? 1 : 0.3}"></span>
                        ${def.name}
                    </span>
                    <span class="ch-dir">${def.dir}</span>
                </div>
                <div class="channel-pipeline ${isActive ? 'active' : ''}" style="border-left: 3px solid ${isActive ? def.color : 'transparent'}">
                    <div class="pipeline-bg" style="background: linear-gradient(90deg, ${def.color}11, transparent)"></div>
                    ${this._renderSignals(key, beat, def.color)}
                </div>
                <div class="credit-gauge">
                    <span class="gauge-label">Credits P0</span>
                    <div class="gauge-bar">
                        <div class="gauge-fill" style="width: ${creditPct}%; background: ${creditColor}"></div>
                    </div>
                    <span class="gauge-value" style="color: ${creditColor}">${credit.available}/${credit.total}</span>
                    <span class="gauge-label" style="font-size:0.55rem">VC:${credit.vcCredits} Pool:${credit.poolCredits}</span>
                </div>
            </div>`;
        }

        this.container.innerHTML = html;
    }

    _renderSignals(channelKey, beat, color) {
        if (!beat.valid) {
            return `<span class="signal-chip"><span class="sig-name">Vld</span><span class="sig-val" style="color:var(--text-muted)">0</span></span>
                    <span style="color:var(--text-muted);font-size:0.65rem;font-style:italic;margin-left:8px">Idle</span>`;
        }

        const sigs = beat.signals;
        let chips = '';

        switch (channelKey) {
            case 'req':
                chips = this._chip('Vld', '1', color) +
                        this._chip('PortID', sigs.ReqPortID, color) +
                        this._chip('Cmd', sigs.ReqCmdName, color) +
                        this._chip('Tag', sigs.ReqTag, color) +
                        this._chip('Addr', '0x' + (sigs.ReqAddr || 0).toString(16), color) +
                        this._chip('Len', sigs.ReqLen + 1 + 'DW', color) +
                        this._chip('Src', sigs.ReqSrcPhysAccID, color) +
                        this._chip('Dst', sigs.ReqDstPhysAccID, color) +
                        this._chip('VC', sigs.ReqVC, color) +
                        (sigs.ReqNumBeats > 0 ? this._chip('Beats', sigs.ReqNumBeats + 1, color) : '');
                break;
            case 'odata':
                chips = this._chip('Vld', '1', color) +
                        this._chip('PortID', sigs.OrigDataPortID, color) +
                        this._chip('Offset', sigs.OrigDataOffset, color) +
                        this._chip('Last', sigs.OrigDataLast, color) +
                        this._chip('Data', this._dataPreview(sigs.OrigData), color) +
                        this._chip('ByteEn', this._byteEnPreview(sigs.OrigDataByteEn), color);
                break;
            case 'rdrsp':
                chips = this._chip('Vld', '1', color) +
                        this._chip('PortID', sigs.RdRspPortID, color) +
                        this._chip('Tag', sigs.RdRspTag, color) +
                        this._chip('Status', sigs.RdRspStatus === 0 ? 'OKAY' : 'ERR', color) +
                        this._chip('Offset', sigs.RdRspOffset, color) +
                        this._chip('Beats', sigs.RdRspNumBeats + 1, color) +
                        this._chip('Last', sigs.RdRspLast, color) +
                        this._chip('Data', this._dataPreview(sigs.RdRspData), color) +
                        this._chip('Dst', sigs.RdRspDstPhysAccID, color);
                break;
            case 'wrrsp':
                chips = this._chip('Vld', '1', color) +
                        this._chip('PortID', sigs.WrRspPortID, color) +
                        this._chip('Tag', sigs.WrRspTag, color) +
                        this._chip('Status', sigs.WrRspStatus === 0 ? 'OKAY' : 'ERR', color) +
                        this._chip('Dst', sigs.WrRspDstPhysAccID, color) +
                        this._chip('VC', sigs.WrRspVC, color);
                break;
        }
        return chips;
    }

    _chip(name, value, color) {
        return `<span class="signal-chip active" style="border-color: ${color}33; background: ${color}11">
                    <span class="sig-name">${name}</span>
                    <span class="sig-val" style="color:${color}">${value}</span>
                </span>`;
    }

    _dataPreview(data) {
        if (!data || !(data instanceof Uint8Array)) return '—';
        const bytes = Array.from(data.slice(0, 4)).map(b => b.toString(16).padStart(2, '0'));
        return bytes.join(' ') + '…';
    }

    _byteEnPreview(be) {
        if (!be || !(be instanceof Uint8Array)) return '—';
        const ones = be.reduce((s, v) => s + v, 0);
        return `${ones}/64`;
    }
}
