// ============================================================================
// Core Simulation Engine — Clock, state management, UPLI cycle processing
// ============================================================================

import { SIM_DEFAULTS, TX_STATES, CHANNELS, COMMANDS } from './constants.js';
import { Topology } from './topology.js';
import { UPLIChannel, ChannelBeat } from './upli-channel.js';
import { TransactionBuilder } from './transaction.js';

// ----------------------------------------------------------------------------
// Simulator
// ----------------------------------------------------------------------------
export class Simulator {
    constructor() {
        this.cycle = 0;
        this.running = false;
        this.speed = SIM_DEFAULTS.cyclesPerSecond;
        this.intervalId = null;

        // System topology
        this.topology = new Topology(SIM_DEFAULTS.numAccelerators);

        // UPLI channels — one set per link direction (simplified: one Acc→Sw pair)
        // For the demo, we model the channels at the Originator-side UPLI interface
        this.channels = {
            req:    new UPLIChannel(CHANNELS.REQ),
            odata:  new UPLIChannel(CHANNELS.ORIG_DATA),
            rdrsp:  new UPLIChannel(CHANNELS.RD_RSP),
            wrrsp:  new UPLIChannel(CHANNELS.WR_RSP),
        };

        // Transaction queues
        this.pendingTransactions = [];   // Waiting to be sent
        this.activeTransactions = [];    // Currently in flight
        this.completedTransactions = []; // Done

        // Event log
        this.eventLog = [];

        // Credit init state
        this.creditInitComplete = false;
        this.creditInitCycle = 0;

        // Callbacks
        this.onCycleUpdate = null;
        this.onTransactionUpdate = null;
        this.onLogEvent = null;
        this.onCreditInit = null;
    }

    // ---- Control ----
    reset() {
        this.cycle = 0;
        this.running = false;
        this.stop();
        Object.values(this.channels).forEach(ch => ch.reset());
        this.pendingTransactions = [];
        this.activeTransactions = [];
        this.completedTransactions = [];
        this.eventLog = [];
        this.creditInitComplete = false;
        this.creditInitCycle = 0;
        this.topology = new Topology(SIM_DEFAULTS.numAccelerators);
        this.startCreditInit();
    }

    play() {
        if (this.running) return;
        this.running = true;
        this.intervalId = setInterval(() => this.step(), 1000 / this.speed);
    }

    pause() {
        this.running = false;
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }

    stop() {
        this.pause();
    }

    setSpeed(speed) {
        this.speed = Math.max(0.5, Math.min(20, speed));
        if (this.running) {
            this.pause();
            this.play();
        }
    }

    // ---- Credit Initialization ----
    startCreditInit() {
        Object.values(this.channels).forEach(ch => {
            ch.credits.forEach(cm => cm.startInit());
        });
        this.creditInitCycle = 0;
        this.creditInitComplete = false;
        this.logEvent('system', `Credit initialization started`);
    }

    processCreditInit() {
        let allDone = true;
        for (const [chName, ch] of Object.entries(this.channels)) {
            for (let p = 0; p < ch.numPorts; p++) {
                const cm = ch.credits[p];
                if (!cm.initDone) {
                    const done = cm.releaseInitCredit();
                    if (!done) allDone = false;
                    if (done && !this._creditInitLogged?.[`${chName}_${p}`]) {
                        if (!this._creditInitLogged) this._creditInitLogged = {};
                        this._creditInitLogged[`${chName}_${p}`] = true;
                        this.logEvent('credit', `${ch.def.name} Port${p}: CreditInitDone (${cm.available} credits)`);
                    }
                }
            }
        }
        if (allDone && !this.creditInitComplete) {
            this.creditInitComplete = true;
            this._creditInitLogged = null;
            this.logEvent('system', `All credit initialization complete — ready for transactions`);
            this.onCreditInit?.();
        }
    }

    // ---- Submit Transaction ----
    submitTransaction(params) {
        const { errors, transaction } = TransactionBuilder.create(params);
        if (errors.length > 0) {
            return { success: false, errors };
        }
        transaction.createdCycle = this.cycle;
        this.pendingTransactions.push(transaction);
        this.logEvent('system', `Transaction queued: ${COMMANDS[params.command].name} Acc${params.srcAccId}→Acc${params.dstAccId} @0x${params.address.toString(16)}`);
        this.onTransactionUpdate?.();
        return { success: true, transaction };
    }

