export default function Privacy() {
  return <article className="info-page">
    <h1 id="privacy">Privacy</h1>
    <p>This page describes how the DEX Pool Explorer demo handles your activity and files. You can use it without an account or a connected wallet.</p>

    <h2>Browser storage</h2>
    <p>The explorer stores comparison history and provider reliability observations in this browser’s site storage. Clear the site’s data in your browser settings to remove them. This build uses no analytics or tracking cookies.</p>

    <h2>Search and live data</h2>
    <p>Your browser sends searches and pool selections to the app server. To retrieve public market data, the server sends relevant search terms or public token and pool addresses to market data providers. On-chain evidence uses public blockchain RPC services. Links to block explorers and data sources open third-party sites with their own privacy practices.</p>

    <p>The app temporarily counts API requests using the connection’s IP address to enforce request limits. The in-memory counters expire automatically.</p>

    <h2>CSV files and shared links</h2>
    <p>Replay reads imported CSV files in your browser. Exported CSVs download to your device. Comparison links can include pool addresses and the selected metric, and gap report links carry the captured readings and available evidence. Share links or exports with the people you want to have that information.</p>

    <h2>Local collection</h2>
    <p>When the optional collector is enabled, it saves public market snapshots and flagged incidents on the machine running the app. It can collect these readings while your browser is closed.</p>
  </article>;
}
