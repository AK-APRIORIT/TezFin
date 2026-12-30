import { render, screen } from '@testing-library/react';
import ErrorModal from './ErrorModal';

test('a receipt error keeps the warning to check the wallet before retrying', () => {
    const error = new Error('Operation receipt is unavailable.');
    render(<ErrorModal open close={jest.fn()} errType="confirmError" error={error} />);
    expect(screen.getByText(error.message)).toBeInTheDocument();
    expect(screen.getByText(/Check your wallet activity before retrying/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
});

test('a known failed batch retains its hash without suggesting a second submission', () => {
    const error = { failedOperation: true, message: 'Operation did not apply.' };
    render(<ErrorModal open close={jest.fn()} errType="confirmError" error={error} opHash="op-failed" />);
    expect(screen.getByText('Transaction Failed')).toBeInTheDocument();
    expect(screen.getByText(/op-failed/)).toBeInTheDocument();
    expect(screen.queryByText(/before retrying/)).toBeNull();
});