    // ---- Single Cycle Step ----
    step() {
        this.cycle++;

        // Clear previous beat states
        Object.values(this.channels).forEach(ch => ch.clearBeat());

        // Phase 1: Credit init (if not done)
        if (!this.creditInitComplete) {
            this.processCreditInit();
            this._emitUpdate();
            return;
        }

        // Phase 2: Process credit returns for all channels
        this._processCreditReturns();

        // Phase 3: Advance TDM
        Object.values(this.channels).forEach(ch => ch.advanceTDM());

        // Phase 4: Try to issue pending transactions
        this._tryIssuePending();

        // Phase 5: Progress active transactions
        this._progressActiveTransactions();

        // Emit update
        this._emitUpdate();
    }

    // ---- Internal: Try to issue pending transactions ----
    _tryIssuePending() {
        if (this.pendingTransactions.length === 0) return;

        const tx = this.pendingTransactions[0];
        const reqCh = this.channels.req;
        const portId = tx.portId;

        // Check TDM
        if (!reqCh.canSendOnPort(portId)) {
            return; // Wait for our TDM slot
        }

        // Check request credit
        const reqCredit = reqCh.credits[portId];
        if (!reqCredit.canConsume()) {
            if (tx.state !== TX_STATES.WAITING_CREDITS) {
                tx.setState(TX_STATES.WAITING_CREDITS, this.cycle);
                this.logEvent('system', `${tx.label}: Waiting for Request credit on Port${portId}`);
            }
            return;
        }

        // For writes/atomics, also check OrigData credits for ALL beats
        if (tx.needsOrigData) {
            const odataCh = this.channels.odata;
            const odataCredit = odataCh.credits[portId];
            if (odataCredit.available < tx.numBeats) {
                if (tx.state !== TX_STATES.WAITING_CREDITS) {
                    tx.setState(TX_STATES.WAITING_CREDITS, this.cycle);
                    this.logEvent('system', `${tx.label}: Waiting for OrigData credits (need ${tx.numBeats}, have ${odataCredit.available})`);
                }
                return;
            }
        }

        // Allocate tag
        const srcAcc = this.topology.getAccelerator(tx.srcAccId);
        tx.tag = srcAcc.allocateTag();

        // Consume request credit
        tx.reqCreditInfo = reqCredit.consume();

        // Send request beat
        const reqBeat = tx.makeReqBeat();
        reqCh.setBeat(reqBeat);

        // If has orig data, consume first beat credit and send first OrigData beat
        if (tx.needsOrigData) {
            const odataCh = this.channels.odata;
            const odataCredit = odataCh.credits[portId];
            const creditInfo = odataCredit.consume();
            tx.origDataCreditInfos.push(creditInfo);
            const odataBeat = tx.makeOrigDataBeat(0);
            odataCh.setBeat(odataBeat);
            tx.origDataBeatsSent = 1;

            this.logEvent('req', `${tx.label}: Req sent — ${tx.command.name} @0x${tx.address.toString(16)} Acc${tx.srcAccId}→Acc${tx.dstAccId}`);
            this.logEvent('odata', `${tx.label}: OrigData Beat 0/${tx.numBeats - 1} sent`);
        } else {
            this.logEvent('req', `${tx.label}: Req sent — ${tx.command.name} @0x${tx.address.toString(16)} Acc${tx.srcAccId}→Acc${tx.dstAccId}`);
        }

        // Move from pending to active
        this.pendingTransactions.shift();
        this.activeTransactions.push(tx);

        if (tx.needsOrigData && tx.numBeats > 1) {
            tx.setState(TX_STATES.ORIGDATA_SENDING, this.cycle);
        } else {
            tx.setState(TX_STATES.IN_TRANSIT_TO_SW, this.cycle);
            tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
        }
    }

    // ---- Internal: Progress active transactions ----
    _progressActiveTransactions() {
        for (const tx of this.activeTransactions) {
            switch (tx.state) {
                case TX_STATES.ORIGDATA_SENDING:
                    this._progressOrigData(tx);
                    break;
                case TX_STATES.IN_TRANSIT_TO_SW:
                    this._progressTransit(tx, TX_STATES.AT_SWITCH);
                    break;
                case TX_STATES.AT_SWITCH:
                    this._progressSwitch(tx);
                    break;
                case TX_STATES.IN_TRANSIT_TO_DST:
                    this._progressTransit(tx, TX_STATES.AT_COMPLETER);
                    break;
                case TX_STATES.AT_COMPLETER:
                    this._progressCompleter(tx);
                    break;
                case TX_STATES.PROCESSING:
                    this._progressProcessing(tx);
                    break;
                case TX_STATES.RSP_SENDING:
                case TX_STATES.RSP_DATA_SENDING:
                    this._progressRspSending(tx);
                    break;
                case TX_STATES.IN_TRANSIT_RSP_SW:
                    this._progressTransit(tx, TX_STATES.RSP_AT_SWITCH);
                    break;
                case TX_STATES.RSP_AT_SWITCH:
                    this._progressRspSwitch(tx);
                    break;
                case TX_STATES.IN_TRANSIT_RSP_DST:
                    this._progressTransit(tx, TX_STATES.COMPLETE);
                    break;
            }
        }

        // Clean up completed
        const newlyCompleted = this.activeTransactions.filter(tx => tx.isComplete);
        for (const tx of newlyCompleted) {
            const srcAcc = this.topology.getAccelerator(tx.srcAccId);
            srcAcc.releaseTag(tx.tag);
            this.completedTransactions.push(tx);
            this.logEvent('system', `${tx.label}: COMPLETE (${tx.completedCycle - tx.createdCycle} cycles)`);
        }
        this.activeTransactions = this.activeTransactions.filter(tx => !tx.isComplete);
        if (newlyCompleted.length > 0) this.onTransactionUpdate?.();
    }

