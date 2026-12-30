// Adapter for the pinned Beacon 4.9.0-ecad client. Beacon rebuilds its envelope
// from the active account after Taquito has mapped away the transaction source.
// Bind by array identity, never by a global 'last request' or by address alone.
const changed = () => new Error('Wallet session or request changed. Reconnect and review the transaction again.');
const isOperation = (request) => request.type === 'operation_request';

function checkEnvelope(request, intent, sessions) {
    if (!intent) { throw changed(); }
    const { session, operations } = intent;
    sessions.assertGeneration(session);
    if (request.sourceAddress !== session.address
        || JSON.stringify(request.network) !== JSON.stringify(session.network)
        || JSON.stringify(request.operationDetails) !== operations) {
        throw changed();
    }
}

// WalletConnect resolves its own account after async session checks. Scope
// this override to one send, preserving the SDK's request and cleanup logic.
function walletConnectClient(client, intent, sessions) {
    const { session, operations } = intent;
    if (session.network.type === 'custom' || session.origin.type !== 'walletconnect'
        || typeof client?.prepareRequest !== 'function') { throw changed(); }
    const scoped = Object.create(client);
    scoped.prepareRequest = async (...args) => {
        const route = await client.prepareRequest(...args);
        return {
            ...route,
            signClient: {
                request(message) {
                    const { account, operations: mapped } = message.request.params;
                    sessions.assertGeneration(session);
                    if (message.topic !== session.senderId || message.chainId !== `tezos:${session.network.type}`
                        || message.request.method !== 'tezos_send' || account !== session.address
                        || JSON.stringify(mapped) !== operations) { throw changed(); }
                    return route.signClient.request(message);
                }
            }
        };
    };
    return scoped;
}

function bindRoute(route, request, intent, sessions, canDispatch) {
    const { transport, peer } = route;
    const { session } = intent;
    const scoped = Object.create(transport);
    scoped.send = async (payload, target) => {
        await sessions.assertCurrent(session);
        checkEnvelope(request, intent, sessions);
        // A missing peer makes Beacon broadcast to every known peer.
        if (!canDispatch() || !peer || target !== peer || !session.senderId
            || (peer.senderId ? peer.senderId !== session.senderId
                : !session.origin.id || ![peer.id, peer.publicKey].includes(session.origin.id))) {
            throw changed();
        }
        if (transport.type === 'walletconnect') {
            const wc = Object.create(transport);
            wc.client = walletConnectClient(transport.client, intent, sessions);
            return wc.send(payload, peer);
        }
        if (session.origin.type === 'walletconnect') { throw changed(); }
        return transport.send(payload, peer);
    };
    return { ...route, transport: scoped };
}

export default function bindWalletDispatch(wallet, sessions, handoff) {
    const { client } = wallet;
    const pending = new WeakMap();
    const { makeRequest, makeRequestBC, dispatchRequest } = client;

    // A sibling tab cannot prove the originating tab's session generation.
    // Refuse both outgoing delegation and incoming unbound operation requests.
    client.makeRequestBC = async (request, ...args) => {
        if (isOperation(request)) {
            throw new Error('Reconnect in a single TezFin tab before requesting a transaction.');
        }
        return makeRequestBC.call(client, request, ...args);
    };
    client.makeRequest = async (request, ...args) => {
        if (isOperation(request)) {
            const intent = pending.get(request.operationDetails);
            checkEnvelope(request, intent, sessions);
            await sessions.assertCurrent(intent.session);
            checkEnvelope(request, intent, sessions);
        }
        return makeRequest.call(client, request, ...args);
    };
    client.dispatchRequest = (request, ...args) => {
        if (!isOperation(request)) { return dispatchRequest.call(client, request, ...args); }
        const scoped = Object.create(client);
        scoped.prepareRequestDispatch = async (canDispatch) => {
            const route = await client.prepareRequestDispatch(canDispatch);
            if (!route) { return undefined; }
            const intent = pending.get(request.operationDetails);
            checkEnvelope(request, intent, sessions);
            return bindRoute(route, request, intent, sessions, canDispatch);
        };
        return dispatchRequest.call(scoped, request, ...args);
    };

    return async (session, params) => {
        const operations = JSON.stringify(params);
        const mapped = JSON.parse(operations);
        pending.set(mapped, { session, operations });
        try {
            return await handoff.send(wallet, session.address, mapped);
        } finally {
            pending.delete(mapped);
        }
    };
}
