// ============================================================================
// UALink UPLI Protocol Constants
// Extracted from UALink_200 Rev 1.0 Specification
// ============================================================================

export const COMMANDS = {
    READ:           { code: 0x03, name: 'Read',         hasOrigData: false, rspChannel: 'read',  color: '#00d4ff' },
    WRITE:          { code: 0x28, name: 'Write',        hasOrigData: true,  rspChannel: 'write', color: '#00ff88' },
    WRITE_FULL:     { code: 0x29, name: 'WriteFull',    hasOrigData: true,  rspChannel: 'write', color: '#00cc6a' },
    UPLI_WRITE_MSG: { code: 0x2A, name: 'UPLI WrMsg',  hasOrigData: true,  rspChannel: 'write', color: '#bb88ff' },
    ATOMIC_R:       { code: 0x30, name: 'AtomicR',      hasOrigData: true,  rspChannel: 'read',  color: '#ffaa00' },
    ATOMIC_NR:      { code: 0x32, name: 'AtomicNR',     hasOrigData: true,  rspChannel: 'write', color: '#ff8800' },
};

// Lookup by code
export const COMMAND_BY_CODE = {};
for (const [key, val] of Object.entries(COMMANDS)) {
    COMMAND_BY_CODE[val.code] = { ...val, key };
}

// ReqCmd bit patterns
export const CMD_BITS = {
    HAS_ORIG_DATA_BIT: 5,  // ReqCmd[5]=1 → command transfers data on OrigData channel
    TYPE_MASK: 0x30,
    TYPE_READ: 0x00,        // ReqCmd[5:4]=00 → Read class
    TYPE_WRITE: 0x20,       // ReqCmd[5:4]=10 → Write class
    TYPE_ATOMIC: 0x30,      // ReqCmd[5:4]=11 → Atomic class
};

// Response Status Codes (RdRspStatus / WrRspStatus)
export const RSP_STATUS = {
    OKAY:                 { code: 0b0000, name: 'OKAY',                 color: '#00ff88' },
    TARGET_ABORT:         { code: 0b0010, name: 'TARGET_ABORT',         color: '#ff4466' },
    DECODE_ERROR:         { code: 0b0011, name: 'DECODE_ERROR',         color: '#ff4466' },
    PROTECTION_VIOLATION: { code: 0b0110, name: 'PROTECTION_VIOLATION', color: '#ff4466' },
    CMPTO:                { code: 0b1000, name: 'CMPTO',                color: '#ff8800' },
    ISOLATE:              { code: 0b1001, name: 'ISOLATE',              color: '#ff0044' },
};

// Signal field sizes (bits)
export const SIGNAL_SIZES = {
    ReqVld: 1,
    ReqPortID: 2,
    ReqASI: 2,
    ReqAuthTag: 64,
    ReqSrcPhysAccID: 10,
    ReqDstPhysAccID: 10,
    ReqTag: 11,
    ReqNumBeats: 2,
    ReqAddr: 57,
    ReqCmd: 6,
    ReqLen: 6,
    ReqAttr: 8,
    ReqMetaData: 8,
    ReqVC: 2,
    ReqPool: 1,

    OrigDataVld: 1,
    OrigDataPortID: 2,
    OrigData: 512,
    OrigDataByteEn: 64,
    OrigDataOffset: 2,
    OrigDataLast: 1,
    OrigDataVC: 2,
    OrigDataPool: 1,

    RdRspVld: 1,
    RdRspPortID: 2,
    RdRspSrcPhysAccID: 10,
    RdRspDstPhysAccID: 10,
    RdRspTag: 11,
    RdRspNumBeats: 2,
    RdRspData: 512,
    RdRspStatus: 4,
    RdRspOffset: 2,
    RdRspLast: 1,
    RdRspDataError: 1,
    RdRspVC: 2,
    RdRspPool: 1,

    WrRspVld: 1,
    WrRspPortID: 2,
    WrRspSrcPhysAccID: 10,
    WrRspDstPhysAccID: 10,
    WrRspTag: 11,
    WrRspStatus: 4,
    WrRspVC: 2,
    WrRspPool: 1,
};

// Bifurcation modes
export const BIFURCATION = {
    X4: { ports: 1, label: 'x4 (1 port)' },
    X2: { ports: 2, label: 'x2 (2 ports)' },
    X1: { ports: 4, label: 'x1 (4 ports)' },
};

// Default simulation parameters
export const SIM_DEFAULTS = {
    bifurcation: 'X1',
    numAccelerators: 2,
    creditsPerPortPerChannel: 8,
    poolCreditsPerPort: 4,
    vcCreditsPerPort: 4,
    numVirtualChannels: 1,           // Simplified: 1 active VC
    switchRoutingLatency: 2,         // cycles
    completerProcessingLatency: 4,   // cycles
    maxOutstandingTags: 2048,        // 11-bit tag space
    maxAddr: 0xFFFF,                 // Simplified address space for demo
    cyclesPerSecond: 2,              // Default playback speed
    maxBeatsPerTransaction: 4,
    bytesPerBeat: 64,
    maxTransactionBytes: 256,
    alignmentBoundary: 256,
};

