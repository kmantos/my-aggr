import 'vite/client'

export type AggregationLength = 0 | 1 | 10 | 100 | 1000 | -1

export interface AggregatorPayload {
  op: string
  data?: any
  trackingId?: string
}

export interface AggregatorSettings {
  aggregationLength: AggregationLength
  wsProxyUrl?: string
}

export interface Trade {
  exchange: string
  pair: string
  timestamp: number
  price: number
  size: number
  side: 'buy' | 'sell'
  avgPrice?: number
  amount?: number
  count?: number
  liquidation?: boolean
}

export interface AggregatedTrade extends Trade {
  value: number // cumulative price * size
}

export interface Connection {
  exchange: string
  pair: string
}

export interface ProductsStorage {
  exchange: string
  timestamp?: number
  data: ProductsData
}

export interface Workspace {
  version?: number
  createdAt: number
  updatedAt: number
  id: string
  name: string
  states: { [id: string]: any }
}

export interface Preset {
  name: string
  type?: 'preset'
  data: any
  createdAt: number
  updatedAt: number
  markets?: string[]
  version?: string
}

export type ProductsData = string[] | { [prop: string]: any }

export interface Ticker {
  updated?: boolean
  initialPrice?: number
  price: number
  volume?: number
  volumeDelta?: number
}

// the charts' loader while markets connect (worker -> page): exchanges
// reconnecting (every chart), the markets of a connection round with the
// ones still pending (the charts with those markets), or nothing (false)
export type ConnectingState =
  | false
  | { label: 'Reconnecting'; connected: number; total: number }
  | { label: 'Connecting'; markets: string[]; pending: string[] }
