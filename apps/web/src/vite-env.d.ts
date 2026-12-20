/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_URL?: string
  /** STUN servers for direct file transfers, comma-separated; empty = none. */
  readonly VITE_STUN_URLS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
