const ADDRESS_A = 'tz1XTWbfhyWK9xmPAa6TyQUSv437JFgZDzgA';
const ADDRESS_B = 'tz1MCGdC9qYbSjtWEbup9i17WkohvzwCm2HV';
const originalFetch = global.fetch;
const mockAccount = {
    address: ADDRESS_A, accountIdentifier: `${ADDRESS_A}-mainnet`, senderId: 'wallet-a', network: { type: 'mainnet' }
};
let mockActive;
let mockEvent;
const mockClient = {
    getActiveAccount: jest.fn(async () => mockActive),
    subscribeToEvent: jest.fn(async (event, callback) => { mockEvent = callback; }),
    removeAllAccounts: jest.fn(async () => { mockActive = undefined; })
};
const mockWallet = {
    client: mockClient,
    sendOperations: jest.fn(),
    requestPermissions: jest.fn(),
    disconnect: jest.fn(async () => { mockActive = undefined; mockEvent(); })
};
const mockConfirmation = jest.fn(async () => ({ completed: true }));
const mockResults = async () => [{ metadata: { operation_result: { status: 'applied' } } }];
const mockSend = jest.fn(async () => ({ confirmation: mockConfirmation, operationResults: mockResults }));
const mockToolkitCreated = jest.fn();
const mockToolkit = {
    setWalletProvider: jest.fn(),
    estimate: { batch: jest.fn() },
    wallet: { batch: jest.fn(() => ({ send: mockSend })) }
};
const mockWalletConstructor = jest.fn(() => mockWallet);
jest.mock('@ecadlabs/beacon-dapp', () => ({ defaultEventCallbacks: { OPERATION_REQUEST_SENT: jest.fn(), PAIR_INIT: jest.fn() } }));
jest.mock('@taquito/beacon-wallet', () => ({
    BeaconWallet: function Wallet(...args) { return mockWalletConstructor(...args); }
}));
jest.mock('@taquito/taquito', () => ({
    TezosToolkit: function Toolkit() { mockToolkitCreated(); return mockToolkit; }, OpKind: { TRANSACTION: 'transaction' }
}));
const load = (environment = 'mainnet') => {
    jest.resetModules();
    process.env.REACT_APP_ENV = environment;
    mockActive = { ...mockAccount };
    return require('./index');
};
const operations = [{ to: 'contract', amount: 1 }];
beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mockClient.getActiveAccount.mockImplementation(async () => mockActive);
    mockClient.subscribeToEvent.mockImplementation(async (event, callback) => { mockEvent = callback; });
    mockClient.removeAllAccounts.mockImplementation(async () => { mockActive = undefined; });
    mockWallet.disconnect.mockImplementation(async () => { mockActive = undefined; mockEvent(); });
    mockWalletConstructor.mockImplementation(() => mockWallet);
    mockToolkit.wallet.batch.mockImplementation(() => ({ send: mockSend }));
    mockSend.mockImplementation(async () => ({ confirmation: mockConfirmation, operationResults: mockResults }));
    mockConfirmation.mockResolvedValue({ completed: true });
    mockToolkit.estimate.batch.mockImplementation(async () => [{ gasLimit: 123, storageLimit: 456, suggestedFeeMutez: 789 }]);
    mockWallet.requestPermissions.mockResolvedValue(undefined);
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => 'NetXtLrzvQDobza' }));
});
afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    delete process.env.REACT_APP_ENV;
    delete process.env.REACT_APP_WALLETCONNECT_PROJECT_ID;
    jest.restoreAllMocks();
});

test('iPhone defers opening the wallet and honors an optional public WalletConnect ID', () => {
    jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone) Version/18.0 Safari');
    process.env.REACT_APP_WALLETCONNECT_PROJECT_ID = ' public-id ';
    load();
    expect(mockWalletConstructor.mock.calls[0][0]).toMatchObject({
        enableAppSwitching: false,
        walletConnectOptions: { projectId: 'public-id' },
        eventHandlers: { OPERATION_REQUEST_SENT: { handler: expect.any(Function) } }
    });
});

test('without a project ID the SDK keeps its default connection options', () => {
    process.env.REACT_APP_WALLETCONNECT_PROJECT_ID = ' ';
    load();
    expect(mockWalletConstructor.mock.calls[0][0]).not.toHaveProperty('walletConnectOptions');
});

