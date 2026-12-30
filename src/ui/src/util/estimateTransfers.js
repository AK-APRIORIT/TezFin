import BigNumber from 'bignumber.js';

// The pinned Taquito estimator returns costs without their corresponding kinds.
// Observe its actual prepared contents on this single-use toolkit. Preparing a
// second time could observe a different counter or reveal state.
export default async function estimateTransfers(estimator, transfers, address) {
    const invalid = () => new Error('Cannot match the wallet estimates to the requested transactions.');
    let contents;
    const preparer = estimator.prepare;
    const prepare = preparer?.batch;
    if (prepare) {
        preparer.batch = async (...args) => {
            const batch = await prepare.apply(preparer, args);
            contents = batch.opOb.contents;
            return batch;
        };
    }
    let estimates;
    try {
        estimates = await estimator.batch(transfers);
    } finally {
        if (prepare) { preparer.batch = prepare; }
    }
    const reveal = contents?.[0]?.kind === 'reveal';
    const offset = reveal ? 1 : 0;
    if (estimates.length !== transfers.length + offset) {
        throw invalid();
    }
    if (contents) {
        if (contents.length !== estimates.length || contents.some((op) => op.source !== address)) {
            throw invalid();
        }
        transfers.forEach(({
            to, amount, mutez, parameter
        }, i) => {
            const op = contents[i + offset];
            const expected = new BigNumber(amount).shiftedBy(mutez ? 0 : 6);
            if (op.kind !== 'transaction' || op.destination !== to || !expected.eq(op.amount)
                || JSON.stringify(op.parameters) !== JSON.stringify(parameter)) {
                throw invalid();
            }
        });
    }
    // Beacon owns the reveal itself and its fee. Do not add a second reveal.
    return estimates.slice(offset);
}
