import { create } from 'zustand'
import { APIRequestError, bffApi, NexxaraApiClient, type TransportMode } from '../api/client'
import type { APIInfo, AuthPrincipal, HostMeta, LocalSetupInput, TargetProfile } from '../api/types'
import { useStepUpVaultStore } from './stepUpVaultStore'

const KEY_MODE = 'nx_w_conn_mode'
const KEY_PROFILE = 'nx_w_conn_profile'
const KEY_DIRECT_URL = 'nx_w_conn_direct_url'
const KEY_TOKEN = 'nx_w_session_token'

interface ConnectionState {
  hostMeta: HostMeta | null
  hostChecked: boolean
  mode: TransportMode
  profileId: string
  directBaseURL: string
  token: string
  profiles: TargetProfile[]
  connected: boolean
  connecting: boolean
  lastError: string
  info: APIInfo | null
  principal: AuthPrincipal | null
  tlsWarning: boolean

  initHost: () => Promise<void>
  refreshProfiles: () => Promise<void>
  probeCurrent: () => Promise<boolean>
  setupLocalNode: (input: LocalSetupInput) => Promise<void>
  stopLocalNode: () => Promise<void>
  connectEmbeddedWithPassword: (username: string, password: string) => Promise<void>
  connectEmbeddedWithToken: (token: string) => Promise<void>
  connectDirect: (
    baseURL: string,
    creds: { username?: string; password?: string; token?: string },
    tls?: { caCertPem?: string; pinnedCertSha256?: string; insecureSkipVerify?: boolean },
  ) => Promise<void>
  connectHubProfile: (profile: TargetProfile, overrideToken?: string) => Promise<void>
  connectHubProfileWithPassword: (profile: TargetProfile, username: string, password: string) => Promise<void>
  connectViaEphemeralTarget: (
    targetId: string,
    label: string,
    creds: { username?: string; password?: string; token?: string },
  ) => Promise<void>
  disconnect: () => Promise<void>
  hasExtension: (name: string) => boolean
  getClient: (expectedPeerId?: string | null) => NexxaraApiClient
}

function readSS(key: string, fallback = ''): string {
  try {
    return sessionStorage.getItem(key) || fallback
  } catch {
    return fallback
  }
}