// Channel definitions
export const CHANNELS = {
    REQ:       { id: 'req',     name: 'Request',           dir: 'orig→cmp', color: '#00d4ff', icon: '→' },
    ORIG_DATA: { id: 'odata',   name: 'Originator Data',   dir: 'orig→cmp', color: '#00ff88', icon: '⇒' },
    RD_RSP:    { id: 'rdrsp',   name: 'Read Response/Data', dir: 'cmp→orig', color: '#ffaa00', icon: '←' },
    WR_RSP:    { id: 'wrrsp',   name: 'Write Response',    dir: 'cmp→orig', color: '#ff6644', icon: '⇐' },
};

// Atomic OpSize encoding
export const ATOMIC_OP_SIZE = {
    0b00: { bits: 32, bytes: 4, name: '32-bit' },
    0b01: { bits: 64, bytes: 8, name: '64-bit' },
    0b10: { bits: 16, bytes: 2, name: '16-bit' },
    0b11: { bits:  8, bytes: 1, name: '8-bit'  },
};

// Transaction states
export const TX_STATES = {
    IDLE:               'IDLE',
    WAITING_CREDITS:    'WAITING_CREDITS',
    REQ_SENDING:        'REQ_SENDING',
    ORIGDATA_SENDING:   'ORIGDATA_SENDING',
    IN_TRANSIT_TO_SW:   'IN_TRANSIT_TO_SW',
    AT_SWITCH:          'AT_SWITCH',
    ROUTING:            'ROUTING',
    IN_TRANSIT_TO_DST:  'IN_TRANSIT_TO_DST',
    AT_COMPLETER:       'AT_COMPLETER',
    PROCESSING:         'PROCESSING',
    RSP_SENDING:        'RSP_SENDING',
    RSP_DATA_SENDING:   'RSP_DATA_SENDING',
    IN_TRANSIT_RSP_SW:  'IN_TRANSIT_RSP_SW',
    RSP_AT_SWITCH:      'RSP_AT_SWITCH',
    RSP_ROUTING:        'RSP_ROUTING',
    IN_TRANSIT_RSP_DST: 'IN_TRANSIT_RSP_DST',
    COMPLETE:           'COMPLETE',
};

// Preset scenarios
export const PRESETS = [
    {
        name: '64B Read',
        description: 'Simple 64-byte read from Acc0 to Acc1',
        transaction: {
            command: 'READ',
            srcAccId: 0,
            dstAccId: 1,
            address: 0x0100,
            lengthDW: 16,
        }
    },
    {
        name: '256B Read (4 beats)',
        description: '256-byte multi-beat read',
        transaction: {
            command: 'READ',
            srcAccId: 0,
            dstAccId: 1,
            address: 0x0200,
            lengthDW: 64,
        }
    },
    {
        name: '64B Write',
        description: 'Single-beat write',
        transaction: {
            command: 'WRITE',
            srcAccId: 0,
            dstAccId: 1,
            address: 0x0300,
            lengthDW: 16,
            dataPattern: 0xAB,
        }
    },
    {
        name: '256B WriteFull',
        description: '256-byte full write (4 beats, all byte enables on)',
        transaction: {
            command: 'WRITE_FULL',
            srcAccId: 0,
            dstAccId: 1,
            address: 0x0400,
            lengthDW: 64,
            dataPattern: 0xCD,
        }
    },
    {
        name: 'AtomicR (Fetch-Add)',
        description: 'Atomic read-modify-write returning original value',
        transaction: {
            command: 'ATOMIC_R',
            srcAccId: 0,
            dstAccId: 1,
            address: 0x0500,
            lengthDW: 2,
            dataPattern: 0x01,
        }
    },
    {
        name: 'Back-to-back Reads',
        description: 'Two reads pipelined — shows reads can overlap',
        transactions: [
            { command: 'READ', srcAccId: 0, dstAccId: 1, address: 0x0600, lengthDW: 16 },
            { command: 'READ', srcAccId: 0, dstAccId: 1, address: 0x0700, lengthDW: 16 },
        ]
    },
    {
        name: 'Write then Read',
        description: 'Write followed by Read to same 256B region — shows ordering',
        transactions: [
            { command: 'WRITE', srcAccId: 0, dstAccId: 1, address: 0x0800, lengthDW: 16, dataPattern: 0xEF },
            { command: 'READ',  srcAccId: 0, dstAccId: 1, address: 0x0800, lengthDW: 16 },
        ]
    },
];
