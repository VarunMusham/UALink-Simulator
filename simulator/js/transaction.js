// ============================================================================
// Transaction Builder & Lifecycle State Machine
// ============================================================================

import { COMMANDS, TX_STATES, SIM_DEFAULTS, RSP_STATUS } from './constants.js';
import { ChannelBeat } from './upli-channel.js';

let _globalTxId = 0;

// ----------------------------------------------------------------------------
// Transaction
// ----------------------------------------------------------------------------
export class Transaction {
    constructor(params) {
        this.id = _globalTxId++;
        this.command = COMMANDS[params.command];
        this.commandKey = params.command;
        this.srcAccId = params.srcAccId;
        this.dstAccId = params.dstAccId;
        this.address = params.address;
        this.lengthDW = params.lengthDW;
        this.dataPattern = params.dataPattern || 0x00;
        this.tag = -1; // assigned when sent
        this.portId = 0;
        this.vc = 0;

        // Computed
        this.lengthBytes = this.lengthDW * 4;
        this.numBeats = Math.ceil(this.lengthBytes / SIM_DEFAULTS.bytesPerBeat);
        if (this.numBeats > SIM_DEFAULTS.maxBeatsPerTransaction) {
            this.numBeats = SIM_DEFAULTS.maxBeatsPerTransaction;
        }
        // For reads and atomicR, response has same num beats
        this.rspNumBeats = this.command.rspChannel === 'read' ? this.numBeats : 1;
        // AtomicR/NR always 1 data beat for operands
        if (this.commandKey === 'ATOMIC_R' || this.commandKey === 'ATOMIC_NR') {
            this.numBeats = 1;
        }

        // State machine
        this.state = TX_STATES.IDLE;
        this.stateHistory = [];
        this.createdCycle = -1;
        this.completedCycle = -1;

        // Beat tracking
        this.origDataBeatsSent = 0;
        this.rspBeatsSent = 0;

        // Delays
        this.transitDelay = 0;
        this.processDelay = 0;

        // Response data
        this.responseData = [];
        this.responseStatus = RSP_STATUS.OKAY.code;

        // Credit info used
        this.reqCreditInfo = null;
        this.origDataCreditInfos = [];
        this.rspCreditInfo = null;
    }

    setState(newState, cycle) {
        this.stateHistory.push({ from: this.state, to: newState, cycle });
        this.state = newState;
        if (newState === TX_STATES.COMPLETE) {
            this.completedCycle = cycle;
        }
    }

    // Generate the Request beat
    makeReqBeat() {
        return ChannelBeat.createReqBeat({
            portId: this.portId,
            cmdCode: this.command.code,
            cmdName: this.command.name,
            address: this.address,
            lengthDW: this.lengthDW,
            tag: this.tag,
            srcAccId: this.srcAccId,
            dstAccId: this.dstAccId,
            numBeats: this.command.hasOrigData ? this.numBeats : 0,
            vc: this.vc,
            pool: this.reqCreditInfo?.type === 'pool' ? 1 : 0,
        });
    }

    // Generate an OrigData beat
    makeOrigDataBeat(beatIndex) {
        const data = new Uint8Array(64);
        data.fill(this.dataPattern + beatIndex);
        const byteEn = new Uint8Array(64).fill(1);
        // For non-WriteFull, could set partial enables; simplified to all-1 for now
        const info = this.origDataCreditInfos[beatIndex] || { type: 'vc' };
        return ChannelBeat.createOrigDataBeat({
            portId: this.portId,
            data,
            byteEn,
            offset: beatIndex,
            isLast: beatIndex === this.numBeats - 1,
            vc: this.vc,
            pool: info.type === 'pool' ? 1 : 0,
        });
    }

    // Generate a Read Response beat
    makeRdRspBeat(beatIndex, data) {
        return ChannelBeat.createRdRspBeat({
            portId: this.portId,
            tag: this.tag,
            srcAccId: this.dstAccId,  // swapped
            dstAccId: this.srcAccId,  // swapped
            data: data || new Uint8Array(64),
            status: this.responseStatus,
            offset: beatIndex,
            numBeats: this.rspNumBeats,
            isLast: beatIndex === this.rspNumBeats - 1,
            vc: this.vc,
            pool: this.rspCreditInfo?.type === 'pool' ? 1 : 0,
        });
    }

    // Generate a Write Response beat
    makeWrRspBeat() {
        return ChannelBeat.createWrRspBeat({
            portId: this.portId,
            tag: this.tag,
            srcAccId: this.dstAccId,  // swapped
            dstAccId: this.srcAccId,  // swapped
            status: this.responseStatus,
            vc: this.vc,
            pool: this.rspCreditInfo?.type === 'pool' ? 1 : 0,
        });
    }

    get isComplete() {
        return this.state === TX_STATES.COMPLETE;
    }

    get isActive() {
        return this.state !== TX_STATES.IDLE && this.state !== TX_STATES.COMPLETE;
    }

    get needsOrigData() {
        return this.command.hasOrigData;
    }

    get rspChannel() {
        return this.command.rspChannel;
    }

    // Short label for UI
    get label() {
        return `T${this.tag}:${this.command.name}`;
    }

    get stateLabel() {
        return this.state.replace(/_/g, ' ');
    }
}

// ----------------------------------------------------------------------------
// Transaction Builder — validates and creates transactions
// ----------------------------------------------------------------------------
export class TransactionBuilder {
    static validate(params) {
        const errors = [];
        if (!COMMANDS[params.command]) {
            errors.push(`Unknown command: ${params.command}`);
        }
        if (params.srcAccId === params.dstAccId) {
            errors.push('Source and Destination must be different');
        }
        if (params.address < 0) {
            errors.push('Address must be non-negative');
        }
        const bytes = params.lengthDW * 4;
        if (bytes > SIM_DEFAULTS.maxTransactionBytes) {
            errors.push(`Max ${SIM_DEFAULTS.maxTransactionBytes} bytes per transaction`);
        }
        // Check 256-byte boundary crossing
        const startBlock = Math.floor(params.address / SIM_DEFAULTS.alignmentBoundary);
        const endBlock = Math.floor((params.address + bytes - 1) / SIM_DEFAULTS.alignmentBoundary);
        if (startBlock !== endBlock) {
            errors.push('Transaction must not cross 256-byte boundary');
        }
        return errors;
    }

    static create(params) {
        const errors = this.validate(params);
        if (errors.length > 0) {
            return { errors, transaction: null };
        }
        return { errors: [], transaction: new Transaction(params) };
    }
}
