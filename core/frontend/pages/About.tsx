export default function About() {
  return <article className="info-page">
    <h1>About DEX Pool Explorer</h1>
    <p>DEX Pool Explorer compares what DEX Screener, GeckoTerminal, and DexPaprika report for liquidity pools on Ethereum, Base, and Solana.</p>

    <h2>What you can compare</h2>
    <p>Search by token pair or paste a pool address to compare prices, liquidity, volume, and trading activity. In Compare Networks, the explorer checks known token contracts so pools with matching tickers can be distinguished from pools with verified matching assets.</p>

    <h2>How to read the differences</h2>
    <p>Providers can update at different times and calculate prices differently. The explorer shows the source and fetch time for each reading. Stale or missing readings are excluded from live gap calculations. A reported gap describes a difference between the readings at that capture.</p>

    <h2>About the project</h2>
    <p>This portfolio project uses React and ASP.NET Core. It was built from the <a href="https://github.com/codigoai-dev/starter-project-react-dotnet-azure">CodigoAi React, ASP.NET Core, and Azure starter</a>.</p>
    <p><a href="/">Open the explorer</a></p>
  </article>;
}
