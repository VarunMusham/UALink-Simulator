// ============================================================================
// Main — Application initialization, event wiring, UI controls
// ============================================================================

import { Simulator } from './simulator.js';
import { TopologyRenderer, ChannelRenderer } from './renderer.js';
import { WaveformRenderer } from './waveform.js';
import { COMMANDS, PRESETS, SIM_DEFAULTS } from './constants.js';

class App {
    constructor() {
        this.sim = new Simulator();
        this.topoRenderer = null;
        this.channelRenderer = null;
        this.waveformRenderer = null;
        this._init();
    }

    _init() {
        // Wait for DOM
        this._setupRenderers();
        this._setupControls();
        this._setupTransactionBuilder();
        this._setupPresets();
        this._wireSimCallbacks();

        // Initial credit init
        this.sim.startCreditInit();
        this._updateAll();

        // Auto-run credit init
        this._runCreditInit();
    }

    _setupRenderers() {
        this.topoRenderer = new TopologyRenderer('topology-canvas');
        this.channelRenderer = new ChannelRenderer('channels-body');
        this.waveformRenderer = new WaveformRenderer('log-body');
    }

    _setupControls() {
        // Play/Pause
        document.getElementById('btn-play').addEventListener('click', () => {
            if (this.sim.running) {
                this.sim.pause();
                document.getElementById('btn-play').textContent = '▶';
                document.getElementById('btn-play').classList.remove('active');
            } else {
                this.sim.play();
                document.getElementById('btn-play').textContent = '⏸';
                document.getElementById('btn-play').classList.add('active');
            }
        });

        // Step
        document.getElementById('btn-step').addEventListener('click', () => {
            this.sim.pause();
            document.getElementById('btn-play').textContent = '▶';
            document.getElementById('btn-play').classList.remove('active');
            this.sim.step();
        });

        // Reset
        document.getElementById('btn-reset').addEventListener('click', () => {
            this.sim.reset();
            document.getElementById('btn-play').textContent = '▶';
            document.getElementById('btn-play').classList.remove('active');
            this.waveformRenderer.clear();
            this._updateActiveTxList();
            this._updateAll();
            this._runCreditInit();
        });

        // Speed
        const speedSlider = document.getElementById('speed-slider');
        const speedLabel = document.getElementById('speed-label');
        speedSlider.addEventListener('input', () => {
            const speed = parseFloat(speedSlider.value);
            this.sim.setSpeed(speed);
            speedLabel.textContent = `${speed.toFixed(1)}x`;
        });
    }

    _setupTransactionBuilder() {
        // Populate command select
        const cmdSelect = document.getElementById('tx-command');
        cmdSelect.innerHTML = '';
        for (const [key, cmd] of Object.entries(COMMANDS)) {
            const opt = document.createElement('option');
            opt.value = key;
            opt.textContent = cmd.name;
            cmdSelect.appendChild(opt);
        }

        // Populate accelerator selects
        const srcSelect = document.getElementById('tx-src');
        const dstSelect = document.getElementById('tx-dst');
        srcSelect.innerHTML = '';
        dstSelect.innerHTML = '';
        for (let i = 0; i < SIM_DEFAULTS.numAccelerators; i++) {
            srcSelect.innerHTML += `<option value="${i}">Acc${i}</option>`;
            dstSelect.innerHTML += `<option value="${i}">Acc${i}</option>`;
        }
        dstSelect.value = '1';

        // Send button
        document.getElementById('btn-send').addEventListener('click', () => {
            this._sendTransaction();
        });
    }

    _setupPresets() {
        const container = document.getElementById('presets-container');
        container.innerHTML = '';
        for (const preset of PRESETS) {
            const btn = document.createElement('button');
            btn.className = 'preset-btn';
            btn.innerHTML = `
                <span class="preset-name">${preset.name}</span>
                <span class="preset-desc">${preset.description}</span>
            `;
            btn.addEventListener('click', () => this._loadPreset(preset));
            container.appendChild(btn);
        }
    }

