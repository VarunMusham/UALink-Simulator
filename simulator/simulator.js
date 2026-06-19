// ============================================================================
// UALink UPLI + Transaction Layer (TL) Simulator Engine
// ============================================================================

// ---- Constants ----
const COMMANDS = {
    READ:       {code:0x03,name:'Read',      mnem:'RD',  hasOrig:false,rspCh:'rdrsp',color:'#00d4ff',cmdBits:'000011',tlCmdCompressed:'000'},
    WRITE:      {code:0x28,name:'Write',     mnem:'WR',  hasOrig:true, rspCh:'wrrsp',color:'#00ff88',cmdBits:'101000',tlCmdCompressed:'100'},
    WRITE_FULL: {code:0x29,name:'WriteFull', mnem:'WRF', hasOrig:true, rspCh:'wrrsp',color:'#00cc6a',cmdBits:'101001',tlCmdCompressed:'110'},
    ATOMIC_R:   {code:0x30,name:'AtomicR',   mnem:'ATR', hasOrig:true, rspCh:'rdrsp',color:'#ffaa00',cmdBits:'110000',tlCmdCompressed:null},
    ATOMIC_NR:  {code:0x32,name:'AtomicNR',  mnem:'ATNR',hasOrig:true, rspCh:'wrrsp',color:'#ff8800',cmdBits:'110010',tlCmdCompressed:null},
};

const CFG = {
    creditsPerCh:8, poolCredits:4, vcCredits:4,
    propDelay:1, completerLat:4,
    maxTags:2048, maxAddr:0xFFFF, maxBeats:4, bytesPerBeat:64, maxTxBytes:256, alignBoundary:256,
    // TL config
    tlCreditsReqCmd:8, tlCreditsRspCmd:16, tlCreditsReqData:20, tlCreditsRspData:20,
    tlPoolCreditsReqCmd:4, tlPoolCreditsRspCmd:8, tlPoolCreditsReqData:10, tlPoolCreditsRspData:10,
    tlCacheWays:4,
    tlMaxReqsPerFlit:4, tlMaxRspsPerFlit:8,
};

const TX_STATES = {
    IDLE:'IDLE', WAIT_CREDIT:'WAIT_CREDIT',
    REQ_SEND:'REQ_SEND', ODATA_SEND:'ODATA_SEND',
    TL_ENCODE:'TL_ENCODE',
    TRANSIT_FWD:'TRANSIT_FWD',
    TL_DECODE:'TL_DECODE',
    PROCESSING:'PROCESSING',
    RSP_SEND:'RSP_SEND', RSP_DATA:'RSP_DATA',
    TL_RSP_ENCODE:'TL_RSP_ENCODE',
    TRANSIT_RSP:'TRANSIT_RSP',
    TL_RSP_DECODE:'TL_RSP_DECODE',
    COMPLETE:'COMPLETE',
};
const S = TX_STATES;
const STATE_COLORS = {
    IDLE:'#64748b',WAIT_CREDIT:'#ff4466',REQ_SEND:'#00d4ff',ODATA_SEND:'#00ff88',
    TL_ENCODE:'#a78bfa',TRANSIT_FWD:'#8b5cf6',TL_DECODE:'#c084fc',
    PROCESSING:'#f59e0b',RSP_SEND:'#ffaa00',RSP_DATA:'#ffaa00',
    TL_RSP_ENCODE:'#a78bfa',TRANSIT_RSP:'#c084fc',TL_RSP_DECODE:'#e879f9',COMPLETE:'#00ff88',
};

const TL_FIELD_TYPES = {
    FC_NOP:  {ftype:0x0,name:'FC/NOP',sectors:1,color:'var(--tl-nop)'},
    UNCOMP_REQ: {ftype:0x1,name:'Uncomp Req',sectors:4,color:'var(--tl-ctrl)'},
    UNCOMP_RSP: {ftype:0x2,name:'Uncomp Rsp',sectors:2,color:'var(--ch-rdrsp)'},
    COMP_REQ:   {ftype:0x3,name:'Comp Req',sectors:2,color:'var(--tl-ctrl)'},
    COMP_RSP_SB:{ftype:0x4,name:'CRsp(SB)',sectors:1,color:'var(--ch-rdrsp)'},
    COMP_RSP_MB:{ftype:0x5,name:'CRsp(MB)',sectors:1,color:'var(--ch-wrrsp)'},
};

const PRESETS = [
    {name:'64B Read',desc:'Single-beat read — simplest UPLI transaction',tx:{command:'READ',src:0,dst:1,addr:0x100,lenDW:16},category:'upli'},
    {name:'256B Read (4 beats)',desc:'Multi-beat RdRsp — 4 data beats returned',tx:{command:'READ',src:0,dst:1,addr:0x200,lenDW:64},category:'upli'},
    {name:'64B Write',desc:'REQ + ODATA paired — single data beat',tx:{command:'WRITE',src:0,dst:1,addr:0x300,lenDW:16,data:0xAB},category:'upli'},
    {name:'256B WriteFull',desc:'4 sequential ODATA beats — all byte enables',tx:{command:'WRITE_FULL',src:0,dst:1,addr:0x400,lenDW:64,data:0xCD},category:'upli'},
    {name:'AtomicR (Fetch-Add)',desc:'RMW — uses ODATA + returns via RdRsp',tx:{command:'ATOMIC_R',src:0,dst:1,addr:0x500,lenDW:2,data:0x01},category:'upli'},
    {name:'Write→Read (Ordering)',desc:'Write then Read same address',txs:[
        {command:'WRITE',src:0,dst:1,addr:0x800,lenDW:16,data:0xEF},
        {command:'READ', src:0,dst:1,addr:0x800,lenDW:16},
    ],category:'upli'},
    {name:'Back-to-back Reads',desc:'Pipelined reads — credit pipelining',txs:[
        {command:'READ',src:0,dst:1,addr:0x600,lenDW:16},
        {command:'READ',src:0,dst:1,addr:0x700,lenDW:16},
    ],category:'upli'},
    // TL-focused presets
    {name:'TL: Uncompressed Read',desc:'4-sector uncompressed request → mandatory NOP → read response data half-flits',tx:{command:'READ',src:0,dst:1,addr:0x100,lenDW:16},category:'tl'},
    {name:'TL: 256B WriteFull Flit',desc:'4-sector req → 8 data half-flits → data-swap → next ctrl half-flit',tx:{command:'WRITE_FULL',src:0,dst:1,addr:0x400,lenDW:64,data:0xCD},category:'tl'},
    {name:'TL: Address Compression',desc:'Two reads to same 1MB region: first CLOAD=1, second compressed (2-sector)',txs:[
        {command:'READ',src:0,dst:1,addr:0x100,lenDW:16},
        {command:'READ',src:0,dst:1,addr:0x140,lenDW:16},
    ],category:'tl'},
    {name:'TL: Mixed Read+Write',desc:'Interleaved ops showing full TL packing',txs:[
        {command:'WRITE_FULL',src:0,dst:1,addr:0x400,lenDW:64,data:0xAA},
        {command:'READ',src:0,dst:1,addr:0x200,lenDW:64},
    ],category:'tl'},
    {name:'TL: Pacing Limit (4 Reads)',desc:'4 reads hitting request pacing limit (max 4 per flit)',txs:[
        {command:'READ',src:0,dst:1,addr:0x100,lenDW:16},
        {command:'READ',src:0,dst:1,addr:0x200,lenDW:16},
        {command:'READ',src:0,dst:1,addr:0x300,lenDW:16},
        {command:'READ',src:0,dst:1,addr:0x400,lenDW:16},
    ],category:'tl'},
];

