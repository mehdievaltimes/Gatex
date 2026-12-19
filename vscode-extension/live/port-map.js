'use strict';

// Asks the local router to forward a public port to the host (UPnP), so that co-authors outside
// the local network can connect. Many home routers allow it; campus and office networks usually
// do not. Failure is normal and silent: the invite then lists local addresses only.

const TIMEOUT_MS = 6000;

async function mapPort(internalPort, internalHost, log = () => {}) {
  let gateway;
  try {
    const { upnpNat } = await import('@achingbrain/nat-port-mapper');
    const client = upnpNat({ description: 'Inkwell live editing', ttl: 2 * 3600 * 1000, autoRefresh: true });
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for await (const found of client.findGateways({ signal })) {
      gateway = found;
      const mapping = await gateway.map(internalPort, internalHost, { protocol: 'tcp', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const host = mapping.externalHost || await gateway.externalIp({ signal: AbortSignal.timeout(TIMEOUT_MS) });
      log(`Router forwards ${host}:${mapping.externalPort} to this computer.`);
      return {
        endpoint: { host, port: mapping.externalPort },
        release: async () => {
          try { await gateway.unmap(internalPort); } catch { /* lease expires on its own */ }
          try { await gateway.stop(); } catch { /* ignore */ }
        },
      };
    }
    log('No router offered port forwarding (UPnP).');
  } catch (error) {
    log(`Router port forwarding unavailable: ${error.message || error}`);
    try { await gateway?.stop(); } catch { /* ignore */ }
  }
  return undefined;
}

module.exports = { mapPort };