test.each(['mainnet', 'shadownet'])('%s permissions omit a custom RPC for mobile wallets', async (type) => {
    const app = load(type);
    mockActive.network = { type };
    expect(mockWalletConstructor.mock.calls[0][0].network).toEqual({ type });
    expect(mockWalletConstructor.mock.calls[0][0].eventHandlers?.PAIR_INIT).toBeUndefined();
    await expect(app.getWallet()).resolves.toEqual({ address: ADDRESS_A });
    expect(mockWallet.requestPermissions).toHaveBeenCalledWith();
});

test.each(['etherlink-mainnet', 'etherlink-shadownet', 'tezosx-previewnet'])(
    '%s refuses the WalletConnect proposal before pairing and preserves the Beacon options',
    async (profile) => {
        jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
        load(profile);
        const { defaultEventCallbacks } = require('@ecadlabs/beacon-dapp');
        const { eventHandlers, translations } = mockWalletConstructor.mock.calls[0][0];
        const propose = jest.fn((resolve) => resolve({ ok: true, uri: 'wc:ambiguous' }));
        const beacon = { p2pPeerInfo: Promise.resolve('direct'), postmessagePeerInfo: Promise.resolve('extension') };
        await eventHandlers.PAIR_INIT.handler({ ...beacon, walletConnectPeerInfo: { then: propose } });
        const picker = defaultEventCallbacks.PAIR_INIT.mock.calls[0][0];
        const result = await picker.walletConnectPeerInfo;
        expect(result.ok).toBe(false);
        expect(translations.ui.walletConnectErrors[result.reason].body).toMatch(/Beacon/);
        expect(propose).not.toHaveBeenCalled();
        expect(picker.p2pPeerInfo).toBe(beacon.p2pPeerInfo);
        expect(picker.postmessagePeerInfo).toBe(beacon.postmessagePeerInfo);
        expect(eventHandlers.OPERATION_REQUEST_SENT.handler).toEqual(expect.any(Function));
    }
);

test('a restored custom WalletConnect session is refused before requesting permissions', async () => {
    const app = load('etherlink-shadownet');
    mockActive.network = mockWalletConstructor.mock.calls[0][0].network;
    mockActive.origin = { type: 'walletconnect' };
    await expect(app.getWallet()).rejects.toThrow(/WalletConnect cannot distinguish/);
    expect(mockWallet.requestPermissions).not.toHaveBeenCalled();
});

test('Previewnet uses its named custom network and preserves the estimation bypass', async () => {
    const app = load('tezosx-previewnet');
    const network = mockWalletConstructor.mock.calls[0][0].network;
    expect(network).toMatchObject({ type: 'custom', name: 'TezosX Previewnet' });
    expect(network.rpcUrl).toMatch(/^https:/);
    mockActive.network = network;
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    expect(opGroup).toBeDefined();
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
    expect(mockToolkit.wallet.batch).toHaveBeenCalledWith([{ ...operations[0], kind: 'transaction', source: ADDRESS_A }]);
});

test('estimates limits, sends once, and waits for one confirmation', async () => {
    const app = load();
    const { opGroup } = await app.evaluateTransaction([{ ...operations[0], source: ADDRESS_A }], ADDRESS_A);
    expect(mockToolkit.wallet.batch).toHaveBeenCalledWith([{
        ...operations[0], kind: 'transaction', gasLimit: 123, storageLimit: 456, fee: 789, source: ADDRESS_A
    }]);
    const { response } = await app.confirmTransaction(opGroup);
    expect(mockSend).toHaveBeenCalledTimes(1);
    await expect(app.verifyTransaction(response)).resolves.toEqual({ confirm: { completed: true } });
    expect(mockConfirmation).toHaveBeenCalledWith(1);
});