// ---- Helpers ----
function hex(v,w=4){return '0x'+v.toString(16).toUpperCase().padStart(w,'0')}
function hexByte(v){return v.toString(16).padStart(2,'0')}
function dataHex(d,n=6){if(d instanceof Uint8Array)return Array.from(d.slice(0,n)).map(hexByte).join(' ')+(d.length>n?'...':'');return typeof d==='number'?'0x'+hexByte(d):'--'}
function bin(v,w){return v.toString(2).padStart(w,'0')}

// ---- Memory ----
class SimMemory{
    constructor(){this.data=new Uint8Array(CFG.maxAddr+1);for(let i=0;i<this.data.length;i++)this.data[i]=i&0xFF}
    read(a,l){const r=new Uint8Array(l);for(let i=0;i<l;i++)r[i]=this.data[(a+i)&CFG.maxAddr];return r}
    write(a,d){for(let i=0;i<d.length;i++)this.data[(a+i)&CFG.maxAddr]=d[i]}
}

// ---- Credit Manager (UPLI level) ----
class CreditManager{
    constructor(){this.vc=0;this.pool=0;this.total=CFG.creditsPerCh;this.initDone=false;this.pending=[];this.consumed=0;this.returned=0}
    get available(){return this.vc+this.pool}
    reset(){this.vc=0;this.pool=0;this.initDone=false;this.pending=[];this.consumed=0;this.returned=0}
    startInit(){this.vc=0;this.pool=0;this.initDone=false}
    releaseInit(){if(this.initDone)return true;if(this.vc+this.pool<this.total){if(this.pool<CFG.poolCredits)this.pool++;else this.vc++;return false}this.initDone=true;return true}
    canConsume(){return this.available>0&&this.initDone}
    consume(){if(this.pool>0){this.pool--;this.consumed++;return{type:'pool'}}if(this.vc>0){this.vc--;this.consumed++;return{type:'vc'}}return null}
    scheduleReturn(info,delay){this.pending.push({...info,delay})}
    processReturns(){const ret=[];this.pending=this.pending.filter(c=>{c.delay--;if(c.delay<=0){if(c.type==='pool')this.pool++;else this.vc++;this.returned++;ret.push(c);return false}return true});return ret}
}

// ---- TL Flow Control (4-class credit system) ----
class TLFlowControl{
    constructor(){
        this.classes = {
            reqCmd:  {pool:0,vc:0,total:CFG.tlCreditsReqCmd, poolTotal:CFG.tlPoolCreditsReqCmd, pending:[], consumed:0, returned:0},
            rspCmd:  {pool:0,vc:0,total:CFG.tlCreditsRspCmd, poolTotal:CFG.tlPoolCreditsRspCmd, pending:[], consumed:0, returned:0},
            reqData: {pool:0,vc:0,total:CFG.tlCreditsReqData,poolTotal:CFG.tlPoolCreditsReqData,pending:[], consumed:0, returned:0},
            rspData: {pool:0,vc:0,total:CFG.tlCreditsRspData,poolTotal:CFG.tlPoolCreditsRspData,pending:[], consumed:0, returned:0},
        };
        this.initDone = false;
        this.initComplete = false;
    }
    reset(){
        Object.values(this.classes).forEach(c=>{c.pool=0;c.vc=0;c.pending=[];c.consumed=0;c.returned=0});
        this.initDone=false;this.initComplete=false;
    }
    startInit(){this.initDone=false;this.initComplete=false;Object.values(this.classes).forEach(c=>{c.pool=0;c.vc=0})}
    releaseInit(){
        if(this.initComplete) return true;
        let allDone=true;
        Object.values(this.classes).forEach(c=>{
            if(c.pool+c.vc<c.total){
                if(c.pool<c.poolTotal)c.pool++;else c.vc++;
                if(c.pool+c.vc<c.total)allDone=false;
            }
        });
        if(allDone){this.initDone=true;this.initComplete=true}
        return allDone;
    }
    available(cls){const c=this.classes[cls];return c.pool+c.vc}
    canConsume(cls){return this.initDone&&this.available(cls)>0}
    consume(cls){
        const c=this.classes[cls];
        if(c.pool>0){c.pool--;c.consumed++;return{type:'pool',cls}}
        if(c.vc>0){c.vc--;c.consumed++;return{type:'vc',cls}}
        return null;
    }
    scheduleReturn(cls,info,delay){this.classes[cls].pending.push({...info,delay,cls})}
    processReturns(){
        const rets=[];
        Object.entries(this.classes).forEach(([k,c])=>{
            c.pending=c.pending.filter(p=>{
                p.delay--;
                if(p.delay<=0){if(p.type==='pool')c.pool++;else c.vc++;c.returned++;rets.push({...p,cls:k});return false}
                return true;
            });
        });
        return rets;
    }
}

