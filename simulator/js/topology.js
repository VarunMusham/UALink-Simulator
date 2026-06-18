// ============================================================================
// UALink System Topology Model
// Accelerators, Switch, simulated memory
// ============================================================================

import { SIM_DEFAULTS } from './constants.js';

// ----------------------------------------------------------------------------
// Simulated Memory — small address space for demo
// ----------------------------------------------------------------------------
export class SimMemory {
    constructor(size = SIM_DEFAULTS.maxAddr + 1) {
        this.data = new Uint8Array(size);
        // Fill with recognizable pattern
        for (let i = 0; i < size; i++) {
            this.data[i] = i & 0xFF;
        }
    }

    read(address, lengthBytes) {
        const addr = address & SIM_DEFAULTS.maxAddr;
        const result = new Uint8Array(lengthBytes);
        for (let i = 0; i < lengthBytes; i++) {
            result[i] = this.data[(addr + i) & SIM_DEFAULTS.maxAddr];
        }
        return result;
    }

    write(address, data, byteEnables = null) {
        const addr = address & SIM_DEFAULTS.maxAddr;
        for (let i = 0; i < data.length; i++) {
            if (!byteEnables || byteEnables[i]) {
                this.data[(addr + i) & SIM_DEFAULTS.maxAddr] = data[i];
            }
        }
    }

    atomicReadModifyWrite(address, operand, opType) {
        const addr = address & SIM_DEFAULTS.maxAddr;
        // Simplified: 8-byte atomic add
        let oldVal = 0n;
        for (let i = 7; i >= 0; i--) {
            oldVal = (oldVal << 8n) | BigInt(this.data[(addr + i) & SIM_DEFAULTS.maxAddr]);
        }
        const addVal = BigInt(operand);
        const newVal = oldVal + addVal;
        for (let i = 0; i < 8; i++) {
            this.data[(addr + i) & SIM_DEFAULTS.maxAddr] = Number((newVal >> BigInt(i * 8)) & 0xFFn);
        }
        // Return old value as bytes
        const result = new Uint8Array(64);
        for (let i = 0; i < 8; i++) {
            result[i] = Number((oldVal >> BigInt(i * 8)) & 0xFFn);
        }
        return result;
    }
}

// ----------------------------------------------------------------------------
// Accelerator
// ----------------------------------------------------------------------------
export class Accelerator {
    constructor(id) {
        this.id = id;
        this.name = `Acc${id}`;
        this.memory = new SimMemory();
        this.ports = SIM_DEFAULTS.bifurcation === 'X1' ? 4 :
                     SIM_DEFAULTS.bifurcation === 'X2' ? 2 : 1;

        // Tags in use (per port)
        this.nextTag = 0;
        this.usedTags = new Set();
    }

    allocateTag() {
        const tag = this.nextTag;
        this.nextTag = (this.nextTag + 1) % SIM_DEFAULTS.maxOutstandingTags;
        this.usedTags.add(tag);
        return tag;
    }

    releaseTag(tag) {
        this.usedTags.delete(tag);
    }
}

// ----------------------------------------------------------------------------
// Switch
// ----------------------------------------------------------------------------
export class Switch {
    constructor(numPorts) {
        this.name = 'Switch';
        this.numPorts = numPorts;
        // Route table: AccId → port index
        this.routeTable = {};
        // Packet queues per egress port
        this.queues = {};
        for (let i = 0; i < numPorts; i++) {
            this.queues[i] = [];
        }
    }

    buildRouteTable(accelerators) {
        accelerators.forEach((acc, idx) => {
            this.routeTable[acc.id] = idx;
        });
    }

    lookupRoute(dstAccId) {
        return this.routeTable[dstAccId] ?? -1;
    }
}

// ----------------------------------------------------------------------------
// Topology — the complete system
// ----------------------------------------------------------------------------
export class Topology {
    constructor(numAccelerators = SIM_DEFAULTS.numAccelerators) {
        this.accelerators = [];
        for (let i = 0; i < numAccelerators; i++) {
            this.accelerators.push(new Accelerator(i));
        }
        this.switch = new Switch(numAccelerators);
        this.switch.buildRouteTable(this.accelerators);
    }

    getAccelerator(id) {
        return this.accelerators.find(a => a.id === id);
    }

    // Layout positions for rendering (normalized 0-1)
    getLayout() {
        const n = this.accelerators.length;
        const accPositions = [];
        const spacing = 1 / (n + 1);
        for (let i = 0; i < n; i++) {
            accPositions.push({
                id: this.accelerators[i].id,
                name: this.accelerators[i].name,
                x: spacing * (i + 1),
                y: 0.15,
            });
        }
        const switchPos = { name: 'Switch', x: 0.5, y: 0.75 };
        return { accelerators: accPositions, switch: switchPos };
    }
}