test.each(['mainnet', 'etherlink-shadownet'])('%s requires every included operation and callback to apply', async (profile) => {
    const app = load(profile);
    const applied = { metadata: { operation_result: { status: 'applied' } } };
    const confirmation = jest.fn(async () => ({ completed: true }));
    const receipt = jest.fn(async () => [applied, { metadata: { operation_result: { status: 'failed' } } }]);
    const operation = { confirmation, operationResults: receipt };
    expect((await app.verifyTransaction(operation)).error.message).toMatch('did not apply');
    receipt.mockResolvedValueOnce([{
        metadata: { operation_result: { status: 'applied' }, internal_operation_results: [{ result: { status: 'failed' } }] }
    }]);
    expect((await app.verifyTransaction(operation)).error.message).toMatch('did not apply');
    receipt.mockResolvedValueOnce([applied, applied]);
    expect((await app.verifyTransaction(operation)).confirm).toEqual({ completed: true });
    confirmation.mockResolvedValueOnce(undefined);
    expect((await app.verifyTransaction(operation)).error.message).toMatch('not been confirmed');
});

test('refuses a batch after a wallet account change', async () => {
    const app = load();
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    mockActive = { ...mockActive, address: ADDRESS_B }; mockEvent();
    expect((await app.confirmTransaction(opGroup)).error).toBeInstanceOf(Error);
    expect(mockSend).not.toHaveBeenCalled();
});

test('refuses operations composed from stale displayed account data', async () => {
    const app = load();
    expect((await app.evaluateTransaction(operations, ADDRESS_B)).error).toBeInstanceOf(Error);
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
});

test('refuses an account change during estimation', async () => {
    const app = load();
    mockToolkit.estimate.batch.mockImplementation(async () => {
        mockEvent();
        return [{ gasLimit: 123, storageLimit: 456, suggestedFeeMutez: 789 }];
    });
    expect((await app.evaluateTransaction(operations, ADDRESS_A)).error).toBeInstanceOf(Error);
    expect(mockSend).not.toHaveBeenCalled();
});

test('does not submit the same prepared batch twice concurrently', async () => {
    const app = load();
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    const results = await Promise.all([app.confirmTransaction(opGroup), app.confirmTransaction(opGroup)]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(results.filter((result) => result.error)).toHaveLength(1);
});

test('logout disconnects the SDK, removes saved accounts and preserves unrelated origin storage', async () => {
    const app = load();
    localStorage.setItem('unrelated-preference', 'keep');
    await app.deactivateAccount();
    expect(mockWallet.disconnect).toHaveBeenCalledTimes(1);
    expect(mockClient.removeAllAccounts).toHaveBeenCalledTimes(1);
    expect(await app.getActiveAccount()).toBeUndefined();
    expect(localStorage.getItem('unrelated-preference')).toBe('keep');
});

test('allows a fresh permission attempt after rejection', async () => {
    const app = load();
    mockWallet.requestPermissions.mockRejectedValueOnce(new Error('cancelled'));
    await expect(app.getWallet()).rejects.toThrow('cancelled');
    await expect(app.getWallet()).resolves.toEqual({ address: ADDRESS_A });
});

test('an unresponsive wallet cannot restore an account, send or reconnect during logout', async () => {
    jest.useFakeTimers();
    const app = load();
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    expect(opGroup).toBeDefined();
    localStorage.setItem('tezfin:wallet-storage-revision', '1');
    mockWallet.disconnect.mockImplementationOnce(() => new Promise(() => {}));
    const closing = app.deactivateAccount();
    expect(app.deactivateAccount()).toBe(closing);
    expect(localStorage.getItem('tezfin:wallet-storage-revision')).toBeNull();
    mockEvent();
    await expect(app.getActiveAccount()).resolves.toBeUndefined();
    await expect(app.getWallet()).rejects.toThrow(/in progress/);
    expect((await app.confirmTransaction(opGroup)).error).toBeDefined();
    expect(mockSend).not.toHaveBeenCalled();
    jest.advanceTimersByTime(3000);
    await closing;
    expect(mockWallet.disconnect).toHaveBeenCalledTimes(1);
    expect(mockWallet.requestPermissions).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tezfin:open-wallet-picker')).toBeNull();
});

test('change wallet still schedules a fresh picker if both SDK cleanup calls fail', async () => {
    const app = load();
    mockWallet.disconnect.mockRejectedValueOnce(new Error('offline'));
    mockClient.removeAllAccounts.mockRejectedValueOnce(new Error('failed cleanup'));
    await app.deactivateAccount(true);
    expect(mockClient.removeAllAccounts).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('tezfin:open-wallet-picker')).toBeTruthy();
    await expect(app.getActiveAccount()).resolves.toBeUndefined();
});