// ---- TL Address Cache ----
class TLAddressCache{
    constructor(ways=CFG.tlCacheWays){
        this.ways=ways;this.entries={};this.lastHit=null;this.lastMiss=null;
        this.hits=0;this.misses=0;this.loads=0;
    }
    reset(){this.entries={};this.lastHit=null;this.lastMiss=null;this.hits=0;this.misses=0;this.loads=0}
    _key(accId){return accId.toString()}
    _regionAddr(addr){return addr>>>20} // top bits: addr[56:20] — we use addr[15:20] simplified
    load(accId,addr,way){
        const k=this._key(accId);
        if(!this.entries[k])this.entries[k]=new Array(this.ways).fill(null);
        const region=this._regionAddr(addr);
        this.entries[k][way%this.ways]={region,addr,valid:true};
        this.loads++;
    }
    lookup(accId,addr){
        const k=this._key(accId);
        if(!this.entries[k])return null;
        const region=this._regionAddr(addr);
        for(let w=0;w<this.ways;w++){
            const e=this.entries[k][w];
            if(e&&e.valid&&e.region===region){this.hits++;this.lastHit={accId,way:w,region};return{way:w,...e}}
        }
        this.misses++;this.lastMiss={accId,addr,region};
        return null;
    }
    getState(accId){
        const k=this._key(accId);
        return this.entries[k]||new Array(this.ways).fill(null);
    }
    canCompress(cmdKey,addr,lenDW){
        if(!COMMANDS[cmdKey].tlCmdCompressed) return false;
        const bytes = lenDW*4;
        if(bytes!==64&&bytes!==128&&bytes!==192&&bytes!==256) return false;
        if(addr%64!==0) return false;
        const s=Math.floor(addr/256),e=Math.floor((addr+bytes-1)/256);
        if(s!==e) return false;
        return true;
    }
}

// ---- TL Flit Model ----
class TLFlit{
    constructor(flitNum){
        this.flitNum=flitNum;
        this.sectors=new Array(16).fill(null); // 0-7=lower half, 8-15=upper half
        this.lowerType='ctrl'; // ctrl|data|nop|msg
        this.upperType='nop';  // ctrl|data|nop|msg
        this.fields=[];
        this.m0=0;this.m1=0; // message indicators
    }
    setSector(idx,field){this.sectors[idx]=field}
    getDescription(){
        const lower=this.sectors.slice(0,8);
        const upper=this.sectors.slice(8,16);
        const lTypes=lower.filter(s=>s).map(s=>s.type);
        const uTypes=upper.filter(s=>s).map(s=>s.type);
        return `Flit[${this.flitNum}] Lower:[${lTypes.join(',')||'NOP'}] Upper:[${uTypes.join(',')||'NOP'}]`;
    }
}

// ---- TL Encoder (UPLI → TL Flits) ----
class TLEncoder{
    constructor(cache,fc,log){
        this.cache=cache;this.fc=fc;this.log=log;
        this.flitCount=0;
        this.currentFlit=null;
        this.pendingDataHalfFlits=[];
        this.outstandingReqs=0; // for pacing
        this.reqsIssuedThisFlit=0;
        this.flitHistory=[];
        this.totalDataBytes=0;
        this.totalFlitBytes=0;
        this.compressions=0;
    }
    reset(){
        this.flitCount=0;this.currentFlit=null;this.pendingDataHalfFlits=[];
        this.outstandingReqs=0;this.reqsIssuedThisFlit=0;this.flitHistory=[];
        this.totalDataBytes=0;this.totalFlitBytes=0;this.compressions=0;
    }
    get efficiency(){return this.totalFlitBytes>0?(this.totalDataBytes/this.totalFlitBytes*100).toFixed(1):0}

    encodeRequest(tx){
        // Determine compression
        const canCompress = this.cache.canCompress(tx.cmdKey,tx.addr,tx.lenDW);
        const cacheHit = canCompress ? this.cache.lookup(tx.dstAcc,tx.addr) : null;
        const compressed = canCompress && cacheHit !== null;

        // Check pacing: max 4 outstanding
        const pacingOk = this.outstandingReqs < CFG.tlMaxReqsPerFlit;
        if(!pacingOk) return {encoded:false, reason:'pacing', detail:`Pacing limit: ${this.outstandingReqs}/${CFG.tlMaxReqsPerFlit} outstanding`};

        // Check TL FC credit
        if(!this.fc.canConsume('reqCmd')) return {encoded:false, reason:'credit', detail:'No TL ReqCmd credit'};
        const hasData = tx.cmd.hasOrig;
        if(hasData){
            const dataCreditsNeeded = Math.ceil(tx.numBeats*64/64); // 1 credit per 64B buffer
            if(this.fc.available('reqData')<dataCreditsNeeded) return {encoded:false,reason:'credit',detail:`Need ${dataCreditsNeeded} ReqData credits, have ${this.fc.available('reqData')}`};
        }

        // Consume credits
        const cmdCredit = this.fc.consume('reqCmd');
        const dataCredits=[];
        if(hasData){
            for(let i=0;i<tx.numBeats;i++) dataCredits.push(this.fc.consume('reqData'));
        }

        // Build the flit field
        const flit = this._getOrCreateFlit();
        let field;
        if(compressed){
            field = {
                type:'COMP_REQ', ftype:0x3, sectors:2, compressed:true,
                cmd:tx.cmd.tlCmdCompressed, cmdName:tx.cmd.name,
                vchan:tx.vc, asi:0, tag:tx.tag, pool:cmdCredit.type==='pool'?1:0,
                len:Math.ceil(tx.lenDW*4/64)-1, metadata:0,
                addr:(tx.addr>>>6)&0x3FFF, // addr[19:6]
                srcAccId:tx.srcAcc, dstAccId:tx.dstAcc,
                cway:cacheHit.way,
                _tx:tx, _color:tx.cmd.color
            };
            this.compressions++;
            this.log('tl',`TL ENCODE: Compressed ${tx.cmd.name} T${tx.tag} → 2-sector field (CWAY=${cacheHit.way}, region=${hex(cacheHit.region,4)})`,
                `Addr[19:6]=${hex(field.addr,4)} | Saved 2 sectors vs uncompressed`);
        }else{
            // Load cache if compressible command
            let cload=0, cway=0;
            if(COMMANDS[tx.cmdKey].tlCmdCompressed && tx.addr%64===0){
                cway = this._pickCacheWay(tx.dstAcc);
                cload = 1;
                this.cache.load(tx.dstAcc, tx.addr, cway);
                this.log('tl',`TL CACHE: CLOAD=1 → Loaded Addr[56:20]=${hex(this._regionAddr(tx.addr),4)} into Way ${cway} for AccID ${tx.dstAcc}`,
                    `Future requests to same 1MB region can use 2-sector compressed format`);
            }
            field = {
                type:'UNCOMP_REQ', ftype:0x1, sectors:4, compressed:false,
                cmd:bin(tx.cmd.code,6), cmdName:tx.cmd.name,
                vchan:tx.vc, asi:0, tag:tx.tag, pool:cmdCredit.type==='pool'?1:0,
                attr:tx.cmdKey.startsWith('READ')?0xFF:0x00,
                len:tx.lenDW-1, metadata:0,
                addr:tx.addr, srcAccId:tx.srcAcc, dstAccId:tx.dstAcc,
                cload, cway, numbeats:hasData?tx.numBeats-1:0,
                _tx:tx, _color:tx.cmd.color
            };
            this.log('tl',`TL ENCODE: Uncompressed ${tx.cmd.name} T${tx.tag} → 4-sector field | CLOAD=${cload} CWAY=${cway}`,
                `Full addr=${hex(tx.addr)} Tag=${tx.tag} Len=${tx.lenDW}DW`);
        }

        // Place in control half-flit (lower)
        this._placeControlField(flit, field);
        this.outstandingReqs++;
        this.reqsIssuedThisFlit++;

        // Queue data half-flits if needed
        if(hasData){
            for(let b=0;b<tx.numBeats;b++){
                const dataBuf = new Uint8Array(64);dataBuf.fill(tx.dataPattern+b);
                this.pendingDataHalfFlits.push({
                    type:'DATA', halfFlit:'data', beatIdx:b, totalBeats:tx.numBeats,
                    data:dataBuf, _tx:tx, _color:tx.cmd.color,
                    isLast:b===tx.numBeats-1,
                    dataCredit:dataCredits[b]
                });
                this.totalDataBytes += 64;
            }
            // Byte enables for Write (not WriteFull)
            if(tx.cmdKey==='WRITE'){
                this.pendingDataHalfFlits.push({
                    type:'BYTE_EN', halfFlit:'data', _tx:tx, _color:tx.cmd.color,
                    isLast:true
                });
            }
        }

        this.totalFlitBytes += (compressed?8:16); // field bytes
        this._finalizeFlit(flit);

        return {encoded:true, compressed, field, flit, dataCredits, cmdCredit};
    }