    _wireSimCallbacks() {
        this.sim.onCycleUpdate = (state) => {
            this._updateCycleDisplay(state.cycle);
            this._renderTopology(state.activeTransactions);
            this._renderChannels(state.channels);
            this._updateActiveTxList();
        };

        this.sim.onLogEvent = (entry) => {
            this.waveformRenderer.addEvent(entry);
        };

        this.sim.onTransactionUpdate = () => {
            this._updateActiveTxList();
        };
    }

    // ---- Credit initialization (runs fast to completion) ----
    _runCreditInit() {
        const initInterval = setInterval(() => {
            this.sim.step();
            if (this.sim.creditInitComplete) {
                clearInterval(initInterval);
                this._updateAll();
            }
        }, 50);
    }

    // ---- Send Transaction ----
    _sendTransaction() {
        const command = document.getElementById('tx-command').value;
        const srcAccId = parseInt(document.getElementById('tx-src').value);
        const dstAccId = parseInt(document.getElementById('tx-dst').value);
        const address = parseInt(document.getElementById('tx-addr').value, 16) || 0x100;
        const lengthDW = parseInt(document.getElementById('tx-len').value) || 16;
        const dataPattern = parseInt(document.getElementById('tx-data').value, 16) || 0xAB;

        const result = this.sim.submitTransaction({
            command, srcAccId, dstAccId, address, lengthDW, dataPattern
        });

        if (!result.success) {
            alert('Validation errors:\n' + result.errors.join('\n'));
        }
    }

    // ---- Load Preset ----
    _loadPreset(preset) {
        if (preset.transactions) {
            // Multi-transaction preset
            for (const txDef of preset.transactions) {
                this.sim.submitTransaction(txDef);
            }
        } else {
            this.sim.submitTransaction(preset.transaction);
        }

        // Auto-play if not running
        if (!this.sim.running) {
            this.sim.play();
            document.getElementById('btn-play').textContent = '⏸';
            document.getElementById('btn-play').classList.add('active');
        }
    }

    // ---- UI Updates ----
    _updateCycleDisplay(cycle) {
        document.getElementById('cycle-display').textContent = `Cycle: ${cycle}`;
    }

    _renderTopology(activeTransactions) {
        const layout = this.sim.topology.getLayout();
        this.topoRenderer.render(layout, activeTransactions);
    }

    _renderChannels(channels) {
        this.channelRenderer.render(channels);
    }

    _updateActiveTxList() {
        const container = document.getElementById('active-tx-list');
        const allTx = [
            ...this.sim.pendingTransactions,
            ...this.sim.activeTransactions,
            ...this.sim.completedTransactions.slice(-5),
        ];

        if (allTx.length === 0) {
            container.innerHTML = `<div class="empty-state">
                <div class="empty-icon">📭</div>
                <p>No transactions yet.<br>Use the builder or presets above.</p>
            </div>`;
            return;
        }

        container.innerHTML = allTx.map(tx => {
            const stateClass = tx.isComplete ? 'complete' : '';
            const tagLabel = tx.tag >= 0 ? `T${tx.tag}` : 'Q'd';
            return `<div class="active-tx-item">
                <span class="tx-tag">${tagLabel}</span>
                <span class="tx-cmd" style="color:${tx.command.color}">${tx.command.name}</span>
                <span style="font-size:0.6rem;color:var(--text-muted)">Acc${tx.srcAccId}→${tx.dstAccId}</span>
                <span class="tx-state ${stateClass}">${tx.stateLabel}</span>
            </div>`;
        }).join('');
    }

    _updateAll() {
        const layout = this.sim.topology.getLayout();
        this.topoRenderer.render(layout, this.sim.activeTransactions);
        this.channelRenderer.render(this.sim.channels);
        this._updateActiveTxList();
        this._updateCycleDisplay(this.sim.cycle);
    }
}

// Boot
document.addEventListener('DOMContentLoaded', () => {
    window.app = new App();
});
