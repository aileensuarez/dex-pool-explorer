import { shortAddress, timestamp, type Network } from '../pool-data';
import '../styles/market-data-table.css';

export type OnChainSwapReading = { priceUsdcPerWeth: number; blockNumber: number; blockTime: string; transactionHash: string };

const price = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const blockNumber = new Intl.NumberFormat('en-US');

export default function OnChainSwapTable({ swap, network }: { swap: OnChainSwapReading; network: Network }) {
  return (
    <div className="market-data-table">
      <table className="table">
        <caption className="sr-only">WETH / USDC swap recorded on {network.name}</caption>
        <thead>
          <tr><th scope="col">Swap price</th><th scope="col">Block time</th><th scope="col">Transaction</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>{price.format(swap.priceUsdcPerWeth)}</strong> USDC per WETH</td>
            <td><time dateTime={swap.blockTime}>{timestamp(swap.blockTime)}</time>Block {blockNumber.format(swap.blockNumber)}</td>
            <td><a href={`${network.transactionUrl}${encodeURIComponent(swap.transactionHash)}`} target="_blank" rel="noreferrer"
              aria-label={`View ${shortAddress(swap.transactionHash)} on ${network.explorer} (opens in a new tab)`}>
              {shortAddress(swap.transactionHash)} ↗
            </a></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