    encodeResponse(tx, beatIdx, isRead){
        if(!this.fc.canConsume('rspCmd')) return {encoded:false, reason:'credit'};
        if(isRead){
            const dataCreditsNeeded = 1;
            if(!this.fc.canConsume('rspData')) return {encoded:false, reason:'credit'};
        }

        const cmdCredit = this.fc.consume('rspCmd');
        let dataCredit = null;
        if(isRead) dataCredit = this.fc.consume('rspData');

        const flit = this._getOrCreateFlit();

        // Determine if can compress
        const status = 0; // OKAY
        const canCompressRsp = status === 0;
        const numBeats = isRead ? tx.rspNumBeats : 0;
        const isMultiBeat = numBeats > 1;

        let field;
        if(canCompressRsp && !isMultiBeat && isRead){
            // Compressed single-beat read response
            field = {
                type:'COMP_RSP_SB', ftype:0x4, sectors:1, compressed:true,
                vchan:tx.vc, tag:tx.tag, pool:cmdCredit.type==='pool'?1:0,
                offset:beatIdx, status:0, rdwr:1,
                _tx:tx, _color:'#ffaa00'
            };
        } else if(canCompressRsp) {
            // Compressed write or multi-beat read response
            field = {
                type:'COMP_RSP_MB', ftype:0x5, sectors:1, compressed:true,
                vchan:tx.vc, tag:tx.tag, pool:cmdCredit.type==='pool'?1:0,
                dstAccId:tx.srcAcc, len:isRead?numBeats-1:0,
                rdwr:isRead?1:0,
                _tx:tx, _color:isRead?'#ffaa00':'#ff6644'
            };
        } else {
            field = {
                type:'UNCOMP_RSP', ftype:0x2, sectors:2, compressed:false,
                vchan:tx.vc, tag:tx.tag, pool:cmdCredit.type==='pool'?1:0,
                len:isRead?numBeats-1:0, offset:beatIdx, status:0,
                rdwr:isRead?1:0, last:beatIdx===numBeats-1?1:0,
                srcAccId:tx.dstAcc, dstAccId:tx.srcAcc,
                _tx:tx, _color:isRead?'#ffaa00':'#ff6644'
            };
        }

        this._placeControlField(flit, field);

        // Queue data half-flits for read response
        if(isRead){
            for(let b=0;b<numBeats;b++){
                const data = tx.rspData[b] || new Uint8Array(64);
                this.pendingDataHalfFlits.push({
                    type:'RSP_DATA', halfFlit:'data', beatIdx:b, totalBeats:numBeats,
                    data, _tx:tx, _color:'#ffaa00', isLast:b===numBeats-1,
                    dataCredit:b===0?dataCredit:this.fc.consume('rspData')
                });
                this.totalDataBytes += 64;
            }
        }

        this.totalFlitBytes += field.sectors*4;
        this._finalizeFlit(flit);

        const logCh = isRead?'rdrsp':'wrrsp';
        this.log('tl',`TL ENCODE RSP: ${field.compressed?'Compressed':'Uncompressed'} ${isRead?'Read':'Write'} Rsp T${tx.tag} → ${field.sectors}-sector field`,
            `Tag=${tx.tag} Status=OKAY Pool=${field.pool}`);

        return {encoded:true, compressed:field.compressed, field, flit, cmdCredit, dataCredit};
    }

    // Generate the next TL flit including pending data half-flits
    generateFlit(){
        const flit = this._getOrCreateFlit();
        // Fill remaining sectors with NOPs in control, then process data queue
        this._finalizeFlit(flit);

        // Retire pacing: 1 request retires per flit
        if(this.outstandingReqs>0) this.outstandingReqs--;

        // Commit flit
        this.flitHistory.push(flit);
        if(this.flitHistory.length>20) this.flitHistory.shift();
        this.currentFlit = null;
        this.totalFlitBytes += 64;
        this.reqsIssuedThisFlit = 0;
        return flit;
    }

    _getOrCreateFlit(){
        if(!this.currentFlit){
            this.currentFlit = new TLFlit(this.flitCount++);
        }
        return this.currentFlit;
    }

    _placeControlField(flit, field){
        // Place in lower half-flit (sectors 0-7), find free slots
        const start = 0;
        let placed = false;
        for(let s=start;s<=8-field.sectors;s+=field.sectors>=4?4:field.sectors>=2?2:1){
            let canPlace=true;
            for(let i=0;i<field.sectors;i++){if(flit.sectors[s+i]){canPlace=false;break}}
            if(canPlace){
                for(let i=0;i<field.sectors;i++){
                    flit.sectors[s+i] = {type:field.type,field,sectorIdx:i,fieldStart:s};
                }
                field.startSector = s;
                flit.fields.push(field);
                placed=true;break;
            }
        }
        if(!placed){
            // Fill remaining lower with NOPs
            for(let s=0;s<8;s++){if(!flit.sectors[s])flit.sectors[s]={type:'FC_NOP',field:{type:'FC_NOP'},sectorIdx:0,fieldStart:s}}
        }
    }