test('rechecks the session after Taquito mapping and its final head RPC read', async () => {
    const app = load();
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    const provider = mockToolkit.setWalletProvider.mock.calls.at(-1)[0];
    mockSend.mockImplementation(async () => {
        mockEvent();
        return provider.sendOperations(operations);
    });

    expect((await app.confirmTransaction(opGroup)).error).toBeDefined();
    expect(mockWallet.sendOperations).not.toHaveBeenCalled();
});

test.each([ADDRESS_B, '0x3766C7B66689b33395264DcAbfe4436E690D5A41'])('rejects explicit source %s before estimation instead of replacing its identity', async (source) => {
    const app = load();
    const result = await app.evaluateTransaction([{ ...operations[0], source }], ADDRESS_A);
    expect(result.error).toEqual(expect.objectContaining({ message: expect.stringContaining('source does not match') }));
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
    expect(mockToolkit.wallet.batch).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
});

test.each([
    ['etherlink-shadownet', 'NetXtLrzvQDobza', 'https://shadownet.etherlink.tzkt.io'],
    ['etherlink-mainnet', 'NetXohUVN5QWR4f', 'https://etherlink.tzkt.io']
])('%s checks Michelson RPC before requesting custom-network permissions', async (profile, chainId, explorer) => {
    const app = load(profile);
    const network = mockWalletConstructor.mock.calls[0][0].network;
    expect(network.type).toBe('custom');
    mockActive.network = network;
    global.fetch.mockResolvedValue({ ok: true, json: async () => chainId });
    await expect(app.getWallet()).resolves.toEqual({ address: ADDRESS_A });
    expect(global.fetch).toHaveBeenCalledWith(`${network.rpcUrl}/chains/main/chain_id`, expect.anything());
    expect(app.getExplorerLink()).toBe(explorer);
    expect(mockWallet.requestPermissions).toHaveBeenCalledTimes(1);
});

test('wrong L2 RPC chain prevents permissions and transaction estimation', async () => {
    const app = load('etherlink-shadownet');
    mockActive.network = mockWalletConstructor.mock.calls[0][0].network;
    global.fetch.mockResolvedValue({ ok: true, json: async () => 'NetXdQprcVkpaWU' });
    await expect(app.getWallet()).rejects.toThrow('Wrong Michelson network');
    expect(mockWallet.requestPermissions).not.toHaveBeenCalled();
    expect((await app.evaluateTransaction(operations, ADDRESS_A)).error.message).toContain('Wrong Michelson network');
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
});

test('a late L2 RPC network change is rejected immediately before handing operations to Beacon', async () => {
    const app = load('etherlink-shadownet');
    mockActive.network = mockWalletConstructor.mock.calls[0][0].network;
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    const provider = mockToolkit.setWalletProvider.mock.calls.at(-1)[0];
    global.fetch.mockResolvedValue({ ok: true, json: async () => 'NetXdQprcVkpaWU' });
    mockSend.mockImplementation(() => provider.sendOperations(operations));
    const result = await app.confirmTransaction(opGroup);
    expect(result.error.message).toContain('Wrong Michelson network');
    expect(mockWallet.sendOperations).not.toHaveBeenCalled();
});

test('disconnect during the L2 chain check prevents a late wallet prompt', async () => {
    const app = load('etherlink-shadownet');
    let finish;
    global.fetch.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const connecting = app.getWallet();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await app.deactivateAccount();
    finish({ ok: true, json: async () => 'NetXtLrzvQDobza' });
    await expect(connecting).rejects.toThrow('disconnect');
    expect(mockWallet.requestPermissions).not.toHaveBeenCalled();
});

test('an L1 confirmation with a backtracked repayment retains the hash and never reports success', async () => {
    const app = load();
    const result = await app.verifyTransaction({
        opHash: 'op-repayment',
        confirmation: async () => ({ completed: true }),
        operationResults: async () => [{ metadata: { operation_result: { status: 'backtracked' } } }]
    });
    expect(result.confirm).toBeUndefined();
    expect(result.error.failedOperation).toBe(true);
    expect(result.opHash).toBe('op-repayment');
});

