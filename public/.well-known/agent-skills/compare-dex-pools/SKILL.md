---
name: compare-dex-pools
description: Compare DEX pool readings across providers and interpret a replay without confusing sample prices with current quotes.
---

# Compare a liquidity pool

Open [DEX Pool Explorer](https://dex-pool-explorer.codigoai.dev/). Call compare_dex_providers without arguments to list presets. Select an exact network and pool ID, checking the token pair and fee tier. For example, request ethereum/weth-usdc-005.

1. Record the network, contract address and capture time. Group price, liquidity and 24-hour volume separately. Include provider timestamps and cache flags.
2. Compare only available readings. With fewer than two observations leave the spread unreported. The USD gap is the highest minus the lowest. Divide by the midpoint and multiply by 100 for the percentage when the midpoint is positive.
3. Check differences in timestamps and aggregation windows before drawing conclusions. A provider discrepancy alone cannot establish an executable trade.
4. For a reproducible example call get_dex_replay or open the sample comparison. Label the Ethereum and Base WETH/USDC replay as illustrative, and keep it separate from current readings.

Return a small table with sources, units, times and missing data. No wallet or transaction is needed.
