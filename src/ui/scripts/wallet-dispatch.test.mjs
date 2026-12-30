// Run Beacon's real envelope, serializer, dispatch and WalletConnect operation
// code with a local transport and a recording signer. No wallet or RPC calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import createWalletSession from '../src/util/walletSession.js';
import bindWalletDispatch from '../src/util/walletDispatch.js';

const require = createRequire(import.meta.url);
const { BeaconWallet } = require('@taquito/beacon-wallet');
const { DAppClient } = require('@ecadlabs/beacon-dapp');
const { Serializer } = require('@ecadlabs/beacon-core');
const { WalletConnectTransport, WalletConnectCommunicationClient } = require('@ecadlabs/beacon-transport-walletconnect');
const address = 'tz1XTWbfhyWK9xmPAa6TyQUSv437JFgZDzgA';
const other = 'tz1MCGdC9qYbSjtWEbup9i17WkohvzwCm2HV';
const details = [{ kind: 'transaction', destination: other, amount: '1' }];
const noop = () => {};

function fixture(change = '', type = 'walletconnect') {
    const sent = [];
    const network = change === 'custom'
        ? { type: 'custom', name: 'Test', rpcUrl: 'https://test.invalid' } : { type: 'mainnet' };
    const peer = { senderId: 'topic', id: 'peer' };
    const active = {
        address, network, scopes: ['operation_request'], senderId: peer.senderId,
        origin: { type, id: peer.id }, accountIdentifier: 'account'
    };
    const wc = Object.assign(Object.create(WalletConnectCommunicationClient.prototype), {
        async sendMessage(payload) {
            return this.sendOperations(await new Serializer().deserialize(payload));
        },
        runRequest: (id, run) => run({ id }),
        ownsRequest: () => true,
        async prepareRequest() {
            if (change === 'late logout') sessions.close();
            return {
                signClient: { request: async (msg) => { sent.push(msg); return { operationHash: 'hash' }; } },
                topic: change === 'topic' ? 'another' : 'topic',
                chainId: change === 'chain' ? 'tezos:shadownet' : 'tezos:mainnet',
                address: change === 'account' ? other : address
            };
        }
    });
    const transport = type === 'walletconnect'
        ? Object.assign(Object.create(WalletConnectTransport.prototype), { type, client: wc })
        : { type, send: async (payload) => sent.push(await new Serializer().deserialize(payload)) };
    const client = Object.assign(Object.create(DAppClient.prototype), {
        getActiveAccount: async () => active,
        subscribeToEvent: noop,
        getWalletInfo: async () => ({}),
        checkMakeRequest: async () => change !== 'delegate',
        makeRequestBC: async () => { sent.push('delegated'); },
        async makeRequest(request) {
            await this.dispatchRequest({ ...request, id: 'mock', version: '2' }, request.type);
            return { message: { transactionHash: 'hash' }, connectionInfo: {} };
        },
        prepareRequestDispatch: async () => ({
            peer: change === 'missing peer' ? undefined : change === 'peer' ? { senderId: 'another' } : peer,
            transport, walletInfo: {}
        }),
        onOutgoingMessage(request) {
            if (change === 'late switch') sessions.invalidate();
            if (change === 'parameters') request.operationDetails[0].amount = '2';
            return true;
        },
        handleRequestDispatchError(owned, error) { throw error; },
        finishProxyPreparation: noop,
        tryToAppSwitch: async () => {},
        events: { emit: async () => {} },
        notifySuccess: noop,
        runRequestErrorSideEffects: noop,
        toPublicError: (e) => e,
        toPublicRequestError: (e) => e
    });
    Object.defineProperty(client, 'analytics', { value: { track: noop } });
    const wallet = Object.assign(Object.create(BeaconWallet.prototype), { client });
    const sessions = createWalletSession(client, network);
    const send = bindWalletDispatch(wallet, sessions, { send: (w, who, ops) => w.sendOperations(ops) });
    return { sent, run: async () => send(await sessions.capture(address), details) };
}

for (const type of ['p2p', 'walletconnect']) {
    test('one matching ' + type + ' request can reach the L1 wallet', async () => {
        const { sent, run } = fixture('', type);
        assert.equal(await run(), 'hash');
        assert.equal(sent.length, 1);
        const request = sent[0];
        assert.deepEqual(request.operationDetails || request.request.params.operations, details);
        assert.equal(request.sourceAddress || request.request.params.account, address);
    });
}
test('a custom network requires an explicit Beacon network binding', async () => {
    const wc = fixture('custom');
    await assert.rejects(wc.run, /WalletConnect cannot distinguish/);
    assert.deepEqual(wc.sent, []);
    const direct = fixture('custom', 'p2p');
    await direct.run();
    assert.equal(direct.sent[0].network.rpcUrl, 'https://test.invalid');
});

for (const change of ['late switch', 'parameters', 'peer', 'missing peer', 'delegate', 'topic', 'chain', 'account', 'late logout']) {
    test('stop before the signer on ' + change, async () => {
        const { sent, run } = fixture(change);
        await assert.rejects(run, /session or request changed|account or network changed|single TezFin tab/i);
        assert.deepEqual(sent, []);
    });
}