test('a previously captured intent cannot be rebound after returning to the original wallet', async () => {
    const app = load();
    const intent = await app.captureWalletSession(ADDRESS_A);
    mockActive = { ...mockActive, address: ADDRESS_B };
    mockEvent();
    mockActive = { ...mockActive, address: ADDRESS_A };
    mockEvent();
    expect((await app.evaluateTransaction(operations, ADDRESS_A, intent)).error).toBeDefined();
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
});

test('an applied receipt must match the submitted transfers, allowing a leading reveal', async () => {
    const app = load();
    const { opGroup } = await app.evaluateTransaction(operations, ADDRESS_A);
    const provider = mockToolkit.setWalletProvider.mock.calls.at(-1)[0];
    const mapped = { kind: 'transaction', destination: 'contract', amount: '1000000' };
    const metadata = { operation_result: { status: 'applied' } };
    const transfer = { ...mapped, source: ADDRESS_A, metadata };
    const reveal = { kind: 'reveal', source: ADDRESS_A, metadata };
    const receipt = jest.fn().mockResolvedValue([reveal, transfer]);
    mockSend.mockImplementationOnce(async () => {
        await provider.sendOperations([mapped]);
        return { confirmation: mockConfirmation, operationResults: receipt };
    });
    const { response } = await app.confirmTransaction(opGroup);
    expect((await app.verifyTransaction(response)).confirm).toEqual({ completed: true });
    for (const results of [[reveal], [{ ...transfer, amount: '1' }], [{ ...transfer, source: ADDRESS_B }]]) {
        receipt.mockResolvedValueOnce(results);
        expect((await app.verifyTransaction(response)).error.message).toMatch('does not match');
    }
});

test('preparing for a different account creates a new estimator', async () => {
    const app = load();
    const first = await app.evaluateTransaction(operations, ADDRESS_A);
    expect(first.opGroup).toBeDefined();
    const initial = mockToolkitCreated.mock.calls.length;
    mockActive = { ...mockActive, address: ADDRESS_B };
    mockEvent();
    const next = await app.evaluateTransaction(operations, ADDRESS_B);
    expect(next.opGroup).toBeDefined();
    expect(mockToolkitCreated).toHaveBeenCalledTimes(initial + 1);
    expect(mockToolkit.estimate.batch.mock.calls[1][0][0].source).toBe(ADDRESS_B);
});

test.each(['repayBorrow', 'supply', 'withdraw'])('%s binds the session before asynchronous reads', async (name) => {
    load('etherlink-shadownet');
    mockActive.network = mockWalletConstructor.mock.calls[0][0].network;
    const switchBack = jest.fn(async () => {
        mockActive = { ...mockActive, address: ADDRESS_B };
        mockEvent();
        mockActive = { ...mockActive, address: ADDRESS_A };
        mockEvent();
        return true;
    });
    const protocol = { underlying: { USDT: { tokenStandard: 'erc20' } }, fTokens: { USDT: 'market' } };
    const noop = () => {};
    jest.doMock('tezoslendingplatformjs', () => ({
        TokenStandard: { ERC20: 'erc20' },
        ERC20Nac: { ResolveAlias: name === 'repayBorrow' ? switchBack : async () => 'alias' },
        FToken: { RequiresProtectedMint: () => true, GetStorage: switchBack, ProtectedMintMinimum: () => '1' },
        isEtherlinkNetwork: () => true,
        TezosLendingPlatform: {
            IsDebtFree: switchBack,
            RedeemOpGroup: () => operations,
            MintOpGroup: () => operations,
            RepayBorrowOpGroup: () => operations
        }
    }));
    const action = require('./modalActions')[name + 'TokenAction'];
    const result = await action({ assetType: 'USDT' }, '123', ...(name === 'withdraw' ? [true] : []),
        noop, noop, noop, protocol, ADDRESS_A);
    expect(switchBack).toHaveBeenCalledTimes(1);
    expect(result.error.message).toMatch(/account or network changed/);
    expect(mockToolkit.estimate.batch).not.toHaveBeenCalled();
    jest.dontMock('tezoslendingplatformjs');
});