    _progressOrigData(tx) {
        const odataCh = this.channels.odata;
        const portId = tx.portId;

        if (!odataCh.canSendOnPort(portId)) return;

        const beatIdx = tx.origDataBeatsSent;
        if (beatIdx < tx.numBeats) {
            const odataCredit = odataCh.credits[portId];
            const creditInfo = odataCredit.consume();
            tx.origDataCreditInfos.push(creditInfo);

            const beat = tx.makeOrigDataBeat(beatIdx);
            odataCh.setBeat(beat);
            tx.origDataBeatsSent++;

            this.logEvent('odata', `${tx.label}: OrigData Beat ${beatIdx}/${tx.numBeats - 1} sent${beatIdx === tx.numBeats - 1 ? ' (LAST)' : ''}`);

            if (tx.origDataBeatsSent >= tx.numBeats) {
                tx.setState(TX_STATES.IN_TRANSIT_TO_SW, this.cycle);
                tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
            }
        }
    }

    _progressTransit(tx, nextState) {
        tx.transitDelay--;
        if (tx.transitDelay <= 0) {
            tx.setState(nextState, this.cycle);
            if (nextState === TX_STATES.AT_SWITCH) {
                this.logEvent('system', `${tx.label}: Arrived at Switch`);
            } else if (nextState === TX_STATES.AT_COMPLETER) {
                this.logEvent('system', `${tx.label}: Arrived at Completer (Acc${tx.dstAccId})`);
                tx.processDelay = SIM_DEFAULTS.completerProcessingLatency;
                tx.setState(TX_STATES.PROCESSING, this.cycle);
            } else if (nextState === TX_STATES.RSP_AT_SWITCH) {
                this.logEvent('system', `${tx.label}: Response arrived at Switch`);
            } else if (nextState === TX_STATES.COMPLETE) {
                // Deliver final response to originator
                this._deliverFinalResponse(tx);
            }
        }
    }

    _progressSwitch(tx) {
        // Route lookup
        const egressPort = this.topology.switch.lookupRoute(tx.dstAccId);
        this.logEvent('system', `${tx.label}: Switch routing DstAcc${tx.dstAccId} → egressPort ${egressPort}`);
        tx.setState(TX_STATES.IN_TRANSIT_TO_DST, this.cycle);
        tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
    }

    _progressCompleter(tx) {
        tx.processDelay = SIM_DEFAULTS.completerProcessingLatency;
        tx.setState(TX_STATES.PROCESSING, this.cycle);
        this.logEvent('system', `${tx.label}: Completer processing (${tx.processDelay} cycles)`);
    }

    _progressProcessing(tx) {
        tx.processDelay--;
        if (tx.processDelay <= 0) {
            // Execute the operation on memory
            const dstAcc = this.topology.getAccelerator(tx.dstAccId);
            this._executeAtCompleter(tx, dstAcc);

            // Return request credit
            const reqCredit = this.channels.req.credits[tx.portId];
            reqCredit.scheduleReturn(tx.reqCreditInfo, 2);

            // Return OrigData credits
            if (tx.needsOrigData) {
                for (const ci of tx.origDataCreditInfos) {
                    this.channels.odata.credits[tx.portId].scheduleReturn(ci, 2);
                }
            }

            tx.setState(TX_STATES.RSP_SENDING, this.cycle);
            this.logEvent('system', `${tx.label}: Processing complete, sending response`);
        }
    }