function writeSS(key: string, val: string) {
  try {
    if (!val) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, val)
  } catch {
    // ignore storage errors
  }
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  hostMeta: null,
  hostChecked: false,
  mode: (readSS(KEY_MODE, 'embedded') as TransportMode) || 'embedded',
  profileId: readSS(KEY_PROFILE),
  directBaseURL: readSS(KEY_DIRECT_URL),
  token: readSS(KEY_TOKEN),
  profiles: [],
  connected: false,
  connecting: false,
  lastError: '',
  info: null,
  principal: null,
  tlsWarning: false,

  initHost: async () => {
    try {
      const meta = await bffApi.getMeta()
      set({ hostMeta: meta })
      if (meta.hubEnabled && (!meta.bffAuthRequired || meta.bffAuthenticated)) {
        await get().refreshProfiles()
      }
      const st = get()
      if (meta.embeddedNode && st.mode === 'embedded') {
        await get().probeCurrent()
      } else if (st.mode === 'hub' && st.profileId) {
        await get().probeCurrent()
      } else if (st.mode === 'direct' && st.directBaseURL) {
        await get().probeCurrent()
      }
    } catch {
      // Pure static SPA mode (no Go BFF host behind /_bff/meta)
      set({ hostMeta: null, mode: 'direct' })
      if (get().directBaseURL) {
        await get().probeCurrent()
      }
    } finally {
      set({ hostChecked: true })
    }
  },

  setupLocalNode: async (input) => {
    useStepUpVaultStore.getState().lock()
    await bffApi.localSetup(input)
    const meta = await bffApi.getMeta()
    if (input.enableAuth && input.username && input.password) {
      await get().connectEmbeddedWithPassword(input.username, input.password)
    } else {
      await get().connectEmbeddedWithToken('')
    }
    set({ hostMeta: meta })
  },

  stopLocalNode: async () => {
    useStepUpVaultStore.getState().lock()
    await bffApi.localStop()
    const meta = await bffApi.getMeta()
    writeSS(KEY_TOKEN, '')
    set({
      hostMeta: meta,
      token: '',
      connected: false,
      info: null,
      principal: null,
    })
  },

  refreshProfiles: async () => {
    try {
      const list = await bffApi.listProfiles()
      set({ profiles: list || [] })
    } catch {
      set({ profiles: [] })
    }
  },

  getClient: (expectedPeerId) => {
    const st = get()
    const stepUp = useStepUpVaultStore.getState()
    const useStepUp =
      expectedPeerId === undefined
        ? Boolean(stepUp.activePeerId)
        : expectedPeerId !== null && stepUp.activePeerId === expectedPeerId
    return new NexxaraApiClient({
      mode: st.mode,
      profileId: st.profileId,
      directBaseURL: st.directBaseURL,
      token: st.token,
      stepUp: useStepUp && stepUp.activePeerId
        ? { peerId: stepUp.activePeerId, targetAuthHeader: stepUp.targetAuthHeader }
        : null,
      onStepUpRevoked: () => {
        useStepUpVaultStore.getState().expire()
      },
    })
  },

  probeCurrent: async () => {
    set({ connecting: true, lastError: '' })
    const st = get()
    const activeProfile = st.profiles.find((p) => p.id === st.profileId)
    const tlsWarning = Boolean(
      st.mode === 'hub' &&
        activeProfile?.tls?.insecureSkipVerify &&
        !activeProfile.tls.pinnedCertSha256 &&
        !activeProfile.tls.caCertPem,
    )

    const cli = new NexxaraApiClient({
      mode: st.mode,
      profileId: st.profileId,
      directBaseURL: st.directBaseURL,
      token: st.token,
    })

    try {
      const [info, principal] = await Promise.all([cli.info(), cli.me()])
      set({
        info,
        principal,
        connected: true,
        connecting: false,
        lastError: '',
        tlsWarning,
      })
      return true
    } catch (err) {
      const msg = err instanceof APIRequestError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err)
      set({
        connected: false,
        connecting: false,
        info: null,
        principal: null,
        lastError: msg,
      })
      return false
    }
  },

  connectEmbeddedWithPassword: async (username, password) => {
    useStepUpVaultStore.getState().lock()
    const tempCli = new NexxaraApiClient({ mode: 'embedded' })
    const res = await tempCli.login(username, password)
    writeSS(KEY_MODE, 'embedded')
    writeSS(KEY_PROFILE, '')
    writeSS(KEY_TOKEN, res.token)
    set({ mode: 'embedded', profileId: '', token: res.token })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || 'Failed to verify session')
  },

  connectEmbeddedWithToken: async (token) => {
    useStepUpVaultStore.getState().lock()
    writeSS(KEY_MODE, 'embedded')
    writeSS(KEY_PROFILE, '')
    writeSS(KEY_TOKEN, token.trim())
    set({ mode: 'embedded', profileId: '', token: token.trim() })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || 'Authentication failed')
  },

  connectDirect: async (baseURL, creds, tls) => {
    useStepUpVaultStore.getState().lock()
    const clean = baseURL.trim().replace(/\/+$/, '')
    let tok = (creds.token || '').trim()

    // Desktop/app mode (Go BFF present): route Direct Connect through an ephemeral RAM-only
    // session in the local Nexxara-W process so remote nodes never fail browser CORS or
    // require saving a profile to disk, while still supporting TOFU TLS fingerprint pinning.
    if (get().hostMeta !== null) {
      const authType: 'none' | 'bearer' | 'session' = tok
        ? 'bearer'
        : creds.username && creds.password
          ? 'session'
          : 'none'
      const ephemeral = await bffApi.createDirectSession({
        baseUrl: clean,
        authType,
        authSecret: tok || undefined,
        tls,
      })
      try {
        if (!tok && creds.username && creds.password) {
          const tempCli = new NexxaraApiClient({ mode: 'hub', profileId: ephemeral.id })
          const res = await tempCli.login(creds.username.trim(), creds.password)
          tok = res.token
        }
        writeSS(KEY_MODE, 'hub')
        writeSS(KEY_PROFILE, ephemeral.id)
        writeSS(KEY_DIRECT_URL, clean)
        writeSS(KEY_TOKEN, tok)
        set({ mode: 'hub', profileId: ephemeral.id, directBaseURL: clean, token: tok })
        const ok = await get().probeCurrent()
        if (!ok) {
          throw new Error(get().lastError || 'Failed to connect to remote node')
        }
        return
      } catch (err) {
        void bffApi.deleteDirectSession(ephemeral.id).catch(() => {})
        writeSS(KEY_PROFILE, '')
        set({ profileId: '', connected: false })
        throw err
      }
    }

    // Pure static SPA fallback (no Go BFF process): direct browser fetch.
    if (!tok && creds.username && creds.password) {
      const tempCli = new NexxaraApiClient({ mode: 'direct', directBaseURL: clean })
      const res = await tempCli.login(creds.username, creds.password)
      tok = res.token
    }
    writeSS(KEY_MODE, 'direct')
    writeSS(KEY_DIRECT_URL, clean)
    writeSS(KEY_TOKEN, tok)
    set({ mode: 'direct', directBaseURL: clean, profileId: '', token: tok })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || 'Failed to connect to remote node')
  },

  connectHubProfile: async (profile, overrideToken = '') => {
    useStepUpVaultStore.getState().lock()
    writeSS(KEY_MODE, 'hub')
    writeSS(KEY_PROFILE, profile.id)
    writeSS(KEY_TOKEN, overrideToken.trim())
    set({ mode: 'hub', profileId: profile.id, token: overrideToken.trim() })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || `Failed to connect to ${profile.name}`)
  },

  connectHubProfileWithPassword: async (profile, username, password) => {
    useStepUpVaultStore.getState().lock()
    const tempCli = new NexxaraApiClient({ mode: 'hub', profileId: profile.id })
    const res = await tempCli.login(username.trim(), password)
    writeSS(KEY_MODE, 'hub')
    writeSS(KEY_PROFILE, profile.id)
    writeSS(KEY_TOKEN, res.token)
    set({ mode: 'hub', profileId: profile.id, token: res.token })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || `Failed to connect to ${profile.name}`)
  },

  connectViaEphemeralTarget: async (targetId, label, creds) => {
    useStepUpVaultStore.getState().lock()
    let tok = (creds.token || '').trim()
    if (!tok && creds.username && creds.password) {
      const tempCli = new NexxaraApiClient({ mode: 'hub', profileId: targetId })
      const res = await tempCli.login(creds.username.trim(), creds.password)
      tok = res.token
    }
    writeSS(KEY_MODE, 'hub')
    writeSS(KEY_PROFILE, targetId)
    writeSS(KEY_DIRECT_URL, label)
    writeSS(KEY_TOKEN, tok)
    set({ mode: 'hub', profileId: targetId, directBaseURL: label, token: tok })
    const ok = await get().probeCurrent()
    if (!ok) throw new Error(get().lastError || `Failed to connect to ${label}`)
  },

  disconnect: async () => {
    useStepUpVaultStore.getState().lock()
    const st = get()
    try {
      await st.getClient().logout()
    } catch {
      // ignore expired token
    }
    if (st.mode === 'hub' && st.profileId.startsWith('ephemeral-')) {
      void bffApi.deleteDirectSession(st.profileId).catch(() => {})
      writeSS(KEY_PROFILE, '')
    }
    writeSS(KEY_TOKEN, '')
    set({
      token: '',
      profileId: st.profileId.startsWith('ephemeral-') ? '' : st.profileId,
      connected: false,
      info: null,
      principal: null,
      tlsWarning: false,
    })
  },

  hasExtension: (name) => {
    const exts = get().info?.extensions
    if (!exts || exts.length === 0) return true
    return exts.some((e) => e.name === name)
  },
}))
