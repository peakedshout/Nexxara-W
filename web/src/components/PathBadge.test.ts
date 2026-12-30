import { describe, expect, it } from 'vitest'
import { classifyDataPath } from './PathBadge'

describe('classifyDataPath', () => {
  it('classifies all primary cluster data-plane paths accurately', () => {
    expect(classifyDataPath('direct', 'tcp')).toMatchObject({ bucket: 'direct', label: 'DIRECT · TCP' })
    expect(classifyDataPath('p2p', 'quic')).toMatchObject({ bucket: 'p2p_quic', label: 'P2P · QUIC' })
    expect(classifyDataPath('p2p', 'tcp')).toMatchObject({ bucket: 'p2p_tcp', label: 'P2P · TCP' })
    expect(classifyDataPath('relay', 'tcp')).toMatchObject({ bucket: 'relay', label: 'RELAY · TCP' })
    expect(classifyDataPath('relay')).toMatchObject({ bucket: 'relay', label: 'RELAY · E2EE' })
    expect(classifyDataPath('local', 'memory')).toMatchObject({ bucket: 'local', label: 'LOCAL · MEM' })
    expect(classifyDataPath(undefined, 'memory')).toMatchObject({ bucket: 'local', label: 'LOCAL · MEM' })
  })

  it('falls back gracefully for ssh or unknown path types', () => {
    expect(classifyDataPath('ssh_forward', 'ssh')).toMatchObject({ bucket: 'other', label: 'SSH_FORWARD' })
    expect(classifyDataPath(undefined, undefined)).toMatchObject({ bucket: 'other', label: 'DIRECT' })
  })
})
