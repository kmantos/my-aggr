// names shown to the user when they differ from the exchange id. No
// imports: also used by the worker
const EXCHANGE_NAMES: { [exchangeId: string]: string } = {}

export function getExchangeName(exchangeId: string) {
  return EXCHANGE_NAMES[exchangeId] || exchangeId.replace(/_/g, ' ')
}
