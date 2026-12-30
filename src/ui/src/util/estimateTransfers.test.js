import estimateTransfers from './estimateTransfers';

const transfers = [{ to: 'one', amount: 1 }, { to: 'two', amount: 2, mutez: true }];
const transactions = ['1000000', '2'].map((amount, i) => ({
    source: 'owner', kind: 'transaction', destination: transfers[i].to, amount
}));
const reveal = { kind: 'reveal', source: 'owner' };
const fees = [11, 22, 33].map((fee) => ({ gasLimit: fee + 1, storageLimit: fee + 2, suggestedFeeMutez: fee }));

function estimate(contents, costs = fees) {
    const estimator = {
        prepare: { batch: async () => ({ opOb: { contents } }) },
        async batch() { await this.prepare.batch(); return costs; }
    };
    return estimateTransfers(estimator, transfers, 'owner');
}

test('a leading reveal leaves the final transfer with its own fee, gas and storage', async () => {
    expect(await estimate([reveal, ...transactions])).toEqual(fees.slice(1));
    expect(await estimate(transactions, fees.slice(0, 2))).toEqual(fees.slice(0, 2));
});

test.each([
    [transactions],
    [[reveal, ...transactions.slice().reverse()]],
    [[{ ...reveal, source: 'other' }, ...transactions]],
    [[{ ...reveal, kind: 'transaction' }, ...transactions]],
    [[reveal, transactions[0], { ...transactions[1], amount: '3' }]]
])('rejects mismatched prepared contents or fees (%#)', async (contents) => {
    await expect(estimate(contents)).rejects.toThrow('Cannot match');
});
