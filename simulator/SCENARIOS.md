# UALink UPLI Layer Simulator — Preset Scenarios & Protocol Guide

This document explains each preset scenario in the UPLI Layer Simulator, detailing the exact protocol behavior across the 4 UPLI channels, credit flow mechanics, and internal state changes at the Originator and Completer blocks.

> **Simulator Architecture**: The simulator shows a pure UPLI interface view — an **Originator** connected to a **Completer** via 4 directional channels. There is no Switch or network topology; the focus is entirely on the UPLI protocol layer signals, credit management, and transaction lifecycle.

---

## Table of Contents

1. [Credit Initialization (Auto-run)](#credit-initialization)
2. [Preset 1: 64B Read](#preset-1-64b-read)
3. [Preset 2: 256B Read (4 beats)](#preset-2-256b-read-4-beats)
4. [Preset 3: 64B Write](#preset-3-64b-write)
5. [Preset 4: 256B WriteFull](#preset-4-256b-writefull)
6. [Preset 5: AtomicR (Fetch-Add)](#preset-5-atomicr-fetch-add)
7. [Preset 6: Write-Read (Ordering)](#preset-6-write-read-ordering)
8. [Preset 7: Back-to-back Reads](#preset-7-back-to-back-reads)
9. [UPLI Interface Architecture](#upli-interface-architecture)
10. [Key Protocol Concepts](#key-protocol-concepts)

---

## Credit Initialization

**What happens before any transaction can be issued.**

### Protocol Behavior
Before the Originator can drive any beats on any channel, the **Completer** must release credits to the Originator. Credits tell the Originator how many beats it may send without overflowing the Completer's receive buffers. This is per-channel, per-port flow control.

### Signals Involved
| Signal | Direction | Meaning |
|--------|-----------|---------|
| `*CreditVld` | Completer -> Originator | Asserted when a credit is being released |
| `*CreditPool` | Completer -> Originator | 1=Pool credit, 0=VC credit |
| `*CreditInitDone` | Completer -> Originator | Asserted when all credits for this channel are released |

### What You See in the Simulator
- Runs automatically at startup (Cycles 0-9)
- Each of the 4 channels initializes independently:
  - **Request Channel**: 8 credits (VC:4, Pool:4)
  - **Originator Data**: 8 credits (VC:4, Pool:4)
  - **Read Response/Data**: 8 credits (VC:4, Pool:4)
  - **Write Response**: 8 credits (VC:4, Pool:4)

### Event Log Output
```
Cyc 0  INTERNAL  UPLI RESET -- Completer begins releasing credits to Originator on all 4 channels
Cyc 9  CREDIT    REQ <- CreditInitDone asserted | VC:4 Pool:4 Total:8
Cyc 9  CREDIT    ODATA <- CreditInitDone asserted | VC:4 Pool:4 Total:8
Cyc 9  CREDIT    RDRSP <- CreditInitDone asserted | VC:4 Pool:4 Total:8
Cyc 9  CREDIT    WRRSP <- CreditInitDone asserted | VC:4 Pool:4 Total:8
Cyc 9  INTERNAL  ALL *CreditInitDone[0] ASSERTED -- UPLI interface fully initialized
```

### Credit Types
| Type | Count | Purpose |
|------|-------|---------|
| **Pool** | 4 | Shared credits, consumed **first** to preserve VC guarantees |
| **VC (Virtual Channel)** | 4 | Dedicated per-VC credits, guaranteed minimum bandwidth |

> Pool credits are consumed first — this optimizes for keeping VC credits available when specific VC bandwidth guarantees matter.

---

## Preset 1: 64B Read

### Parameters
| Parameter | Value | Meaning |
|-----------|-------|---------|
| Command | `Read (0x03)` | Memory read |
| Source AccID | `0` | Originator device |
| Dest AccID | `1` | Completer device |
| Address | `0x0100` | Target memory address |
| Length | `16 DW (64 bytes)` | One full cacheline |
| Beats | `1` | Single-beat response |

### What This Demonstrates
The simplest UPLI transaction — a single-beat read. Shows the fundamental REQ channel -> propagation -> Completer processing -> RdRsp channel return flow.

### Channel Activity

| Channel | Direction | Role | Signals Driven |
|---------|-----------|------|----------------|
| **REQ** | Orig -> Cmp | Carries read command | ReqVld=1, Cmd=Read(000011), Tag=0, Addr=0x0100, Len=15, NumBeats=0, VC=0, Pool=1 |
| **RdRsp** | Cmp -> Orig | Carries response data | RdRspVld=1, Tag=0, Status=OKAY, Data=[memory contents], Last=1 |

### Lifecycle (Cycle by Cycle)

| Phase | Cycle | Channel | What Happens |
|-------|-------|---------|--------------|
| **Tag Alloc** | C+0 | — | Originator allocates Tag 0 from tag pool |
| **REQ Beat** | C+1 | REQ | ReqVld=1 driven with all signals. Consumes 1 Pool credit (REQ: 7/8) |
| **Propagation** | C+2 | — | 1-cycle channel propagation delay (UPLI link) |
| **Processing** | C+3..C+6 | — | Completer reads 64B from memory at 0x0100 (4-cycle latency) |
| **Credit Return** | C+7 | credit | REQ Pool credit returned via *CreditVld (REQ: 8/8) |
| **RdRsp Beat** | C+7 | RdRsp | RdRspVld=1, Tag=0, Status=OKAY, Data=memory contents, Last=1 |
| **Rsp Propagation** | C+8 | — | 1-cycle return propagation |
| **Completion** | C+8 | — | Originator matches Tag 0, releases tag. COMPLETE |

### Credit Flow
```
REQ credits:    8 -> 7 (consume Pool) -> 8 (return after processing)
RDRSP credits:  8 -> 7 (rsp beat sent) -> 8 (return after delivery)
ODATA credits:  8 (unchanged -- reads don't use OrigData channel)
WRRSP credits:  8 (unchanged -- reads respond on RdRsp, not WrRsp)
```

### Expected Latency: **~7 cycles**
Breakdown: Issue=1 + Propagation=1 + Processing=4 + Rsp=1

### What to Watch
1. **REQ channel signals** light up with Vld=1, showing Cmd, Tag, Addr, Len
2. **RdRsp channel** lights up when response comes back with actual memory data
3. **Originator block** shows "Tags in use: 1/2048" then back to 0
4. **Completer block** shows "Processing: T0:RD" during the 4-cycle latency
5. **Credit bars** dip from 8->7 and recover to 8

---

## Preset 2: 256B Read (4 beats)

### Parameters
| Parameter | Value |
|-----------|-------|
| Command | `Read (0x03)` |
| Address | `0x0200` |
| Length | `64 DW (256 bytes)` |
| Response Beats | `4` |

### What This Demonstrates
**Multi-beat response** — the RdRsp channel must send 4 sequential 64-byte beats, each consuming one RdRsp credit.

### Key Differences from 64B Read
1. The REQ beat is identical (1 beat) — only `Len` changes to 63 (64 DW - 1)
2. The Completer sends **4 RdRsp beats**:
   - Beat [0/3]: RdRspOffset=0, Data from addr 0x0200-0x023F
   - Beat [1/3]: RdRspOffset=1, Data from addr 0x0240-0x027F
   - Beat [2/3]: RdRspOffset=2, Data from addr 0x0280-0x02BF
   - Beat [3/3]: RdRspOffset=3, Data from addr 0x02C0-0x02FF, **RdRspLast=1**
3. Each beat consumes 1 RdRsp credit -> 4 consumed total

### Credit Flow
```
RDRSP credits:  8 -> 7 -> 6 -> 5 -> 4 (4 beats) -> ... -> 8 (all returned)
REQ credits:    8 -> 7 -> 8
```

### What to Watch
1. **RdRsp channel** fires 4 consecutive cycles — each beat shows different `Offset` and `Data`
2. **RDRSP credit bar** drops from 8 to 4 then recovers
3. **RdRspLast** signal is 0 for beats 0-2, flips to 1 for beat 3
4. Log shows each beat with hex data preview from different address ranges

---

## Preset 3: 64B Write

### Parameters
| Parameter | Value |
|-----------|-------|
| Command | `Write (0x28)` |
| Address | `0x0300` |
| Length | `16 DW (64 bytes)` |
| Data Pattern | `0xAB` |
| Data Beats | `1` |

### What This Demonstrates
A write uses **two channels simultaneously** in the same cycle: Request + Originator Data. The response comes on the **Write Response** channel.

### Channel Activity (Same Cycle)

| Channel | Direction | Signals |
|---------|-----------|---------|
| **REQ** (cycle C+1) | Orig -> Cmp | ReqVld=1, Cmd=Write(101000), Tag=0, Addr=0x0300, NumBeats=0 |
| **ODATA** (cycle C+1) | Orig -> Cmp | OrigDataVld=1, Data=[AB AB AB...], ByteEn=ALL, OrigDataLast=1 |
| **WrRsp** (later) | Cmp -> Orig | WrRspVld=1, Tag=0, Status=OKAY |

### Key Protocol Details
- **REQ and first ODATA beat are paired** — sent in the same cycle per UPLI spec
- ODATA carries ByteEn=ALL (all 64 bytes enabled)
- Write (0x28) supports partial byte enables; WriteFull (0x29) always writes all bytes
- Response is on **WrRsp** channel (not RdRsp) — acknowledgment only, no data returned

### Credit Flow
```
REQ credits:    8 -> 7 -> 8
ODATA credits:  8 -> 7 -> 8 (1 data beat)
WRRSP credits:  8 -> 7 -> 8
RDRSP credits:  8 (unchanged)
```

### What to Watch
1. **Two channels light up in the same cycle** — REQ (cyan) + ODATA (green)
2. **Animated beat dots** appear on both REQ and ODATA channels simultaneously
3. **WrRsp** channel lights up when write acknowledgment returns
4. Both REQ and ODATA credit bars dip and recover

---

## Preset 4: 256B WriteFull

### Parameters
| Parameter | Value |
|-----------|-------|
| Command | `WriteFull (0x29)` |
| Address | `0x0400` |
| Length | `64 DW (256 bytes)` |
| Data Pattern | `0xCD` (increments per beat) |
| Data Beats | `4` |

### What This Demonstrates
**Multi-beat OrigData transfer** — the Originator must send 4 sequential data beats. All beats must be sent before the transaction can propagate to the Completer.

### Multi-Beat Data Flow
```
Cycle C+1:  REQ beat + ODATA[0/3] (data=0xCD, OrigDataLast=0)  <- Paired
Cycle C+2:  ODATA[1/3] (data=0xCE, OrigDataLast=0)             <- Sequential
Cycle C+3:  ODATA[2/3] (data=0xCF, OrigDataLast=0)             <- Sequential
Cycle C+4:  ODATA[3/3] (data=0xD0, OrigDataLast=1)             <- Final beat, LAST=1
Cycle C+5:  -> Channel propagation to Completer begins
```

### Credit Flow
```
REQ credits:    8 -> 7 -> ... -> 8
ODATA credits:  8 -> 7 -> 6 -> 5 -> 4 (4 beats consumed) -> ... -> 8 (all returned)
WRRSP credits:  8 -> 7 -> 8
```

### What to Watch
1. **ODATA channel fires 4 consecutive cycles** — Offset increments 0,1,2,3
2. **ODATA credit bar** drops to 4/8 then recovers
3. **OrigDataLast** flips from 0 to 1 on the final beat
4. Data pattern increments per beat: 0xCD, 0xCE, 0xCF, 0xD0
5. **Originator state** shows "ODATA_SEND" during the multi-beat phase

---

## Preset 5: AtomicR (Fetch-Add)

### Parameters
| Parameter | Value |
|-----------|-------|
| Command | `AtomicR (0x30)` |
| Address | `0x0500` |
| Length | `2 DW (8 bytes)` |
| Data Pattern | `0x01` (operand) |
| Response | via **RdRsp** (returns old value) |

### What This Demonstrates
An **atomic read-modify-write** — the most complex single transaction. Uses 3 of 4 channels: REQ, ODATA (operand), and RdRsp (old value return).

### Channel Activity Sequence
1. **REQ** (Orig->Cmp): Cmd=AtomicR, Tag, Addr=0x500
2. **ODATA** (Orig->Cmp): Carries the operand (0x01) — the "add" value
3. **RdRsp** (Cmp->Orig): Returns the OLD value before modification

### Memory Behavior at Completer
```
Before: Mem[0x500] = original_value
AtomicR: Read old -> Add operand (0x01) -> Write new
After:  Mem[0x500] = original_value + 0x01
Return: old_value sent back via RdRsp
```

### Credit Flow
```
REQ credits:    8 -> 7 -> 8
ODATA credits:  8 -> 7 -> 8 (1 beat for operand)
RDRSP credits:  8 -> 7 -> 8 (1 beat for return data)
WRRSP credits:  8 (unused)
```

### Variants
- **AtomicR** (0x30): Returns old value via **RdRsp** channel
- **AtomicNR** (0x32): No return value, uses **WrRsp** channel for acknowledgment

### What to Watch
1. **Three channels involved**: REQ->, ODATA->, then RdRsp<-
2. Log shows the **old value** read from memory and the **new value** written
3. This is the most complex single transaction in terms of channel usage
4. The Completer block shows "Processing: T0:ATR" during the RMW operation

---

## Preset 6: Write-Read (Ordering)

### Parameters
Two transactions submitted to the **same address**:
1. `Write 64B` to `0x0800` with data pattern `0xEF`
2. `Read 64B` from `0x0800`

### What This Demonstrates
**Transaction ordering and data consistency** — the Write modifies memory first, and the subsequent Read should see the written data.

### Expected Behavior
1. **T0 (Write)**: REQ + ODATA driven in cycle C+1. Writes 0xEF pattern to 0x0800
2. **T1 (Read)**: Queued behind T0. Issues REQ in cycle C+2 (next cycle — credit pipelining)
3. At the Completer, T0's write completes first -> T1's read returns 0xEF data

### What to Watch
1. **T0 uses REQ + ODATA**, T1 uses only **REQ** — visible in the block diagram
2. T1 issues **1 cycle after T0** — pipelining in action
3. T0's response is on **WrRsp**, T1's on **RdRsp** — two different response channels
4. T1's RdRsp data shows `0xEF` (the data T0 just wrote) — ordering verified
5. **Two transaction cards** in sidebar, both progressing in parallel

### Credit Pattern
```
Cycle C+1: T0 consumes 1 REQ + 1 ODATA
Cycle C+2: T1 consumes 1 REQ -> REQ now at 6/8
Later:     Credits returned as transactions complete
```

---

## Preset 7: Back-to-back Reads

### Parameters
Two reads to different addresses, submitted simultaneously:
1. `Read 64B` from `0x0600`
2. `Read 64B` from `0x0700`

### What This Demonstrates
**Credit pipelining and concurrent transactions** — both can be in-flight simultaneously, limited only by available credits.

### Pipelining Timeline
```
Cycle C+1:  T0 REQ driven (REQ credits: 8->7)
Cycle C+2:  T1 REQ driven (REQ credits: 7->6)  <- T1 issues NEXT CYCLE
Cycle C+3:  T0 propagating to Completer
Cycle C+4:  T0 processing, T1 propagating
...
Cycle C+7:  T0 RdRsp sent
Cycle C+8:  T0 COMPLETE, T1 RdRsp sent
Cycle C+9:  T1 COMPLETE
```

### Key Observations
1. **T1 starts only 1 cycle after T0** — not 7 cycles later
2. Both transactions are **in-flight simultaneously**
3. **REQ credit bar** drops to 6/8 (2 credits consumed concurrently)
4. T1's latency is only ~1 cycle more than T0's — near-zero pipelining overhead
5. **Throughput**: 128 bytes in ~9 cycles vs ~14 cycles sequential = ~1.6x speedup

---

## UPLI Interface Architecture

### Block Diagram (as shown in simulator)
```
    Originator Device (Application)
           |
    +------|------+
    | UPLI        |
    | ORIGINATOR  |  Tags, Credits, TDM Phase, Pending Queue
    +------+------+
           |
      4 CHANNELS
    ------+------
    REQ    -->   (Orig -> Cmp, carries command/address/tag)
    ODATA  -->   (Orig -> Cmp, carries write data + byte enables)
    RDRSP  <--   (Cmp -> Orig, carries read response data)
    WRRSP  <--   (Cmp -> Orig, carries write acknowledgment)

    Credit <--   (reverse on ALL channels, *CreditVld, *CreditPool)
    ------+------
           |
    +------+------+
    | UPLI        |
    | COMPLETER   |  Processing Queue, Memory Interface
    +------+------+
           |
    Completer Device (Memory)
```

### Channel Signal Summary

| Channel | Direction | Key Signals |
|---------|-----------|-------------|
| **Request** | Orig -> Cmp | ReqVld, ReqCmd, ReqTag, ReqAddr, ReqLen, ReqNumBeats, ReqSrcPhysAccID, ReqDstPhysAccID, ReqPortID, ReqVC, ReqPool |
| **OrigData** | Orig -> Cmp | OrigDataVld, OrigData[511:0], OrigDataByteEn[63:0], OrigDataOffset, OrigDataLast, OrigDataPortID, OrigDataVC, OrigDataPool |
| **RdRsp** | Cmp -> Orig | RdRspVld, RdRspTag, RdRspData[511:0], RdRspStatus, RdRspOffset, RdRspNumBeats, RdRspLast, RdRspPortID, RdRspVC, RdRspPool |
| **WrRsp** | Cmp -> Orig | WrRspVld, WrRspTag, WrRspStatus, WrRspPortID, WrRspVC, WrRspPool |

### Command-to-Channel Mapping

| Command | REQ | ODATA | RdRsp | WrRsp |
|---------|-----|-------|-------|-------|
| Read | 1 beat | — | 1-4 beats | — |
| Write | 1 beat | 1-4 beats | — | 1 beat |
| WriteFull | 1 beat | 1-4 beats | — | 1 beat |
| AtomicR | 1 beat | 1 beat | 1 beat | — |
| AtomicNR | 1 beat | 1 beat | — | 1 beat |

---

## Key Protocol Concepts

### Credit Rules
1. **One credit consumed per beat** sent on any channel
2. **Pool credits consumed first**, then VC credits
3. Credits are **returned by the receiver** after processing (with propagation delay)
4. If no credits available -> **transaction stalls** (backpressure, shown as WAIT_CREDIT state)
5. Credits are **per-port, per-channel** — each channel is independently flow-controlled
6. **CreditInitDone** must be asserted on all channels before transactions can begin

### Transaction Size Limits
- **Minimum**: 4 bytes (1 DW)
- **Maximum**: 256 bytes (64 DW) — cannot cross 256-byte address boundary
- **Beat size**: 64 bytes (512 bits) per beat
- **Max beats**: 4 beats per transaction (4 x 64B = 256B)

### Tag Management
- Tags are **allocated by the Originator** before driving REQ
- Tags **identify outstanding transactions** — the Completer echoes the tag in the response
- The Originator **releases the tag** when the response is received
- Tags enable **out-of-order completion** — responses can return in any order
- Up to 2048 tags per accelerator

### Simulator Latency Components
| Component | Cycles | What It Models |
|-----------|--------|----------------|
| REQ + ODATA Issue | 1-4 | Originator drives channel signals |
| Channel Propagation | 1 | UPLI link transit (each direction) |
| Completer Processing | 4 | Memory access / RMW operation |
| Response Beat(s) | 1-4 | Completer drives RdRsp/WrRsp |
| Return Propagation | 1 | Response link transit |
| **Min Total (64B Read)** | **~7** | **Simplest transaction** |
| **Max Total (256B WriteFull)** | **~12** | **4-beat write + processing** |

### Simulator UI Layout
- **Drag the vertical divider** (between left panels and sidebar) to resize columns
- **Drag the horizontal divider** (between main content and event log) to resize rows
- All panels are independently scrollable
