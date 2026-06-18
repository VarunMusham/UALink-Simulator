// ============================================================================
// UPLI Channel Model — Signals, beats, credit management
// ============================================================================

import { SIM_DEFAULTS, CHANNELS } from './constants.js';

// ----------------------------------------------------------------------------
// Credit Manager — per port, per channel
// ----------------------------------------------------------------------------
export class CreditManager {
    constructor(totalCredits = SIM_DEFAULTS.creditsPerPortPerChannel) {
        this.totalCredits = totalCredits;
        this.vcCredits = SIM_DEFAULTS.vcCreditsPerPort;
        this.poolCredits = SIM_DEFAULTS.poolCreditsPerPort;
        this.initDone = false;
        this.initPhase = 0; // 0=not started, 1=releasing, 2=done
        this.pendingReturns = []; // credits waiting to be returned
    }

    get available() {
        return this.vcCredits + this.poolCredits;
    }

    get total() {
        return this.totalCredits;
    }

    reset() {
        this.vcCredits = 0;
        this.poolCredits = 0;
        this.initDone = false;
        this.initPhase = 0;
        this.pendingReturns = [];
    }

    // Initialize credits (receiver releases to sender)
    startInit() {
        this.initPhase = 1;
        this.vcCredits = 0;
        this.poolCredits = 0;
    }

    // Release one credit during init — returns true when done
    releaseInitCredit() {
        if (this.initPhase !== 1) return true;
        const released = this.vcCredits + this.poolCredits;
        if (released < this.totalCredits) {
            if (this.poolCredits < SIM_DEFAULTS.poolCreditsPerPort) {
                this.poolCredits++;
            } else {
                this.vcCredits++;
            }
            return false;
        }
        this.initPhase = 2;
        this.initDone = true;
        return true;
    }

    // Consume a credit (sender side)
    consume(usePool = false) {
        if (usePool && this.poolCredits > 0) {
            this.poolCredits--;
            return { type: 'pool', vc: 0 };
        } else if (this.vcCredits > 0) {
            this.vcCredits--;
            return { type: 'vc', vc: 0 };
        }
        return null; // no credits available
    }

    // Schedule a credit return (receiver side, after processing)
    scheduleReturn(creditInfo, delay = 1) {
        this.pendingReturns.push({ ...creditInfo, delay });
    }

    // Process pending returns — call each cycle
    processPendingReturns() {
        const returned = [];
        this.pendingReturns = this.pendingReturns.filter(cr => {
            cr.delay--;
            if (cr.delay <= 0) {
                if (cr.type === 'pool') this.poolCredits++;
                else this.vcCredits++;
                returned.push(cr);
                return false;
            }
            return true;
        });
        return returned;
    }

    canConsume() {
        return this.available > 0 && this.initDone;
    }
}

// ----------------------------------------------------------------------------
// Channel Beat — one cycle's worth of data on a channel
// ----------------------------------------------------------------------------
export class ChannelBeat {
    constructor(channelType) {
        this.channelType = channelType;
        this.valid = false;
        this.portId = 0;
        this.signals = {};
    }

    static createReqBeat(params) {
        const beat = new ChannelBeat('req');
        beat.valid = true;
        beat.portId = params.portId || 0;
        beat.signals = {
            ReqVld: 1,
            ReqPortID: beat.portId,
            ReqCmd: params.cmdCode,
            ReqCmdName: params.cmdName,
            ReqAddr: params.address,
            ReqLen: params.lengthDW - 1,
            ReqTag: params.tag,
            ReqSrcPhysAccID: params.srcAccId,
            ReqDstPhysAccID: params.dstAccId,
            ReqNumBeats: params.numBeats - 1,
            ReqVC: params.vc || 0,
            ReqPool: params.pool || 0,
            ReqAttr: params.attr || 0,
            ReqASI: params.asi || 0,
            ReqMetaData: params.metaData || 0,
        };
        return beat;
    }

