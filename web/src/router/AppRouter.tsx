import React, { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AppShell } from '../design-system/AppShell'
import { ToastViewport } from '../design-system/ToastViewport'
import { SkeletonBlock } from '../design-system/primitives'
import { SSEBridge } from '../providers/SSEBridge'
import { useConnectionStore } from '../stores/connectionStore'

const ConnectPage = lazy(() => import('../features/auth/ConnectPage').then((m) => ({ default: m.ConnectPage })))
const DashboardPage = lazy(() => import('../features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const FlowsPage = lazy(() => import('../features/flows/FlowsPage').then((m) => ({ default: m.FlowsPage })))
const LogsPage = lazy(() => import('../features/logs/LogsPage').then((m) => ({ default: m.LogsPage })))
const AccessPage = lazy(() => import('../features/access/AccessPage').then((m) => ({ default: m.AccessPage })))
const AssetsPage = lazy(() => import('../features/assets/AssetsPage').then((m) => ({ default: m.AssetsPage })))
const InstancesPage = lazy(() => import('../features/instances/InstancesPage').then((m) => ({ default: m.InstancesPage })))
const TopologyPage = lazy(() => import('../features/topology/TopologyPage').then((m) => ({ default: m.TopologyPage })))
const ClusterPage = lazy(() => import('../features/cluster/ClusterPage').then((m) => ({ default: m.ClusterPage })))
const OpsPage = lazy(() => import('../features/ops/OpsPage').then((m) => ({ default: m.OpsPage })))

function PageFallback() {
  return (
    <div className="space-y-4">
      <SkeletonBlock className="h-7 w-40" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-24" />
      </div>
      <SkeletonBlock className="h-64" />
    </div>
  )
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { hostChecked, connected, connecting } = useConnectionStore()

  if (!hostChecked || connecting) {
    return (
      <AppShell>
        <PageFallback />
      </AppShell>
    )
  }
  if (!connected) return <Navigate to="/connect" replace />

  return (
    <AppShell>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </AppShell>
  )
}

function HomeRedirect() {
  const { hostChecked, connected } = useConnectionStore()
  if (!hostChecked) {
    return <div className="nx-bg h-screen w-screen" />
  }
  if (!connected) return <Navigate to="/connect" replace />
  return <Navigate to="/dashboard" replace />
}

export function AppRouter() {
  const initHost = useConnectionStore((s) => s.initHost)

  useEffect(() => {
    void initHost()
  }, [initHost])

  return (
    <BrowserRouter>
      <SSEBridge />
      <ToastViewport />
      <Routes>
        <Route path="/connect" element={<Suspense fallback={<div className="nx-bg min-h-screen p-6"><PageFallback /></div>}><ConnectPage /></Suspense>} />
        <Route path="/ops" element={<Suspense fallback={<div className="nx-bg min-h-screen p-6"><PageFallback /></div>}><OpsPage /></Suspense>} />
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
        <Route path="/flows" element={<ProtectedRoute><FlowsPage /></ProtectedRoute>} />
        <Route path="/logs" element={<ProtectedRoute><LogsPage /></ProtectedRoute>} />
        <Route path="/access" element={<ProtectedRoute><AccessPage /></ProtectedRoute>} />
        <Route path="/assets" element={<ProtectedRoute><AssetsPage /></ProtectedRoute>} />
        <Route path="/instances" element={<ProtectedRoute><InstancesPage /></ProtectedRoute>} />
        <Route path="/topology" element={<ProtectedRoute><TopologyPage /></ProtectedRoute>} />
        <Route path="/cluster" element={<ProtectedRoute><ClusterPage /></ProtectedRoute>} />
        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </BrowserRouter>
  )
}