    _finalizeFlit(flit){
        // Fill unfilled lower half sectors with NOPs
        for(let s=0;s<8;s++){
            if(!flit.sectors[s]) flit.sectors[s]={type:'FC_NOP',field:{type:'FC_NOP',ftype:0},sectorIdx:0,fieldStart:s};
        }

        // Upper half: data or mandatory NOP
        const hasDataFields = flit.fields.some(f=>f._tx&&(f._tx.cmd.hasOrig || f.type.includes('RSP')));
        if(this.pendingDataHalfFlits.length > 0){
            // Place up to 1 data half-flit (32 bytes = 8 sectors) in upper
            const d = this.pendingDataHalfFlits.shift();
            for(let s=8;s<16;s++){
                flit.sectors[s]={type:'DATA',field:d,sectorIdx:s-8,fieldStart:8};
            }
            flit.upperType='data';
        }else{
            // Mandatory NOP upper half
            for(let s=8;s<16;s++){
                if(!flit.sectors[s]) flit.sectors[s]={type:'MAND_NOP',field:{type:'FC_NOP'},sectorIdx:0,fieldStart:s};
            }
            flit.upperType='nop';
        }
    }

    _pickCacheWay(accId){
        const state = this.cache.getState(accId);
        // Find first invalid way
        for(let w=0;w<this.cache.ways;w++){
            if(!state[w]||!state[w].valid) return w;
        }
        // Round-robin if all valid
        return this.flitCount % this.cache.ways;
    }
    _regionAddr(addr){return addr>>>20}
}

// ---- Transaction ----
let _txId=0;
class Transaction{
    constructor(p){
        this.id=_txId++;this.cmd=COMMANDS[p.command];this.cmdKey=p.command;
        this.srcAcc=p.src;this.dstAcc=p.dst;this.addr=p.addr;this.lenDW=p.lenDW;
        this.dataPattern=p.data||0;this.tag=-1;this.portId=0;this.vc=0;
        this.lenBytes=this.lenDW*4;
        this.numBeats=Math.min(Math.ceil(this.lenBytes/CFG.bytesPerBeat),CFG.maxBeats);
        this.rspNumBeats=this.cmd.rspCh==='rdrsp'?this.numBeats:1;
        if(this.cmdKey==='ATOMIC_R'||this.cmdKey==='ATOMIC_NR'){this.numBeats=1;this.rspNumBeats=this.cmdKey==='ATOMIC_R'?1:0}
        this.state=S.IDLE;this.createdCycle=-1;this.completedCycle=-1;
        this.odataSent=0;this.rspSent=0;this.transitDelay=0;this.processDelay=0;
        this.rspData=[];this.reqCredit=null;this.odataCredits=[];this.rspCredit=null;
        this.stateLog=[];this.reqSentCycle=-1;this.rspStartCycle=-1;
        // TL state
        this.tlEncoded=false;this.tlCompressed=false;this.tlField=null;this.tlFlit=null;
        this.tlRspEncoded=false;
    }
    setState(s,cycle){this.stateLog.push({from:this.state,to:s,cycle});this.state=s;if(s===S.COMPLETE)this.completedCycle=cycle;if(s===S.TRANSIT_FWD&&this.reqSentCycle<0)this.reqSentCycle=cycle;if(s===S.RSP_SEND&&this.rspStartCycle<0)this.rspStartCycle=cycle}
    get isComplete(){return this.state===S.COMPLETE}
    get label(){return`T${this.tag>=0?this.tag:'?'}:${this.cmd.mnem}`}
    get stateLabel(){return this.state.replace(/_/g,' ')}
    get latency(){return this.completedCycle>=0?this.completedCycle-this.createdCycle:null}
}

// ---- Originator State ----
class OriginatorState{
    constructor(){this.tagsInUse=new Set();this.nextTag=0;this.pendingCount=0;this.tdmPhase=0;this.lastAction='Idle'}
    allocTag(){const t=this.nextTag;this.nextTag=(this.nextTag+1)%CFG.maxTags;this.tagsInUse.add(t);return t}
    releaseTag(t){this.tagsInUse.delete(t)}
    reset(){this.tagsInUse.clear();this.nextTag=0;this.pendingCount=0;this.tdmPhase=0;this.lastAction='Idle'}
}

// ---- Completer State ----
class CompleterState{
    constructor(){this.mem=new SimMemory();this.processing=null;this.lastAction='Idle';this.processedCount=0}
    reset(){this.mem=new SimMemory();this.processing=null;this.lastAction='Idle';this.processedCount=0}
}

// ---- Main Simulator ----
class Simulator{
    constructor(){
        this.cycle=0;this.running=false;this.speed=3;this.intervalId=null;
        this.channels={};
        ['req','odata','rdrsp','wrrsp'].forEach(ch=>{this.channels[ch]={credits:new CreditManager(),beat:null,creditSignal:null,name:ch}});
        this.orig=new OriginatorState();
        this.cmp=new CompleterState();
        this.pending=[];this.active=[];this.completed=[];
        this.log=[];this.creditInitDone=false;this.totalBytes=0;
        // TL
        this.tlFC_tx = new TLFlowControl(); // Originator's Tx TL FC
        this.tlFC_rx = new TLFlowControl(); // Completer's Tx TL FC (response direction)
        this.tlCache_tx = new TLAddressCache();
        this.tlCache_rx = new TLAddressCache();
        this.tlEncoder_tx = new TLEncoder(this.tlCache_tx, this.tlFC_tx, (ch,m,d)=>this._log(ch,m,d));
        this.tlEncoder_rx = new TLEncoder(this.tlCache_rx, this.tlFC_rx, (ch,m,d)=>this._log(ch,m,d));
        this.tlCurrentTxFlit = null;
        this.tlCurrentRxFlit = null;
        this.tlInitDone = false;
        this.onUpdate=null;this.onLog=null;
    }
    reset(){
        this.cycle=0;this.stop();
        Object.values(this.channels).forEach(ch=>{ch.credits.reset();ch.beat=null;ch.creditSignal=null});
        this.orig.reset();this.cmp.reset();
        this.pending=[];this.active=[];this.completed=[];this.log=[];
        this.creditInitDone=false;this.totalBytes=0;_txId=0;
        this.tlFC_tx.reset();this.tlFC_rx.reset();
        this.tlCache_tx.reset();this.tlCache_rx.reset();
        this.tlEncoder_tx.reset();this.tlEncoder_rx.reset();
        this.tlCurrentTxFlit=null;this.tlCurrentRxFlit=null;this.tlInitDone=false;
        this.startCreditInit();
    }
    play(){if(this.running)return;this.running=true;this.intervalId=setInterval(()=>this.step(),1000/this.speed)}
    pause(){this.running=false;if(this.intervalId){clearInterval(this.intervalId);this.intervalId=null}}
    stop(){this.pause()}
    setSpeed(s){this.speed=Math.max(0.5,Math.min(20,s));if(this.running){this.pause();this.play()}}