    static createOrigDataBeat(params) {
        const beat = new ChannelBeat('odata');
        beat.valid = true;
        beat.portId = params.portId || 0;
        beat.signals = {
            OrigDataVld: 1,
            OrigDataPortID: beat.portId,
            OrigData: params.data || new Uint8Array(64),
            OrigDataByteEn: params.byteEn || new Uint8Array(64).fill(1),
            OrigDataOffset: params.offset,
            OrigDataLast: params.isLast ? 1 : 0,
            OrigDataVC: params.vc || 0,
            OrigDataPool: params.pool || 0,
        };
        return beat;
    }

    static createRdRspBeat(params) {
        const beat = new ChannelBeat('rdrsp');
        beat.valid = true;
        beat.portId = params.portId || 0;
        beat.signals = {
            RdRspVld: 1,
            RdRspPortID: beat.portId,
            RdRspTag: params.tag,
            RdRspSrcPhysAccID: params.srcAccId,
            RdRspDstPhysAccID: params.dstAccId,
            RdRspData: params.data || new Uint8Array(64),
            RdRspStatus: params.status || 0,
            RdRspOffset: params.offset,
            RdRspNumBeats: params.numBeats - 1,
            RdRspLast: params.isLast ? 1 : 0,
            RdRspDataError: params.dataError || 0,
            RdRspVC: params.vc || 0,
            RdRspPool: params.pool || 0,
        };
        return beat;
    }

    static createWrRspBeat(params) {
        const beat = new ChannelBeat('wrrsp');
        beat.valid = true;
        beat.portId = params.portId || 0;
        beat.signals = {
            WrRspVld: 1,
            WrRspPortID: beat.portId,
            WrRspTag: params.tag,
            WrRspSrcPhysAccID: params.srcAccId,
            WrRspDstPhysAccID: params.dstAccId,
            WrRspStatus: params.status || 0,
            WrRspVC: params.vc || 0,
            WrRspPool: params.pool || 0,
        };
        return beat;
    }

    static idle(channelType) {
        return new ChannelBeat(channelType);
    }
}

// ----------------------------------------------------------------------------
// UPLI Channel — a single directional channel with credit tracking
// ----------------------------------------------------------------------------
export class UPLIChannel {
    constructor(channelDef, numPorts = 4) {
        this.def = channelDef;
        this.numPorts = numPorts;

        // Credit managers per port
        this.credits = [];
        for (let p = 0; p < numPorts; p++) {
            this.credits.push(new CreditManager());
        }

        // Current beat on the channel
        this.currentBeat = ChannelBeat.idle(channelDef.id);

        // TDM state
        this.tdmPhase = 0;
        this.tdmInitialized = false;
    }

    reset() {
        this.credits.forEach(c => c.reset());
        this.currentBeat = ChannelBeat.idle(this.def.id);
        this.tdmPhase = 0;
        this.tdmInitialized = false;
    }

    // Initialize TDM phase from first valid beat
    initTDM(portId) {
        if (!this.tdmInitialized) {
            this.tdmPhase = portId;
            this.tdmInitialized = true;
        }
    }

    // Advance TDM by one cycle
    advanceTDM() {
        if (this.tdmInitialized) {
            this.tdmPhase = (this.tdmPhase + 1) % this.numPorts;
        }
    }

    // Get current TDM port
    getCurrentTDMPort() {
        return this.tdmPhase;
    }

    // Can a beat for the given port be sent this cycle?
    canSendOnPort(portId) {
        if (!this.tdmInitialized) return true; // First beat sets TDM
        return this.getCurrentTDMPort() === portId;
    }

    // Set the current beat
    setBeat(beat) {
        this.currentBeat = beat;
        if (beat.valid && !this.tdmInitialized) {
            this.initTDM(beat.portId);
        }
    }

    // Clear the current beat
    clearBeat() {
        this.currentBeat = ChannelBeat.idle(this.def.id);
    }
}
