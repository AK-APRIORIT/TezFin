import { useLayoutEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { subscribeToWalletChanges } from './index';

// A dialog selects an asset, never a frozen copy of a user's debt or market flags.
export default function useSelectedMarket(rows, close) {
    const address = useSelector((state) => state.addWallet.account.address);
    const network = useSelector((state) => state.nodes.protocolAddresses?.network);
    const [selection, select] = useState();
    const closeRef = useRef(close);
    closeRef.current = close;
    const row = selection && address === selection.address && network === selection.network
        ? rows?.find((item) => item.assetType === selection.asset) : undefined;

    useLayoutEffect(() => subscribeToWalletChanges(() => {
        select(undefined);
        closeRef.current();
    }), []);
    useLayoutEffect(() => {
        if (selection && !row) {
            select(undefined);
            closeRef.current();
        }
    }, [selection, row]);

    return [row, (item) => select({ asset: item.assetType, address, network })];
}
