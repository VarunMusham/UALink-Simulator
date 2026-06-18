// ============================================================================
// Waveform / Event Log Renderer
// ============================================================================

export class WaveformRenderer {
    constructor(tableBodyId, maxRows = 200) {
        this.tableBody = document.getElementById(tableBodyId);
        this.maxRows = maxRows;
        this.autoScroll = true;
    }

    addEvent(entry) {
        if (!this.tableBody) return;

        const row = document.createElement('tr');
        row.classList.add('fade-in');

        const channelClass = this._getChannelClass(entry.channel);

        row.innerHTML = `
            <td class="log-cycle">${entry.cycle}</td>
            <td class="log-channel ${channelClass}">${this._channelLabel(entry.channel)}</td>
            <td>${entry.message}</td>
        `;

        this.tableBody.appendChild(row);

        // Trim old rows
        while (this.tableBody.children.length > this.maxRows) {
            this.tableBody.removeChild(this.tableBody.firstChild);
        }

        // Auto-scroll
        if (this.autoScroll) {
            const scrollParent = this.tableBody.closest('.panel-body');
            if (scrollParent) {
                scrollParent.scrollTop = scrollParent.scrollHeight;
            }
        }
    }

    clear() {
        if (this.tableBody) {
            this.tableBody.innerHTML = '';
        }
    }

    _getChannelClass(channel) {
        switch (channel) {
            case 'req':    return 'ch-req';
            case 'odata':  return 'ch-odata';
            case 'rdrsp':  return 'ch-rdrsp';
            case 'wrrsp':  return 'ch-wrrsp';
            case 'credit': return 'ch-credit';
            default:       return 'ch-system';
        }
    }

    _channelLabel(channel) {
        switch (channel) {
            case 'req':    return 'REQ';
            case 'odata':  return 'ODATA';
            case 'rdrsp':  return 'RDRSP';
            case 'wrrsp':  return 'WRRSP';
            case 'credit': return 'CREDIT';
            case 'system': return 'SYS';
            default:       return channel.toUpperCase();
        }
    }
}
