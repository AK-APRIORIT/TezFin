// Render real dashboard rows with a local store. Signing stops at the mocked action.
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider, useSelector } from 'react-redux';
import { createStore } from 'redux';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { mainnetAddresses, etherlinkShadownetAddresses } from 'tezoslendingplatformjs';
import Borrowed from './components/Dashboard/BorrowedTokenTable';
import Borrowable from './components/Dashboard/BorrowMarketTokenTable';
import { repayBorrowTokenAction, borrowTokenAction } from './util/modalActions';
jest.mock('./util/modalActions', () => ({
    repayBorrowTokenAction: jest.fn(),
    borrowTokenAction: jest.fn(),
}));
jest.mock('@ecadlabs/beacon-dapp', () => ({
    defaultEventCallbacks: { OPERATION_REQUEST_SENT: jest.fn() },
}));
jest.mock('@taquito/beacon-wallet', () => ({
    BeaconWallet: class {
        constructor() {
            this.client = { subscribeToEvent: jest.fn() };
        }
    },
}));
jest.mock('@taquito/taquito', () => ({
    TezosToolkit: class {
        setWalletProvider() {}
    },
}));
const A = 'tz1XTWbfhyWK9xmPAa6TyQUSv437JFgZDzgA',
    B = 'tz1MCGdC9qYbSjtWEbup9i17WkohvzwCm2HV';
const initial = process.env.REACT_APP_ENV;
afterEach(() => {
    jest.clearAllMocks();
    if (initial === undefined) delete process.env.REACT_APP_ENV;
    else process.env.REACT_APP_ENV = initial;
});
function open(profile = 'mainnet', borrow = false) {
    process.env.REACT_APP_ENV = profile;
    const token = {
        assetType: 'USDT',
        title: 'USDt',
        banner: 'USDt',
        name: 'USD Tether',
        rate: '0',
        walletBalance: '4000000',
        balanceUnderlying: '2000000',
        outstandingLoan: '2000000',
        usdPrice: '1.0000',
        isListed: true,
        mintPaused: profile === 'mainnet',
        borrowPaused: profile === 'mainnet',
        redeemPaused: false,
        collateralFactor: '0',
        marketSize: '9000000',
        totalBorrowed: '2000000',
        valuationAvailable: true,
        priceAvailable: true,
        available: '7000000',
        borrowRate: '0',
        supplyRate: '0',
        borrowRateFn: () => '0',
        supply: { balanceUnderlying: '0' },
        borrow: { balanceUnderlying: '0' },
    };
    const state = {
        addWallet: { account: { address: A, underlyingBalances: { XTZ: '4000000', USDT: '4000000' } } },
        market: {
            allMarkets: [token],
            borrowedMarkets: borrow ? [] : [token],
            markets: { USDT: { currentPrice: 1000000 }, XTZ: { currentPrice: 3000000 } },
        },
        nodes: {
            protocolAddresses: profile === 'mainnet' ? mainnetAddresses : etherlinkShadownetAddresses,
            comptroller: {},
            tezosNode: { server: 'mock' },
        },
        borrowComposition: { borrowComposition: { borrowing: borrow ? 0 : 2, borrowLimit: 5 } },
        supplyComposition: {
            supplyComposition: { totalCollateral: 5, collateralized: 12.5, supplying: 12.5 },
        },
    };
    const store = createStore((x = state, a) => a.next || x);
    function Table() {
        const m = useSelector((s) => s.market);
        return borrow ? <Borrowable tableData={m.allMarkets} /> : <Borrowed tableData={m.borrowedMarkets} />;
    }
    const never = () => new Promise(() => {});
    repayBorrowTokenAction.mockImplementation(never);
    borrowTokenAction.mockImplementation(never);
    render(
        <Provider store={store}>
            <ThemeProvider theme={createTheme()}>
                <Table />
            </ThemeProvider>
        </Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: borrow ? 'Borrow' : 'Repay' }));
    return {
        state,
        token,
        update: (next) =>
            act(() => {
                store.dispatch({ type: 'refresh', next });
            }),
    };
}
function tryAction(name) {
    const dialog = screen.queryByRole('dialog');
    if (!dialog) return;
    const d = within(dialog);
    const field = d.queryByRole('textbox');
    if (!field) return;
    fireEvent.input(field, { target: { value: '0.5' } });
    const button = d.queryByRole('button', { name });
    if (button && !button.disabled) fireEvent.click(button);
}
test.each(['mainnet', 'etherlink-shadownet'])(
    '%s stale repayment dialog cannot act for the next wallet with no debt',
    (profile) => {
        const { state, token, update } = open(profile);
        update({ ...state, addWallet: { account: {} }, market: { ...state.market, borrowedMarkets: [] } });
        const next = { ...state.addWallet.account, address: B };
        update({
            ...state,
            addWallet: { account: next },
            market: {
                ...state.market,
                borrowedMarkets: [],
                allMarkets: [{ ...token, outstandingLoan: '0', balanceUnderlying: '0' }],
            },
        });
        tryAction('Repay');
        expect(repayBorrowTokenAction).not.toHaveBeenCalled();
    },
);
test.each(['price loss', 'borrow pause', 'cash shortage', 'borrow cap', 'delisting'])(
    'an open USDt dialog must block a borrow after %s',
    (reason) => {
        const { state, token, update } = open('etherlink-shadownet', true);
        const invalid = reason === 'price loss';
        const current = {
            ...token,
            valuationAvailable: !invalid,
            priceAvailable: !invalid,
            usdPrice: invalid ? null : '1.0000',
            borrowPaused: reason === 'borrow pause',
            isListed: reason !== 'delisting',
            available: reason === 'cash shortage' ? '200000' : token.available,
            borrowCap: reason === 'borrow cap' ? '2100000' : '9999999',
        };
        // Only XTZ is supplied, and it remains priced. No debt. Composition therefore still has a positive limit.
        update({
            ...state,
            market: {
                ...state.market,
                allMarkets: [current],
                markets: {
                    ...state.market.markets,
                    USDT: { currentPrice: invalid ? null : 1000000, borrowPaused: current.borrowPaused },
                },
            },
        });
        tryAction('Borrow');
        expect(borrowTokenAction).not.toHaveBeenCalled();
    },
);
test.each([true, false])('positive control for actionable dialog, borrow=%s', (borrow) => {
    open('etherlink-shadownet', borrow);
    tryAction(borrow ? 'Borrow' : 'Repay');
    const calls = (borrow ? borrowTokenAction : repayBorrowTokenAction).mock.calls;
    expect(calls.map((x) => [x[1], x[6]])).toEqual([['500000', A]]);
});

test('a refreshed smaller debt prevents submitting the previous repayment amount', () => {
    const { state, token, update } = open('etherlink-shadownet');
    const reduced = { ...token, outstandingLoan: '200000' };
    update({ ...state, market: { ...state.market, borrowedMarkets: [reduced] } });
    tryAction('Repay');
    expect(repayBorrowTokenAction).not.toHaveBeenCalled();
});
