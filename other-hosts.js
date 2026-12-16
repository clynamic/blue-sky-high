async function serverOf(did) {
  const lookup = new AbortController();
  setTimeout(() => lookup.abort(), 10000);
  const response = await fetch(`https://plc.directory/${did}`, { signal: lookup.signal });
  const { service = [] } = response.ok ? await response.json() : {};
  const pds = service.find((entry) => entry.id.endsWith("#atproto_pds"));
  return pds ? new URL(pds.serviceEndpoint) : null;
}

function servedByBluesky(host) {
  return host === "bsky.social" || host.endsWith(".bsky.network");
}

function localAddress(hostname) {
  return hostname === "localhost" || hostname.startsWith("[") || /^[\d.]+$/.test(hostname);
}

async function showFromOtherHost(showMedia) {
  const blob = new URL(location.href);
  const did = blob.searchParams.get("did");
  const server = await serverOf(did).catch(() => null);
  if (!server || servedByBluesky(server.host) || localAddress(server.hostname)) {
    throw new Error("the account has no other host");
  }
  const cid = blob.searchParams.get("cid");
  await showMedia(`https://${server.host}/xrpc/com.atproto.sync.getBlob?did=${did}&cid=${cid}`);
}
