export const snapshotColumns = [
  'capture_utc', 'pair', 'metric', 'price_token', 'provider',
  'left_network', 'left_pool_address', 'left_reading_usd', 'left_fetched_utc', 'left_status',
  'right_network', 'right_pool_address', 'right_reading_usd', 'right_fetched_utc', 'right_status',
  'dollar_gap_usd', 'percentage_gap',
] as const;

export const tokenAddressColumns = [
  'left_base_token_address', 'left_quote_token_address', 'right_base_token_address', 'right_quote_token_address',
] as const;