    startCreditInit(){
        Object.values(this.channels).forEach(ch=>ch.credits.startInit());
        this.tlFC_tx.startInit();this.tlFC_rx.startInit();
        this.creditInitDone=false;this.tlInitDone=false;
        this._log('internal','UPLI+TL RESET — Completer begins releasing credits on all channels + TL flow control initialization','');
    }

    submit(p){
        const bytes=p.lenDW*4;
        if(bytes>CFG.maxTxBytes)return'Max 256B per transaction';
        if(p.src===p.dst)return'Src ≠ Dst required';
        const s=Math.floor(p.addr/CFG.alignBoundary),e=Math.floor((p.addr+bytes-1)/CFG.alignBoundary);
        if(s!==e)return'Cannot cross 256B boundary';
        const tx=new Transaction(p);tx.createdCycle=this.cycle;
        this.pending.push(tx);this.orig.pendingCount=this.pending.length;
        const c=COMMANDS[p.command];
        this._log('internal',
            `ORIGINATOR: Queued ${c.name}(${hex(c.code,2)}) Addr=${hex(p.addr)} Len=${p.lenDW}DW(${bytes}B) Beats=${tx.numBeats}`,
            `Needs: 1 REQ credit${c.hasOrig?` + ${tx.numBeats} ODATA`:''}. Response on ${c.rspCh==='rdrsp'?'RdRsp':'WrRsp'}. TL: 1 ReqCmd${c.hasOrig?` + ${tx.numBeats} ReqData`:''} credits.`);
        return null;
    }

    step(){
        this.cycle++;
        Object.values(this.channels).forEach(ch=>{ch.beat=null;ch.creditSignal=null});
        this.orig.tdmPhase=(this.orig.tdmPhase+1)%4;
        if(!this.creditInitDone||!this.tlInitDone){this._doInit();this.onUpdate?.(this);return}
        this._doReturns();this._doTLReturns();this._doIssue();this._doProgress();
        // Complete
        const done=this.active.filter(t=>t.isComplete);
        done.forEach(t=>{
            this.completed.push(t);this.totalBytes+=t.lenBytes;
            this.orig.releaseTag(t.tag);
            const lat=t.latency;
            this._log('internal',
                `✅ ${t.label} COMPLETE — Latency: ${lat} cycles | Tag ${t.tag} released`,
                `TL: ${t.tlCompressed?'Compressed(2-sector)':'Uncompressed(4-sector)'} req encoding | Flit efficiency: ${this.tlEncoder_tx.efficiency}%`);
            this.orig.lastAction=`Completed ${t.label}`;
        });
        this.active=this.active.filter(t=>!t.isComplete);
        this.orig.pendingCount=this.pending.length;
        // Generate a TL flit each cycle if data pending
        if(this.tlEncoder_tx.pendingDataHalfFlits.length>0){
            this.tlCurrentTxFlit=this.tlEncoder_tx.generateFlit();
        }
        if(this.tlEncoder_rx.pendingDataHalfFlits.length>0){
            this.tlCurrentRxFlit=this.tlEncoder_rx.generateFlit();
        }
        this.onUpdate?.(this);
    }

    _doInit(){
        let upliDone=true;
        Object.entries(this.channels).forEach(([k,ch])=>{
            if(!ch.credits.initDone){
                const d=ch.credits.releaseInit();
                if(!d)upliDone=false;
                else{
                    ch.creditSignal={type:'initDone',ch:k};
                    this._log('credit',`${k.toUpperCase()} ← CreditInitDone | VC:${ch.credits.vc} Pool:${ch.credits.pool}`,
                        `UPLI ${k} channel ready.`);
                }
            }
        });
        if(upliDone&&!this.creditInitDone){
            this.creditInitDone=true;
            this._log('internal','ALL UPLI *CreditInitDone ASSERTED — UPLI interface initialized.',`Per channel: VC=${CFG.vcCredits} Pool=${CFG.poolCredits}`);
        }
        // TL FC init
        let tlDone = this.tlFC_tx.releaseInit() && this.tlFC_rx.releaseInit();
        if(tlDone&&!this.tlInitDone){
            this.tlInitDone=true;
            this._log('tl','TL Initial Credit Release Complete — TL Flow Control initialized.',
                `ReqCmd:${CFG.tlCreditsReqCmd} RspCmd:${CFG.tlCreditsRspCmd} ReqData:${CFG.tlCreditsReqData} RspData:${CFG.tlCreditsRspData}`);
            this.orig.lastAction='Ready';this.cmp.lastAction='Ready';
        }
    }

    _doReturns(){
        Object.entries(this.channels).forEach(([k,ch])=>{
            const rets=ch.credits.processReturns();
            if(rets.length){
                ch.creditSignal={type:'return',ch:k,credits:rets};
                rets.forEach(c=>{
                    this._log('credit',
                        `${k.toUpperCase()} ← *CreditVld=1 ${c.type.toUpperCase()} credit returned | Avail: ${ch.credits.available}/${ch.credits.total}`,
                        `VC:${ch.credits.vc} Pool:${ch.credits.pool}`);
                });
            }
        });
    }

    _doTLReturns(){
        const txRets = this.tlFC_tx.processReturns();
        txRets.forEach(r=>{
            this._log('tl',`TL FC ← ${r.cls} ${r.type} credit returned | Avail: ${this.tlFC_tx.available(r.cls)}`,`TL Tx FC return`);
        });
        const rxRets = this.tlFC_rx.processReturns();
        rxRets.forEach(r=>{
            this._log('tl',`TL FC(Rx) ← ${r.cls} ${r.type} credit returned | Avail: ${this.tlFC_rx.available(r.cls)}`,`TL Rx FC return`);
        });
    }

