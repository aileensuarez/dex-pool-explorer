# DEX Pool Explorer

I built a DEX data comparison app that lets visitors trace a reported price gap from an alert to the provider readings and on-chain trades behind it. The portfolio replay opens with recorded evidence, and a single click loads the same pools live.

![The Ethereum and Base incident summary and UTC timeline showing the qualifying closes, nearby swaps, and resolution](images/incident-timeline.png)

## What happened

1. **The replay crossed the threshold at 23:40 UTC.** On December 17, 2026, GeckoTerminal reported three consecutive five-minute closes with an absolute WETH price gap above 0.1% between the Ethereum and Base Uniswap v3 0.30% pools. The gap peaked at $8.96 (0.6187%) at 23:35 UTC. On the third close, Base was $4.29 below Ethereum (0.2985%). This event was reconstructed from historical candles.
2. **The closest preceding swaps also put Base lower.** The Base swap occurred at 23:39:30 UTC, and the Ethereum swap at 23:39:59 UTC. The swaps measure individual executions in USDC per WETH. GeckoTerminal’s series measures USD per WETH at candle close. Those differences leave the cause of the gap uncertain. [Base transaction](https://basescan.org/tx/0x74b2db5c6b1522c6820df49dbf9ceeb34fa8f2083efd76b8aa4dfe132fd87941), [Ethereum transaction](https://etherscan.io/tx/0x40cd7fe0976cbbf1ca5de535531892f25390674b2197071b5cf5125adb602d92)
3. **The first close within the threshold was at 23:50 UTC.** The replay shows the intervening close and the resolution, alongside the exact timestamps and quote units.

The replay uses historical candle closes from a single provider. The live inbox applies the same threshold to each provider’s collected snapshots and shows the coverage behind its counts.

## Engineering decisions

| Decision | Visitor benefit |
| --- | --- |
| Verify token identities by network and contract before comparing prices | Matching tickers alone cannot produce a cross-network gap. |
| Budget calls and retry independently per provider | A rate-limited feed can recover on its own schedule while other feeds update. The last successful reading stays visible as stale and is excluded from comparisons. |
| Count scheduled, saved, and usable captures separately | A quiet period with poor coverage is distinguishable from a quiet period with healthy feeds. |
| Preserve UTC timestamps, quote units, and transaction links | Visitors can judge how closely the evidence lines up and open the underlying trades. |
| Keep the replay independent of upstream feeds | The portfolio walkthrough works during provider outages and links to the same pools for a live comparison. |

The app uses React and ASP.NET Core. The collector stores local snapshots while the server is running. The test suite checks rate limits, offline replay, missing captures, refresh recovery, and archive recovery.

[Open the portfolio replay in the local app](http://127.0.0.1:3000/disagreements#portfolio-event)