    _executeAtCompleter(tx, dstAcc) {
        if (tx.commandKey === 'READ') {
            // Read from memory
            tx.responseData = [];
            for (let b = 0; b < tx.rspNumBeats; b++) {
                const offset = b * SIM_DEFAULTS.bytesPerBeat;
                const data = dstAcc.memory.read(tx.address + offset, SIM_DEFAULTS.bytesPerBeat);
                tx.responseData.push(data);
            }
        } else if (tx.commandKey === 'WRITE' || tx.commandKey === 'WRITE_FULL') {
            // Write to memory
            for (let b = 0; b < tx.numBeats; b++) {
                const offset = b * SIM_DEFAULTS.bytesPerBeat;
                const data = new Uint8Array(SIM_DEFAULTS.bytesPerBeat);
                data.fill(tx.dataPattern + b);
                dstAcc.memory.write(tx.address + offset, data);
            }
        } else if (tx.commandKey === 'ATOMIC_R') {
            const result = dstAcc.memory.atomicReadModifyWrite(tx.address, tx.dataPattern, 0);
            tx.responseData = [result];
        } else if (tx.commandKey === 'ATOMIC_NR') {
            dstAcc.memory.atomicReadModifyWrite(tx.address, tx.dataPattern, 0);
        }
        tx.responseStatus = 0; // OKAY
    }

    _progressRspSending(tx) {
        if (tx.rspChannel === 'read') {
            // Read Response — may have multiple beats
            const rdrspCh = this.channels.rdrsp;
            const portId = tx.portId;

            if (!rdrspCh.canSendOnPort(portId)) return;

            // Check credit
            const rspCredit = rdrspCh.credits[portId];
            if (!rspCredit.canConsume()) return;

            const beatIdx = tx.rspBeatsSent;
            tx.rspCreditInfo = rspCredit.consume();

            const data = tx.responseData[beatIdx] || new Uint8Array(64);
            const beat = tx.makeRdRspBeat(beatIdx, data);
            rdrspCh.setBeat(beat);
            tx.rspBeatsSent++;

            this.logEvent('rdrsp', `${tx.label}: RdRsp Beat ${beatIdx}/${tx.rspNumBeats - 1} — Status: OKAY${beatIdx === tx.rspNumBeats - 1 ? ' (LAST)' : ''}`);

            // Schedule credit return for response
            rspCredit.scheduleReturn(tx.rspCreditInfo, 2);

            if (tx.rspBeatsSent >= tx.rspNumBeats) {
                tx.setState(TX_STATES.IN_TRANSIT_RSP_SW, this.cycle);
                tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
            } else {
                tx.setState(TX_STATES.RSP_DATA_SENDING, this.cycle);
            }
        } else {
            // Write Response — always single beat
            const wrrspCh = this.channels.wrrsp;
            const portId = tx.portId;

            if (!wrrspCh.canSendOnPort(portId)) return;

            const rspCredit = wrrspCh.credits[portId];
            if (!rspCredit.canConsume()) return;

            tx.rspCreditInfo = rspCredit.consume();
            const beat = tx.makeWrRspBeat();
            wrrspCh.setBeat(beat);

            this.logEvent('wrrsp', `${tx.label}: WrRsp — Status: OKAY`);

            rspCredit.scheduleReturn(tx.rspCreditInfo, 2);

            tx.setState(TX_STATES.IN_TRANSIT_RSP_SW, this.cycle);
            tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
        }
    }

    _progressRspSwitch(tx) {
        this.logEvent('system', `${tx.label}: Response routed through Switch → Acc${tx.srcAccId}`);
        tx.setState(TX_STATES.IN_TRANSIT_RSP_DST, this.cycle);
        tx.transitDelay = SIM_DEFAULTS.switchRoutingLatency;
    }

    _deliverFinalResponse(tx) {
        tx.setState(TX_STATES.COMPLETE, this.cycle);
    }

    // ---- Credit Returns ----
    _processCreditReturns() {
        for (const [chName, ch] of Object.entries(this.channels)) {
            for (let p = 0; p < ch.numPorts; p++) {
                const returned = ch.credits[p].processPendingReturns();
                for (const cr of returned) {
                    this.logEvent('credit', `${ch.def.name} Port${p}: Credit returned (${cr.type})`);
                }
            }
        }
    }

    // ---- Logging ----
    logEvent(channel, message) {
        const entry = { cycle: this.cycle, channel, message, timestamp: Date.now() };
        this.eventLog.push(entry);
        this.onLogEvent?.(entry);
    }

    // ---- Emit Update ----
    _emitUpdate() {
        this.onCycleUpdate?.({
            cycle: this.cycle,
            channels: this.channels,
            activeTransactions: this.activeTransactions,
            pendingTransactions: this.pendingTransactions,
            completedTransactions: this.completedTransactions,
            creditInitComplete: this.creditInitComplete,
        });
    }

    // ---- State getters ----
    getAllTransactions() {
        return [...this.activeTransactions, ...this.completedTransactions];
    }

    getChannelState(channelId) {
        return this.channels[channelId];
    }

    getCreditState(channelId, portId) {
        return this.channels[channelId]?.credits[portId];
    }
}