    _doIssue(){
        if(!this.pending.length)return;
        const tx=this.pending[0],rc=this.channels.req.credits;
        if(!rc.canConsume()){
            if(tx.state!==S.WAIT_CREDIT){tx.setState(S.WAIT_CREDIT,this.cycle);
                this._log('internal',`ORIGINATOR: ${tx.label||tx.cmd.name} STALLED — ReqCredit=${rc.available}/${rc.total}`,'');
                this.orig.lastAction='Stalled (no REQ credit)'}
            return;
        }
        if(tx.cmd.hasOrig&&this.channels.odata.credits.available<tx.numBeats){
            if(tx.state!==S.WAIT_CREDIT){tx.setState(S.WAIT_CREDIT,this.cycle);
                this._log('internal',`ORIGINATOR: ${tx.cmd.name} STALLED — need ${tx.numBeats} ODATA credits, have ${this.channels.odata.credits.available}`,'');
                this.orig.lastAction='Stalled (no ODATA credit)'}
            return;
        }
        // Allocate tag
        tx.tag=this.orig.allocTag();
        // Consume UPLI REQ credit
        tx.reqCredit=rc.consume();
        // Drive UPLI REQ channel
        this.channels.req.beat={
            ReqVld:1, ReqCmd:tx.cmd.cmdBits, ReqCmdName:tx.cmd.name, ReqCmdCode:hex(tx.cmd.code,2),
            ReqTag:tx.tag, ReqAddr:tx.addr, ReqLen:tx.lenDW-1,
            ReqNumBeats:tx.cmd.hasOrig?tx.numBeats-1:0,
            ReqSrcPhysAccID:tx.srcAcc, ReqDstPhysAccID:tx.dstAcc,
            ReqPortID:tx.portId, ReqVC:tx.vc, ReqPool:tx.reqCredit.type==='pool'?1:0,
            color:tx.cmd.color, _tx:tx
        };
        this.orig.lastAction=`Driving REQ: ${tx.cmd.name} T${tx.tag}`;
        this._log('req',
            `▶ ReqVld=1 | Cmd=${tx.cmd.name}(${bin(tx.cmd.code,6)}) Tag=${tx.tag} Addr=${hex(tx.addr)} Len=${tx.lenDW}DW`,
            `Src=${tx.srcAcc} Dst=${tx.dstAcc} VC=${tx.vc} Pool=${tx.reqCredit.type==='pool'?1:0} | REQ credits: ${rc.available}/${rc.total}`);

        // Drive UPLI ODATA
        if(tx.cmd.hasOrig){
            const oc=this.channels.odata.credits;
            tx.odataCredits.push(oc.consume());
            const dataBuf=new Uint8Array(64);dataBuf.fill(tx.dataPattern);
            this.channels.odata.beat={
                OrigDataVld:1, OrigData:dataBuf, OrigDataByteEn:'ALL_64',
                OrigDataOffset:0, OrigDataLast:tx.numBeats===1?1:0,
                OrigDataPortID:tx.portId, OrigDataVC:tx.vc, OrigDataPool:tx.odataCredits[0].type==='pool'?1:0,
                color:tx.cmd.color, _tx:tx
            };
            this._log('odata',
                `▶ OrigDataVld=1 | Beat[0/${tx.numBeats-1}]${tx.numBeats===1?' LAST':''} | Data=[${dataHex(dataBuf,4)}]`,
                `ODATA credits: ${oc.available}/${oc.total}`);
            tx.odataSent=1;
        }

        // TL Encode
        const tlResult = this.tlEncoder_tx.encodeRequest(tx);
        if(tlResult.encoded){
            tx.tlEncoded=true;tx.tlCompressed=tlResult.compressed;tx.tlField=tlResult.field;
            this.tlCurrentTxFlit=tlResult.flit;
        }

        this.pending.shift();this.active.push(tx);
        if(tx.cmd.hasOrig&&tx.numBeats>1){tx.setState(S.ODATA_SEND,this.cycle)}
        else{
            tx.setState(S.TL_ENCODE,this.cycle);tx.transitDelay=0;
            // Immediately move to transit
            tx.setState(S.TRANSIT_FWD,this.cycle);tx.transitDelay=CFG.propDelay+1; // +1 for TL processing
            this._log('internal',`${tx.label}: UPLI→TL encoded → propagating via TL Flit Channel (${CFG.propDelay+1}-cycle delay)`,'');
        }
    }

    _doProgress(){
        for(const tx of this.active){
            switch(tx.state){
                case S.ODATA_SEND:{
                    const oc=this.channels.odata.credits;
                    if(!oc.canConsume())break;
                    const bi=tx.odataSent;
                    tx.odataCredits.push(oc.consume());
                    const dataBuf=new Uint8Array(64);dataBuf.fill(tx.dataPattern+bi);
                    const isLast=bi===tx.numBeats-1;
                    this.channels.odata.beat={
                        OrigDataVld:1,OrigData:dataBuf,OrigDataByteEn:'ALL_64',
                        OrigDataOffset:bi,OrigDataLast:isLast?1:0,
                        OrigDataPortID:tx.portId,OrigDataVC:tx.vc,OrigDataPool:tx.odataCredits[bi].type==='pool'?1:0,
                        color:tx.cmd.color,_tx:tx
                    };
                    tx.odataSent++;
                    this._log('odata',
                        `▶ OrigDataVld=1 | Beat[${bi}/${tx.numBeats-1}]${isLast?' LAST':''} | Data=[${dataHex(dataBuf,4)}]`,
                        `ODATA credits: ${oc.available}/${oc.total}`);
                    if(tx.odataSent>=tx.numBeats){
                        tx.setState(S.TRANSIT_FWD,this.cycle);tx.transitDelay=CFG.propDelay+1;
                        this._log('internal',`${tx.label}: All ${tx.numBeats} ODATA beats → TL encoded → propagating`,'');}
                    break;}
                case S.TRANSIT_FWD:
                    if(--tx.transitDelay<=0){
                        tx.setState(S.PROCESSING,this.cycle);tx.processDelay=CFG.completerLat;
                        this.cmp.processing=tx;this.cmp.lastAction=`Processing ${tx.label}`;
                        this._log('internal',`COMPLETER: TL Rx decoded ${tx.label} → processing ${tx.cmd.name} @ ${hex(tx.addr)} (${CFG.completerLat} cyc)`,
                            `Memory ${tx.cmd.hasOrig?'WRITE':'READ'} on ${tx.lenBytes}B`);}
                    break;
                case S.PROCESSING:
                    if(--tx.processDelay<=0){
                        this._execute(tx);
                        this.channels.req.credits.scheduleReturn(tx.reqCredit,CFG.propDelay+1);
                        tx.odataCredits.forEach(c=>this.channels.odata.credits.scheduleReturn(c,CFG.propDelay+1));
                        // TL FC credit returns for request
                        this.tlFC_tx.scheduleReturn('reqCmd',{type:tx.reqCredit.type},CFG.propDelay+2);
                        tx.odataCredits.forEach(c=>this.tlFC_tx.scheduleReturn('reqData',{type:c.type},CFG.propDelay+2));

                        tx.setState(S.RSP_SEND,this.cycle);
                        this.cmp.lastAction=`Sending response for ${tx.label}`;

                        // TL encode the response
                        const isRead = tx.cmd.rspCh==='rdrsp';
                        const tlRsp = this.tlEncoder_rx.encodeResponse(tx, 0, isRead);
                        if(tlRsp.encoded){
                            tx.tlRspEncoded=true;
                            this.tlCurrentRxFlit = tlRsp.flit;
                        }
                        this._log('internal',`COMPLETER: Done → scheduling UPLI+TL credit returns + driving response`,'');
                    }break;
                case S.RSP_SEND:case S.RSP_DATA:this._doRsp(tx);break;
                case S.TRANSIT_RSP:
                    if(--tx.transitDelay<=0){
                        this._log('internal',`ORIGINATOR: TL Rx decoded response for ${tx.label} — complete`,'');
                        tx.setState(S.COMPLETE,this.cycle);}
                    break;
            }
        }
    }

    _execute(tx){
        const mem=this.cmp.mem;
        if(tx.cmdKey==='READ'){
            tx.rspData=[];for(let b=0;b<tx.rspNumBeats;b++)tx.rspData.push(mem.read(tx.addr+b*64,64));
            this._log('internal',`COMPLETER: Memory READ @ ${hex(tx.addr)} → ${tx.rspNumBeats} beat(s)`,`Data[0]: [${dataHex(tx.rspData[0],8)}]`);
        }else if(tx.cmdKey==='WRITE'||tx.cmdKey==='WRITE_FULL'){
            for(let b=0;b<tx.numBeats;b++){const d=new Uint8Array(64);d.fill(tx.dataPattern+b);mem.write(tx.addr+b*64,d)}
            this._log('internal',`COMPLETER: Memory WRITE @ ${hex(tx.addr)} | ${tx.numBeats} beat(s)`,'');
        }else if(tx.cmdKey==='ATOMIC_R'){
            const old=mem.read(tx.addr,64);tx.rspData=[old];
            const d=new Uint8Array(64);d.fill(tx.dataPattern);mem.write(tx.addr,d);
            this._log('internal',`COMPLETER: ATOMIC RMW @ ${hex(tx.addr)}`,'');
        }else if(tx.cmdKey==='ATOMIC_NR'){
            const d=new Uint8Array(64);d.fill(tx.dataPattern);mem.write(tx.addr,d);
            this._log('internal',`COMPLETER: ATOMIC NR @ ${hex(tx.addr)}`,'');
        }
        this.cmp.processedCount++;
    }

    _doRsp(tx){
        if(tx.cmd.rspCh==='rdrsp'){
            const cr=this.channels.rdrsp.credits;
            if(!cr.canConsume())return;
            const bi=tx.rspSent;tx.rspCredit=cr.consume();
            const data=tx.rspData[bi]||new Uint8Array(64);const isLast=bi===tx.rspNumBeats-1;
            this.channels.rdrsp.beat={
                RdRspVld:1,RdRspTag:tx.tag,RdRspData:data,RdRspStatus:0,
                RdRspSrcPhysAccID:tx.dstAcc,RdRspDstPhysAccID:tx.srcAcc,
                RdRspOffset:bi,RdRspNumBeats:tx.rspNumBeats-1,RdRspLast:isLast?1:0,
                RdRspPortID:tx.portId,RdRspVC:tx.vc,RdRspPool:tx.rspCredit.type==='pool'?1:0,
                color:'#ffaa00',_tx:tx
            };
            tx.rspSent++;cr.scheduleReturn(tx.rspCredit,CFG.propDelay+1);
            this.tlFC_rx.scheduleReturn('rspCmd',{type:tx.rspCredit.type},CFG.propDelay+2);
            this.tlFC_rx.scheduleReturn('rspData',{type:tx.rspCredit.type},CFG.propDelay+2);
            this._log('rdrsp',
                `◀ RdRspVld=1 | Tag=${tx.tag} Beat[${bi}/${tx.rspNumBeats-1}]${isLast?' LAST':''}`,
                `Data=[${dataHex(data,6)}] | RDRSP credits: ${cr.available}/${cr.total}`);
            if(tx.rspSent>=tx.rspNumBeats){
                tx.setState(S.TRANSIT_RSP,this.cycle);tx.transitDelay=CFG.propDelay+1;
                this._log('internal',`${tx.label}: All ${tx.rspNumBeats} RdRsp beats sent → TL Flit → propagating`,'');}
            else tx.setState(S.RSP_DATA,this.cycle);
        }else{
            const cr=this.channels.wrrsp.credits;
            if(!cr.canConsume())return;
            tx.rspCredit=cr.consume();
            this.channels.wrrsp.beat={
                WrRspVld:1,WrRspTag:tx.tag,WrRspStatus:0,
                WrRspSrcPhysAccID:tx.dstAcc,WrRspDstPhysAccID:tx.srcAcc,
                WrRspPortID:tx.portId,WrRspVC:tx.vc,WrRspPool:tx.rspCredit.type==='pool'?1:0,
                color:'#ff6644',_tx:tx
            };
            cr.scheduleReturn(tx.rspCredit,CFG.propDelay+1);
            this.tlFC_rx.scheduleReturn('rspCmd',{type:tx.rspCredit.type},CFG.propDelay+2);
            this._log('wrrsp',`◀ WrRspVld=1 | Tag=${tx.tag} Status=OKAY`,'WrRsp credits: '+cr.available+'/'+cr.total);
            tx.setState(S.TRANSIT_RSP,this.cycle);tx.transitDelay=CFG.propDelay+1;
        }
    }

    _log(ch,msg,detail){const e={cycle:this.cycle,ch,msg,detail:detail||''};this.log.push(e);this.onLog?.(e)}
}
